import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { join, dirname, basename, resolve } from 'node:path';
import { mkdirSync, realpathSync, readFileSync } from 'node:fs';

export const defaultSteps = ['shot:Start'];
const origin = 'http://127.0.0.1:31961';

export function validateSteps(steps) {
  const shots = new Set();
  const fail = () => { throw Error('Invalid local scenario. End with a unique shot:name.'); };
  if (!Array.isArray(steps) || steps.length > 80 || !steps.at(-1)?.startsWith('shot:')) fail();
  for (const step of steps) {
    if (/^wait:\d{1,4}$/.test(step) || /^key:(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Enter|Space|Escape|[a-z])$/.test(step)) continue;
    if (!/^(tap|expect|shot):[A-Za-z_][a-zA-Z_0-9-]{0,63}$/.test(step)) fail();
    if (step.startsWith('shot:')) {
      if (shots.has(step)) fail();
      shots.add(step);
    }
  }
}

function inspectControls() {
  const controls = [];
  const selector = 'button, a[href], input:not([type=hidden]), select, [role=button], [data-eye]';
  const nodes = document.querySelectorAll(selector);
  const key = node => (node.id || node.dataset.eye || node.localName).slice(0,80);
  const counts = new Map(), ordinals = new Map();
  for (const node of nodes) counts.set(key(node), 1+(counts.get(key(node)) || 0));
  for (const node of nodes) {
    const name = key(node);
    const ordinal = 1+(ordinals.get(name) || 0);
    ordinals.set(name,ordinal);
    if (!node.checkVisibility({ checkOpacity:true, checkVisibilityCSS:true })) continue;
    const {x,y,width,height} = node.getBoundingClientRect();
    if (!width || !height) continue;
    const ambiguous = !(node.id || node.dataset.eye) || counts.get(name)>1;
    const hit = document.elementFromPoint(x+width/2,y+height/2);
    controls.push({
      name, ambiguous, id:name+'-'+ordinal,
      rect:[x,y,width,height], disabled:node.matches(':disabled,[aria-disabled=true]') || !!node.closest('[inert]'),
      blockedBy:node.contains(hit) ? null : hit?.id || hit?.localName || 'offscreen',
    });
  }
  return controls;
}

export async function capture({ project, entry, dir, size, steps=defaultSteps, record=false }) {
  validateSteps(steps);
  mkdirSync(dir,{recursive:true});
  const [width,height] = size.split('x').map(Number);
  const root = dirname(realpathSync(entry));
  const { chromium } = createRequire(resolve(project,'package.json'))('playwright');
  const browser = await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const frames = [], assets = new Map();
  try {
    const context = await browser.newContext({
      serviceWorkers:'block', acceptDownloads:false, viewport:{width,height}, hasTouch:true,
      ...(record && {recordVideo:{dir,size:{width,height}}}),
    });
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',async route=>{
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin || req.method() !== 'GET') return route.abort();
      try {
        const name = decodeURIComponent(url.pathname.slice(1));
        if (!name || /(^|\/)\.|[:\\]/.test(name)) return route.abort();
        const file = join(root,name);
        if (realpathSync(file) !== file) return route.abort();
        const body = readFileSync(file);
        assets.set(name,createHash('sha256').update(body).digest('hex'));
        await route.fulfill({path:file,headers:{
          'Content-Security-Policy':"default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'",
        }});
      } catch { await route.abort().catch(()=>{}); }
    });
    const page = await context.newPage();
    let errors = 0;
    page.on('pageerror', () => errors++);
    const video = page.video();
    const start = performance.now();
    await page.goto(origin+'/'+encodeURIComponent(basename(entry)),{timeout:30000});
    const loadMs = Math.round(performance.now()-start);
    for (const [index,step] of steps.entries()) {
      const [action,id] = step.split(':');
      let incomplete = false;
      try {
        if (action === 'wait') await page.waitForTimeout(Number(id));
        if (action === 'key') await page.keyboard.press(id);
        if (action === 'tap') await page.locator('#'+id).tap({timeout:3000});
        if (action === 'expect') await page.locator('#'+id).waitFor({state:'visible',timeout:3000});
      } catch { incomplete = true; }
      if (action !== 'shot' && !incomplete) continue;
      const checkpoint = steps.slice(index).find(s=>s.startsWith('shot:')).slice(5);
      const file = 'frame-'+frames.length+'.png';
      const controls = incomplete ? [] : await page.evaluate(inspectControls);
      const findings = incomplete ? [{ id:'step:'+index, severity:'error',title:'Failed '+step,
        detail:'Replay stopped before '+checkpoint+'. Check the preceding screen and recording.' }] : [];
      if (errors) findings.push({id:'error',severity:'error',title:'Browser exception',
        detail:errors+' uncaught exceptions since the previous checkpoint.'});
      errors = 0;
      for (const c of controls) {
        if (c.disabled) continue;
        const [x,y,w,h] = c.rect;
        const problem = (key,severity,detail) => findings.push({id:key+':'+c.id,
          title:c.name+' · '+key, severity,detail,controlId:c.id,rect:c.rect,ambiguous:c.ambiguous});
        if (c.blockedBy) problem('Blocked center','error','Center hit '+c.blockedBy+'. Check stacking and scroll position.');
        if (x<0 || y<0 || x+w>width || y+h>height)
          problem('Partly outside viewport','warning','Check clipping at this size.');
        if (Math.min(w,h)<24) problem('Small target','warning','Less than 24 CSS pixels on one axis. Check tap spacing.');
      }
      await page.screenshot({path:join(dir,file),timeout:10000});
      frames.push({id:checkpoint,file,controls,findings,incomplete,metrics:{loadMs}});
      if (incomplete) break;
    }
    await context.close();
    const recording = video ? 'play.webm' : undefined;
    if (video) {
      await video.saveAs(join(dir,recording));
      await video.delete();
    }
    return {frames,recording,fingerprint:createHash('sha256').update(JSON.stringify([...assets].sort())).digest('hex')};
  } finally { await browser.close(); }
}
