import {request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import {identifier,integer} from '../play/contract.mjs';
import {decode} from '../../qa/images.mjs';

export const buttons=Object.freeze({A:96,B:97,X:99,Y:100,Up:19,Down:20,Left:21,Right:22,Start:108});
function grid(raw){
  if(typeof raw!=='string')throw Error('Expected PNG screenshot');
  const {width,height,channels,rows}=decode(Buffer.from(raw,'base64'));
  const cells=Buffer.alloc(32*32*3);
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const total=[0,0,0];
    for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++){
      const row=Math.floor((y*4+dy+.5)*height/128);
      const col=Math.floor((x*4+dx+.5)*width/128);
      const offset=row*(width*channels+1)+1+col*channels;
      for(let c=0;c<3;c++)total[c]+=rows[offset+c];
    }
    for(let c=0;c<3;c++)cells[3*(y*32+x)+c]=Math.round(total[c]/16);
  }
  return {width,height,grid:cells.toString('base64')};
}

// A plan has no method, endpoint, element selector, script body, or application ID.
export function driver({session,port,app,platform}){
  if(!identifier(session)||!integer(port,1024,65535)||typeof app!=='string'||app.length>200||
      !/^[a-z][\w-]*(?:\.[a-z][\w-]*)+$/i.test(app))throw Error('Expected a local session and exact test application ID');
  const android=platform==='android';
  const call=async(path,body,method=body===undefined?'GET':'POST')=>{
    const payload=JSON.stringify(body);
    const limit=path==='/screenshot'?24*1024*1024:65536;
    try{
      return await new Promise((resolve,reject)=>{
        const req=request({host:'127.0.0.1',port,path:'/session/'+session+path,method,agent:false,
          signal:AbortSignal.timeout(15000),headers:payload?{'Content-Type':'application/json',
            'Content-Length':Buffer.byteLength(payload)}:{}},async response=>{
          try{
            if(response.statusCode!==200){response.destroy();return reject();}
            const parts=[];
            let length=0;
            for await(const chunk of response){
              if((length+=chunk.length)>limit)throw Error('Response limit');
              parts.push(chunk);
            }
            const result=JSON.parse(Buffer.concat(parts).toString());
            if(!Object.hasOwn(result,'value')||result.value?.error)throw Error('Session error');
            resolve(result.value);
          }catch{reject();}
        });
        req.on('error',reject);
        req.end(payload);
      });
    }catch{throw Error('Local Appium command failed. Check the driver and active test session.');}
  };
  const mobile=(name,args)=>call('/execute/sync',{script:'mobile: '+name,args:args?[args]:[]});
  async function verify(){
    const foreground=android?await mobile('getCurrentPackage'):(await mobile('activeAppInfo'))?.bundleId;
    if(foreground!==app)throw Error('Offline test application must be in the foreground.');
  }
  const elements=async id=>{
    const list=await call('/elements',{using:'accessibility id',value:id});
    if(!Array.isArray(list))throw Error('Invalid application marker response');
    return list;
  };
  async function touch({fingers,ms=120}){
    const {width,height}=await call('/window/rect');
    if(!integer(width,2,65536)||!integer(height,2,65536))throw Error('Unknown device viewport');
    const move=(x,y,duration)=>({type:'pointerMove',origin:'viewport',duration,
      x:Math.round(x*(width-1)),y:Math.round(y*(height-1))});
    const actions=fingers.map(([x,y,x2,y2],i)=>({type:'pointer',id:'touch'+i,parameters:{pointerType:'touch'},
      actions:[move(x,y,0),{type:'pointerDown',button:0},x2==null?{type:'pause',duration:ms}:move(x2,y2,ms),
        {type:'pointerUp',button:0}]}));
    await verify();
    try{await call('/actions',{actions});}
    finally{await call('/actions',undefined,'DELETE');}
  }
  async function marker(id,ms=1500){
    const stop=Date.now()+ms;
    do{
      if((await elements(id)).length)return true;
      if(Date.now()>=stop)return false;
      await wait(100);
    }while(true);
  }
  const orientation=async()=>{
    const value=await call('/orientation');
    if(!['PORTRAIT','LANDSCAPE'].includes(value))throw Error('Unsupported orientation');
    return value;
  };
  async function rotate(value){
    await verify();
    await call('/orientation',{orientation:value});
    return await orientation()===value;
  }
  async function resume(ms){
    const target=android?{appId:app}:{bundleId:app};
    await verify();
    await (android?mobile('pressKey',{keycode:3}):mobile('pressButton',{name:'home'}));
    let state;
    try{
      await wait(ms);
      state=await mobile('queryAppState',target);
    }finally{
      await mobile('activateApp',target);
    }
    await verify();
    return state===2||state===3;
  }
  async function hook(op){
    const controls=await elements('GameEye.Emit.'+op);
    const ref=controls[0]?.['element-6066-11e4-a52e-4f735466cecf'];
    if(controls.length!==1||typeof ref!=='string'||!/^[a-z0-9-]{1,128}$/i.test(ref))
      throw Error('Expected exactly one enabled Game Eye test control for '+op);
    await verify();
    await call('/element/'+ref+'/click',{});
  }
  async function button(key){
    await verify();
    await mobile('pressKey',{keycode:buttons[key],source:1025});
  }
  async function sample(){
    const {level,state,advanced}=await mobile('batteryInfo')??{};
    const temp=!android?advanced?.Temperature:undefined;
    return {batteryPct:Number.isFinite(level)&&level>=0&&level<=1?100*level:undefined,
      batteryC:Number.isFinite(temp)&&temp>=-50&&temp<=150?temp:undefined,
      charging:android?([2,5].includes(state)?true:[3,4].includes(state)?false:undefined):
        ([2,3].includes(state)?true:state===1?false:undefined)};
  }
  return {verify,marker,touch,orientation,rotate,resume,hook,button,sample,screen:async()=>grid(await call('/screenshot'))};
}
