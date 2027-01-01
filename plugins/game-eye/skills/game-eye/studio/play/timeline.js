(() => {
  const $=id=>document.getElementById(id);
  const {frames,record,seed,profile}=JSON.parse($('payload').textContent);
  const video=$('video'), second=$('compare'), seek=$('seek');
  const text=(id,value)=>$(id).textContent=value;
  const seconds=ms=>(ms/1000).toFixed(2)+' s';
  let at=0, film=false, compareURL;
  text('source',profile+' · seed '+seed);
  if (!frames.length) { text('note','The game stopped before its first checkpoint.'); return; }
  if (record) video.src='play.webm';
  else $('film').hidden=true;
  if (frames[0].frame) $('note').append(' Showing the last '+frames.length+' actions.');
  seek.max=frames.length-1;
  function select(index,seekFilm=true) {
    at=Math.max(0,Math.min(index,frames.length-1));
    const row=frames[at];
    text('step','#'+row.frame+'  '+row.action);
    text('meta',row.area+' · '+seconds(row.ms));
    text('logs',row.logs.map(l=>seconds(l.ms)+' '+l.type+' · '+l.text).join('\n') || 'None');
    text('positions',row.entities.map(e=>e.id+'  '+e.pos.join(' / ')).join('\n') || 'None');
    text('state',JSON.stringify(row.state,null,2));
    $('prev').disabled=at===0;
    $('next').disabled=at===frames.length-1;
    $('branch').disabled=!(row.parent>=frames[0].frame);
    seek.value=at;
    $('trace').replaceChildren();
    for (let i=Math.max(0,at-2); i<Math.min(frames.length,at+3);i++) {
      const option=document.createElement('button');
      option.textContent='#'+frames[i].frame+'  '+frames[i].action+' → '+frames[i].area;
      option.setAttribute('aria-pressed',String(i===at));
      option.onclick=()=>select(i);
      $('trace').append(option);
    }
    $('image').hidden=film||!row.picture;
    $('empty').hidden=film||!!row.picture;
    if (!film && row.picture) $('image').src=row.picture;
    if (film && seekFilm) { video.pause(); video.currentTime=row.ms/1000; }
  }
  function view(playback) {
    film=playback;
    $('shots').setAttribute('aria-pressed',String(!film));
    $('film').setAttribute('aria-pressed',String(film));
    video.pause();
    video.hidden=$('playback').hidden=!film;
    second.hidden=!film||!compareURL;
    select(at);
  }
  $('shots').onclick=()=>view(false);
  $('film').onclick=()=>view(true);
  $('prev').onclick=()=>select(at-1);
  $('next').onclick=()=>select(at+1);
  $('branch').onclick=()=>select(frames[at].parent-frames[0].frame);
  seek.oninput=()=>select(Number(seek.value));
  $('upload').onchange=()=>{
    const file=$('upload').files[0];
    if (!file || !['video/mp4','video/webm'].includes(file.type)) return;
    if (compareURL) URL.revokeObjectURL(compareURL);
    compareURL=URL.createObjectURL(file);
    second.src=compareURL;
    second.hidden=false;
    video.pause();
    second.onloadedmetadata=()=>second.currentTime=video.currentTime;
  };
  video.ontimeupdate=()=>{
    const index=frames.findLastIndex(f=>f.ms<=1000*video.currentTime);
    if (Math.max(0,index)!==at) select(index,false);
    if (compareURL && Math.abs(second.currentTime-video.currentTime)>.12) second.currentTime=video.currentTime;
  };
  video.onseeked=()=>{ if (compareURL) second.currentTime=video.currentTime; };
  video.onplay=()=>{ if (compareURL) second.play().catch(()=>{}); };
  video.onpause=()=>second.pause();
  const advance=n=>{ video.pause(); video.currentTime=Math.max(0,video.currentTime+n/25); };
  $('back').onclick=()=>advance(-1);
  $('forward').onclick=()=>advance(1);
  view(false);
})();
