// Run only in the caller's trusted, isolated test page. No clicks, form values or visible copy.
export async function captureUI(page,{safe=[0,0,0,0],textScale=1}={}) {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(page.url())) throw Error('Use a local test page.');
  return page.evaluate(({safe,textScale})=>{
    if (!['127.0.0.1','localhost'].includes(location.hostname)) throw Error('Use a local test page.');
    function hex(rgb) {
      const m=/^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
      return m ? '#'+m.slice(1).map(s=>Number(s).toString(16).padStart(2,'0')).join('') : undefined;
    }
    function background(node) {
      let fill;
      for (let p=node;p;p=p.parentElement) {
        const style=getComputedStyle(p);
        if (style.opacity!=='1' || style.filter!=='none' || style.mixBlendMode!=='normal') return;
        if (fill) continue;
        if (style.backgroundImage!=='none') return;
        if (style.backgroundColor==='rgba(0, 0, 0, 0)') continue;
        fill=hex(style.backgroundColor);
        if (!fill) return;
      }
      return fill;
    }
    const controls=[], ids=new Set();
    const nodes=document.querySelectorAll('button,input:not([type=hidden]),select,a[href],[role=button],[role=link],[tabindex]');
    if (nodes.length>5000) throw Error('Too many controls to inspect.');
    for (const [i,node] of nodes.entries()) {
      const {x,y,width:w,height:h}=node.getBoundingClientRect();
      if (!w||!h||!node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
      let id=node.id||node.dataset.eye;
      if (!/^[A-Za-z_][\w-]{0,63}$/.test(id||'') || ids.has(id)) id='@'+i;
      ids.add(id);
      const style=getComputedStyle(node), text=!(node instanceof HTMLInputElement || node instanceof HTMLSelectElement);
      let textWidth,textHeight;
      const pad=n=>parseFloat(style[n])||0;
      if (text && node.childNodes.length) {
        const range=document.createRange();
        range.selectNodeContents(node);
        const box=range.getBoundingClientRect();
        textWidth=box.width; textHeight=box.height;
      }
      const hit=document.elementFromPoint(x+w/2,y+h/2);
      controls.push({id,rect:[x,y,w,h],tabIndex:node.tabIndex,
        disabled:node.matches(':disabled,[aria-disabled=true]')||!!node.closest('[inert]'),
        labelled:!!(node.getAttribute('aria-label')?.trim() || node.getAttribute('aria-labelledby') ||
          node.labels?.length || node.title || text && node.textContent?.trim()),
        blockedBy:!node.contains(hit),role:node.localName,
        fontSize:parseFloat(style.fontSize),bold:parseInt(style.fontWeight)>=700,
        fg:hex(style.color),bg:background(node),textWidth,textHeight,
        contentWidth:node.clientWidth-pad('paddingLeft')-pad('paddingRight'),
        contentHeight:node.clientHeight-pad('paddingTop')-pad('paddingBottom'),
        truncated:text&&(node.scrollWidth>node.clientWidth+1 || node.scrollHeight>node.clientHeight+1)});
    }
    return {width:innerWidth,height:innerHeight,safe,textScale,controls};
  },{safe,textScale});
}
