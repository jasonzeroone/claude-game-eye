// Run the installed skill against a disposable, local Era II founder account.
import { parseArgs } from 'node:util';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { withPreview } from './session.mjs';

function parseCommand(raw) {
  const [name, ...args] = raw.trim().split(/\s+/);
  if (['status', 'controls', 'actors', 'scan', 'errors', 'crossing', 'view'].includes(name) && !args.length)
    return { name, args };
  if (name === 'visit' && args.length === 1 && ['Marches', 'Army', 'Lands', 'Capital'].includes(args[0]))
    return { name, args };
  if (name === 'unity' || name === 'aim' || name === 'probe') {
    const values = args.map(Number);
    if (!values.length || (values.length === 2 && (name === 'probe'
      ? values.every(v => Number.isInteger(v) && v > 0 && v <= 100)
      : values.every(v => v >= 0 && v <= 1)))) return { name, args: values };
  }
  throw Error('Invalid inspection command: ' + raw);
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    project: { type: 'string' }, size: { type: 'string', default: '1280x720' }, snapshot: { type: 'string' },
  } });
  const era = resolve(values.project || process.env.SANDS_ERA_II || '.');
  const [width, height] = values.size.split('x').map(Number);
  if (!/^\d+x\d+$/.test(values.size) || ![width, height].every(n => n >= 240 && n <= 4096))
    throw Error('Expected a viewport such as 1280x720, with each dimension between 240 and 4096.');
  const commands = (positionals.length ? positionals : ['status', 'controls', 'unity', 'view']).map(parseCommand);
  const crossing = commands.some(c => c.name === 'crossing');
  await withPreview({ era, width, height, snapshot: values.snapshot, crossing }, async ({ page, errors, fingerprint, current }) => {
    mkdirSync('.eye', { recursive: true });
    const out = mkdtempSync(resolve('.eye/sands-'));
    const journal = join(out, 'eye.jsonl');
    console.error('Game Eye run: ' + out);
    let shot = 0;
    for (const { name, args } of commands) {
      const result = await page.evaluate(([name, args]) =>
        window.__eye.run(name === 'view' ? 'frame' : name, args), [name, args]);
      if (result?.error) throw Error(name + ': ' + result.error);
      if (name === 'view') {
        result.file = join(out, 'view-' + (++shot) + '.png');
        await page.screenshot({ path: result.file });
      }
      const row = JSON.stringify({ cmd: [name, ...args].join(' '), ok: true, result, fingerprint, current });
      appendFileSync(journal, row + '\n');
      process.stdout.write(row + '\n');
    }
    if (errors.length) throw Error('Browser reported: ' + errors.slice(-3).join(' '));
  });
}

// Keep the preview's startup messages separate from the JSON result stream.
console.log = console.error;
main().catch(error => { console.error(error.message); process.exitCode = 1; });
