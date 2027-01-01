type Gateways={ipfs:string[];ar:string[];timeoutMs?:number};
type Retrieve=(url:string,init:RequestInit)=>Promise<Response>;
const maxFile=4*1024*1024,maxCache=32*1024*1024;
function bases(values:string[]){
  if(!Array.isArray(values)||values.length>6)throw Error('Choose up to six trusted gateways');
  return values.map(value=>{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!url.pathname.endsWith('/'))
      throw Error('Expected a trusted HTTPS base ending in /');
    return url.href;
  });
}
function target(uri:string){
  if(typeof uri!=='string'||uri.length>512)return null;
  const parts=/^(ipfs|ar):\/\/([a-zA-Z0-9_-]+)((?:\/[a-zA-Z0-9_.-]+)*)$/.exec(uri);
  if(!parts)return null;
  const [,protocol,id,path]=parts;
  if(path.split('/').some(s=>s==='.'||s==='..'))return null;
  const ipfs=protocol==='ipfs';
  const valid=ipfs?/^(?:Qm[1-9a-km-zA-HJ-NP-Z]{44}|b[a-z2-7]{30,120})$/:/^[\w-]{43}$/;
  return valid.test(id)?{ipfs,path:id+path}:null;
}

async function image(response:Response){
  const type=response.headers.get('content-type')?.split(';')[0].toLowerCase();
  if(!response.ok||response.redirected||!response.body||!type||
    !['image/png','image/jpeg','image/webp','image/avif'].includes(type)||
    Number(response.headers.get('content-length'))>maxFile)throw Error('Unavailable image');
  const reader=response.body.getReader();
  const chunks:ArrayBuffer[]=[];
  let bytes=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if((bytes+=value.byteLength)>maxFile||chunks.length>=4096)throw Error('Image exceeds budget');
      chunks.push(new Uint8Array(value).buffer);
    }
    if(bytes<8)throw Error('Empty image');
    // The host must validate the content, dimensions and pixel budget before decoding.
    return new Blob(chunks,{type});
  }finally{void reader.cancel().catch(()=>{})}
}

export class MediaResolver {
  private ipfs:string[];
  private ar:string[];
  private timeout:number;
  private retrieve:Retrieve;
  private pending=new Map<string,Promise<Blob|null>>();
  private cache=new Map<string,Blob>();
  private bytes=0;
  constructor(options:Gateways,retrieve:Retrieve){
    this.ipfs=bases(options.ipfs);this.ar=bases(options.ar);
    this.timeout=options.timeoutMs??1800;
    if(!Number.isInteger(this.timeout)||this.timeout<10||this.timeout>10000)throw Error('Invalid gateway timeout');
    this.retrieve=retrieve;
  }
  async load(uri:string):Promise<Blob|null>{
    const dest=target(uri);
    if(!dest)return null;
    const cached=this.cache.get(uri);
    if(cached)return cached;
    const existing=this.pending.get(uri);
    if(existing)return existing;
    if(this.pending.size>=8)return null;
    const task=this.resolve(dest.ipfs?this.ipfs:this.ar,dest.path);
    this.pending.set(uri,task);
    try{
      const blob=await task;
      if(blob){
        while(this.bytes+blob.size>maxCache||this.cache.size>=128){
          const oldest=this.cache.keys().next().value;
          if(!oldest)break;
          this.bytes-=this.cache.get(oldest)!.size;this.cache.delete(oldest);
        }
        this.cache.set(uri,blob);this.bytes+=blob.size;
      }
      return blob;
    }finally{this.pending.delete(uri)}
  }
  private async resolve(gateways:string[],path:string){
    for(const base of gateways){
      const controller=new AbortController();
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{
        const timeout=new Promise<never>((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Gateway timeout')),this.timeout);
        });
        const request=this.retrieve(base+path,{signal:controller.signal,credentials:'omit',
          redirect:'error',referrerPolicy:'no-referrer'}).then(image);
        return await Promise.race([request,timeout]);
      }catch{continue}
      finally{clearTimeout(timer);controller.abort()}
    }
    return null;
  }
}
