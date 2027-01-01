import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join,relative,posix} from 'node:path';
import {digest,privateFile} from './context.mjs';

const ignore=new Set(['.git','.svn','node_modules','Library','Temp','Logs','DerivedDataCache','Saved','Intermediate','obj']);
const asset=/\.(?:png|gif|jpe?g|tga|wav|ogg|mp3|flac|tiff?|glb|gltf|fbx|obj|webp|exr|uasset|mat|prefab|ttf|woff2?)$/i;
const dev=/(?:^|\/)(?:\.eye(?:\/|$)|gameeye(?:live|probe|inspection|build|reports|deep|studio|panel|window|automation|generated|editor|unity5|unreal5|\.|\/)|game-eye\/|debug\.log|development\.json|.*\.(?:map|pdb))|__gameEyeResponse|__gameEyePlay/i;
export function analyze({folder='.',entries=[],links={},licenses={},limitBytes=16777216,totalBytes,
  checkLicenses=false,release=false,naming=false},context) {
  const root=context.directory(folder);
  const files=new Map(), hashes=new Map(), guids=new Map(),findings=[],limitations=[],totals=new Map();
  let bytes=0, skipped=0, privateEntries=0;
  function issue(code,p,title,detail,severity='warning') {
    findings.push({id:code+':'+p,title,detail,severity,source:posix.join(folder.replaceAll('\\','/'),p)});
  }
  function visit(dir) {
    for(const entry of readdirSync(dir,{withFileTypes:true})) {
      const full=join(dir,entry.name), p=relative(root,full).replaceAll('\\','/');
      if(entry.isSymbolicLink() || privateFile.test(entry.name)) {
        if(privateFile.test(entry.name)) privateEntries++;
        skipped++;continue;
      }
      if(p==='.eye' && root===context.root) continue;
      if(release && dev.test(p)) issue('dev',p,'Development file in release',p,'error');
      if(entry.isDirectory()){
        if(!ignore.has(entry.name) && entry.name!=='.eye' && !entry.name.startsWith('.')) visit(full);
        continue;
      }
      if(!entry.isFile() || entry.name.startsWith('.')) continue;
      if(files.size>=50000)throw Error('Scan a smaller asset directory');
      const size=statSync(full).size;
      bytes+=size;
      const ext=posix.extname(p).toLowerCase();
      totals.set(ext,(totals.get(ext)??0)+size);
      const row={path:p,bytes:size,refs:[...(links[p]??[])],license:licenses[p]??null};
      files.set(p,row);
      if(size>limitBytes) issue('size',p,'Asset exceeds size budget',size+' bytes. Review compression, resolution and LODs.');
      if(naming && !/^[a-zA-Z0-9_.-]+$/.test(entry.name)) issue('name',p,'Review asset name','Spaces or punctuation in '+p);
      if(checkLicenses && asset.test(p) && !licenses[p]) issue('license',p,'Attribution missing','Record the source and license for '+p+'.');
      if(size>67108864) {skipped++;continue;}
      const body=readFileSync(full);
      if(size && asset.test(p)){
        const id=digest(body);
        if(hashes.has(id)) issue('duplicate',p,'Identical asset contents','Same bytes as '+hashes.get(id)+'. Check references before removal.');
        else hashes.set(id,p);
      }
      if(ext==='.png' && body.length>=24 && body.toString('ascii',1,4)==='PNG') {
        row.width=body.readUInt32BE(16);row.height=body.readUInt32BE(20);
        row.rgbaMiB=+(row.width*row.height/262144).toFixed(2);
        if(Math.max(row.width,row.height)>2048)issue('texture',p,'Large texture',row.rgbaMiB+' MiB at RGBA8 before mipmaps. Review target resolution and GPU compression.');
      }
      if(!/\.(?:gltf|json|html?|css|[cm]?js|ts|meta|unity|prefab|mat|asset|tscn|tres|gd|cs|cpp|h|us[fh])$/i.test(p))continue;
      const text=body.toString('utf8');
      if(release && /__gameEye(?:Response|Request|Play|Recording|Deep|Studio|Vision|Checkpoint)|__eyeSmoke|\bGameEye(?:Probe|Live(?:Pawn)?|Disposable)\b|\b(?:window|globalThis)\s*\.\s*__eye\b|\battachEye\s*\(/.test(text))
        issue('probe',p,'Development hook in packaged source',p,'error');
      if(ext==='.meta'){
        const guid=text.match(/^guid:\s*([a-f0-9]{32})/mi)?.[1];
        if(guid) guids.set(guid,p.slice(0,-5));
        continue;
      }
      const deps=new Set(row.refs);
      for(const [,url] of text.matchAll(/["']([^"'\r\n]{1,300}\.(?:png|webp|jpg|jpeg|svg|gif|wav|ogg|mp3|woff2?|glb|gltf|fbx|obj|bin|mjs|js|css|tres|tscn|gd))(?:[?#][^"']*)?["']/gi)){
        if(/^(?:data:|https?:|\/\/)/i.test(url))continue;
        const ref=url.startsWith('res://')?url.slice(6):url.startsWith('/')?url.slice(1):posix.join(posix.dirname(p),url);
        deps.add(ref);
      }
      for(const [,guid] of text.matchAll(/\bguid:\s*([a-f0-9]{32})/gi)) if(!guid.startsWith('00000000'))deps.add('guid:'+guid);
      row.refs=[...deps];
    }
  }
  visit(root);
  if(release&&privateEntries)issue('sensitive',folder,'Private files in release folder',
    privateEntries+' excluded entries. Inspect the package and remove credentials before distributing it.','error');
  if(!files.size)throw Error('No scannable files');
  if(totalBytes!=null && bytes>totalBytes)issue('build',folder,'Build over budget',bytes+' bytes versus '+totalBytes,'error');
  const reachable=new Set(),queue=[...entries];
  for(const row of files.values()){
    row.refs=row.refs.map(ref=>ref.startsWith('guid:')?(guids.get(ref.slice(5))??ref):ref);
    const missing=row.refs.filter(r=>!files.has(r));
    if(missing.length)issue('missing',row.path,'Unresolved dependency',missing.slice(0,10).join(', '));
  }
  while(queue.length){
    const p=queue.pop();
    if(reachable.has(p))continue;
    reachable.add(p);
    if(files.has(p)) for(const ref of files.get(p).refs)queue.push(ref);
    else if(entries.includes(p))throw Error('Missing root asset '+p);
  }
  for(const p of files.keys())if(entries.length && asset.test(p) && !reachable.has(p))
    issue('unused',p,'Possibly unused asset','No path from the declared entries. Check dynamically loaded references.');
  if(skipped)limitations.push(skipped+' linked, sensitive or large entries skipped in content analysis.');
  limitations.push('Static graph uses text, Unity GUIDs and supplied links. Dynamic loads and binary references need engine exports. No automatic deletion.');
  return {summary:{files:files.size,bytes,entries:entries.length,skipped},findings,limitations,
    byExtension:Object.fromEntries(totals),graph:[...files.values()].sort((a,b)=>b.bytes-a.bytes)};
}
