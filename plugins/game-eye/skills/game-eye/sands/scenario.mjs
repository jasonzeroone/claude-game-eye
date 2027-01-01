import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withPreview } from './session.mjs';

function bridgeFingerprint(era) {
  const files = readdirSync(join(era, 'Bridge'), { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(js|css|html|png|webp|svg)$/i.test(entry.name))
    .map(entry => join('Bridge', entry.name)).sort();
  files.push('Checks/Screen02-local/preview.cjs');
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.replaceAll('\\', '/')).update('\0')
      .update(createHash('sha256').update(readFileSync(join(era, file))).digest());
  }
  return hash.digest('hex');
}

const destinations = {
  Capital: '#capital', Army: '#place[data-page=Collection]',
  Marches: '#place[data-page=Marches]', Lands: '#place[data-page=Lands]',
  Palace: '#place[data-page=Capital]', Crossing: '#game',
};

async function arrive(page, screen) {
  await page.waitForFunction(([selector, isUnity]) => {
    if (document.querySelector('#capital[aria-busy=true], #place[aria-busy=true], #place .place-scene.loading'))
      return false;
    if (isUnity && document.querySelector('#place, #capital')) return false;
    if (selector === '#capital' && !document.querySelector('#capital canvas') &&
        !document.querySelector('#capital .city-scene')?.style.backgroundImage) return false;
    return document.querySelector(selector)?.checkVisibility();
  }, [destinations[screen], screen === 'Crossing'], { timeout: 12000 });
}

// Use Playwright hit testing with a closed set of selectors. Never force a blocked control.
async function navigate(page, from, to, input) {
  const press = selector => page.locator(selector)[input]({ timeout: 6000 });
  if (from !== to) {
    if (to === 'Capital' || (to === 'Crossing' && from !== 'Capital')) {
      await press('#place button.place-home[data-go=home]');
      await arrive(page, 'Capital');
    }
    if (to === 'Crossing') {
      await press('#capital button.city-pin[data-go=Capital]');
      await arrive(page, 'Palace');
      const close = '#place dialog.place-panel[open] .place-bar button[aria-label=Close]';
      if (await page.locator(close).isVisible()) await press(close);
      await press('#place[data-page=Capital] button[data-go=command]');
    } else if (to !== 'Capital') {
      const target = to === 'Army' ? 'Collection' : to;
      await press(':is(#capital .city-dock, #place .place-dock) button[data-go="' + target + '"]');
    }
  }
  await arrive(page, to);
}

// Sample a fresh window of rendering intervals at each destination. These are headless browser
// measurements, including software rendering and recording overhead, never device benchmarks.
async function measure(page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const next = () => new Promise(resolve => requestAnimationFrame(resolve));
    const times = [];
    let last = await next();
    for (let i = 0; i < 20; i++) {
      const now = await next();
      times.push(now - last);
      last = now;
    }
    times.sort((a, b) => a - b);
    return { p95Ms: +times[18].toFixed(2), worstMs: +times[19].toFixed(2), samples: times.length,
      fps: +(1000 * times.length / times.reduce((sum, t) => sum + t)).toFixed(1) };
  });
}

async function inspectUnity(page) {
  const unity = await page.evaluate(() => window.__eye.run('unity'));
  if (unity.error || !unity.ui?.attached || !unity.ui.buttons?.length)
    throw Error('Unity controls unavailable');
  const controls = await page.evaluate(buttons => {
    const canvas = document.querySelector('#game');
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const counts = new Map();
    return buttons.map(b => {
      const name = b.name || 'Button';
      const n = 1 + (counts.get(name) || 0);
      counts.set(name, n);
      const x = left + b.x * width, y = top + b.y * height, w = b.w * width, h = b.h * height;
      const hit = document.elementFromPoint(x + w / 2, y + h / 2);
      const blockedBy = hit !== canvas ? hit ? hit.id || hit.localName : 'offscreen' :
        b.centerHit ? null : 'Unity UI';
      return {
        id: 'unity:' + name + ':' + n, name, rect: [x, y, w, h].map(v => +v.toFixed(2)),
        disabled: !b.enabled, clickable: b.enabled && !blockedBy, blockedBy,
        clipped: x < -1 || x + w > innerWidth + 1 || y < -1 || y + h > innerHeight + 1,
        hitCount: Number(!blockedBy), sampleCount: 1,
      };
    });
  }, unity.ui.buttons);
  return { controls, unity };
}

export function controlIssues(controls) {
  const issues = [];
  for (const c of controls) {
    if (c.disabled) continue;
    const note = (rule, severity, title, detail) => issues.push({
      id: rule + '/' + c.id, controlId: c.id, rect: c.rect, title: c.name + ' ' + title, severity, detail,
    });
    if (c.blockedBy) {
      note('blocked', 'error', 'center blocked', 'Center hits ' + c.blockedBy + '. Check stacking and layout.');
    }
    if (c.clipped) {
      note('clipped', 'warning', 'extends outside the viewport', 'Check its bounds and whether scrolling is expected.');
    } else if (!c.blockedBy && c.hitCount < c.sampleCount) {
      note('partial', 'warning', 'partially blocked',
        c.hitCount + ' of ' + c.sampleCount + ' samples reach the control. Check ' + c.blockers.join(', ') + '.');
    }
  }
  return issues;
}

export const defaultSteps = Object.freeze(['Capital', 'Army', 'Lands', 'Marches', 'Capital', 'Crossing']);

export async function capture({ project, dir, size, steps = defaultSteps, record = false }) {
  const crossing = Array.isArray(steps) ? steps.indexOf('Crossing') : -1;
  if (!Array.isArray(steps) || !steps.length || steps.length > 32 ||
      ![...steps].every((step, i) => crossing >= 0 && i > crossing
        ? ['Company1','Company2','Company3'].includes(step) : defaultSteps.includes(step)))
    throw Error('Invalid scenario. Use up to 32 stops. Only Company1, Company2 or Company3 can follow Crossing.');
  if (typeof size !== 'string' || !/^\d+x\d+$/.test(size) ||
      !size.split('x').every(n => Number(n) >= 240 && Number(n) <= 4096))
    throw Error('Expected a viewport such as 390x844, with each dimension between 240 and 4096.');
  const [width, height] = size.split('x').map(Number);
  const touch = width <= 1024 || height <= 480;
  const era = resolve(project);
  const bridgeBefore = bridgeFingerprint(era);
  mkdirSync(dir, { recursive: true });
  return withPreview({ era, width, height, touch, crossing: steps.includes('Crossing'),
    recordDir: record ? dir : undefined }, async ({ page, fingerprint, errors }) => {
    const run = { frames: [], fingerprint, bridgeFingerprint: bridgeBefore };
    const counts = new Map();
    let from = 'Capital';
    for (const screen of steps) {
      const n = 1 + (counts.get(screen) || 0);
      counts.set(screen, n);
      const id = n === 1 ? screen : screen + '-' + n;
      const interaction = { from, to: screen, input: from === screen ? 'observe' : touch ? 'tap' : 'click', ok: false };
      const frame = { id, screen, file: id + '.png', interaction, controls: [], findings: [], metrics: {} };
      try {
        const company = screen.startsWith('Company') && Number(screen.at(-1));
        if (company && from !== screen) {
          const target = (await inspectUnity(page)).controls.find(c=>c.name === 'company-'+(company-1));
          if (!target?.clickable) throw Error('Company button unavailable');
          const [x,y,w,h] = target.rect;
          if (touch) await page.touchscreen.tap(x+w/2, y+h/2);
          else await page.mouse.click(x+w/2, y+h/2);
        } else if (!company) await navigate(page, from, screen, interaction.input);
        interaction.ok = true;
        frame.metrics = await measure(page);
        if (screen === 'Crossing' || company) {
          Object.assign(frame, await inspectUnity(page));
          if (company) {
            const point = name=>frame.unity.objects.find(o=>o.name===name)?.position;
            const marker = point('Selected company'), target = point('Company '+company);
            if (!marker || !target || Math.hypot(marker.x-target.x,marker.z-target.z)>0.01) {
              interaction.ok = false;
              throw Error('Selected marker did not reach the company');
            }
            frame.metrics.selectedCompany = company;
          }
        }
        else {
          const result = await page.evaluate(() => window.__eye.run('controls'));
          if (!result.controls?.length) throw Error('No HTML controls');
          frame.controls = result.controls;
        }
        frame.findings.push(...controlIssues(frame.controls));
      } catch {
        frame.incomplete = true;
        frame.findings.push(interaction.ok
          ? { id: 'inspection', severity: 'error', title: screen + ' inspection incomplete',
              detail: 'Check whether the scene and controls are ready. Subsequent checkpoints were skipped.' }
          : { id: 'navigation', severity: 'error', title: 'Could not reach ' + screen,
              detail: 'Check the route from ' + from + ' for missing, blocked or unresponsive controls. Replay stopped.' });
      }
      await page.screenshot({ path: join(dir, frame.file), animations: 'disabled' });
      if (errors.length) {
        frame.findings.push({ id: 'browser', severity: 'error', title: 'Browser errors',
          detail: errors.length + ' exception or error messages during this step. Check the local preview console.' });
        errors.length = 0;
      }
      run.frames.push(frame);
      if (frame.incomplete) break;
      from = screen;
    }
    if (record) {
      const video = page.video();
      await page.context().close();
      run.recording = 'replay.webm';
      renameSync(await video.path(), join(dir, run.recording));
    }
    if (bridgeBefore !== bridgeFingerprint(era)) throw Error('Sands browser inputs changed during replay. Retry.');
    return run;
  });
}
