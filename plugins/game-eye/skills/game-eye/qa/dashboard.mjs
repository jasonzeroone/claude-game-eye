import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const asset = file => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const shell = asset('dashboard.html');
const script = asset('dashboard.js');
const digest = createHash('sha256').update(script).digest('base64');

// Only the reviewed viewer script can run. The separately embedded journal may
// contain text from the inspected page, including malicious closing script tags.
export function renderDashboard(data) {
  const tokens = { script, digest, data: JSON.stringify(data).replaceAll('<', '\\u003c') };
  return shell.replace(/{{(script|digest|data)}}/g, (_, key) => tokens[key]);
}
