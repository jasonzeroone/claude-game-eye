import {join,relative,isAbsolute,sep} from 'node:path';
import {lstatSync,mkdirSync,realpathSync,existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

export const digest = data => createHash('sha256').update(data).digest('hex');
export const privateFile = /^(?:\.git|\.ssh|\.aws|\.env.*|\.npmrc|\.netrc|credentials|secrets?|keystore|wallet|auth\.json|id_rsa|.*\.(?:pfx|pem|env|key|p12|jks|kdbx|keystore|mobileprovision))$/i;

export function redact(value) {
  if (typeof value === 'string') return value
    .replace(/\bBearer\s+[^\s,"]+/gi,'Bearer [hidden]')
    .replace(/\b[\w-]{0,32}(?:password|token|api[_-]?key|secret|private[_-]?key|cookie|authorization|mnemonic|seed[_-]?phrase)["']?\s*[:=][^\r\n]*/gi,'[hidden]')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}/g,'[hidden]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig,'[email]');
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,v])=>
    [key,/password|token|cookie|authorization|secret|private.?key|api.?key|mnemonic|seed.?phrase/i.test(key) ? '[hidden]' : redact(v)]));
  return value;
}

export function workspaceContext(path) {
  const root = realpathSync(path);
  if (!lstatSync(root).isDirectory()) throw Error('Expected a project directory');
  function locate(name,create=false) {
    if (name==='.') return root;
    if (typeof name !== 'string' || /[\0-\x1f:]/.test(name)) throw Error('Invalid project path');
    let file=root;
    for(const part of name.split(/[\\/]/)) {
      if (!part || /[. ]$/.test(part) || privateFile.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))
        throw Error('Unsafe project path');
      file=join(file,part);
      if (create && !existsSync(file)) mkdirSync(file);
      if (lstatSync(file).isSymbolicLink()) throw Error('Linked project paths are not supported');
    }
    const rel=relative(root,realpathSync(file));
    if (isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep)) throw Error('Outside project');
    return file;
  }
  function resolveFile(name) {
    const path=locate(name);
    if (!lstatSync(path).isFile()) throw Error('Expected a regular file');
    return path;
  }
  function directory(name,create=false) {
    const path=locate(name,create);
    if (!lstatSync(path).isDirectory()) throw Error('Expected a folder');
    return path;
  }
  return {root,resolveFile,directory};
}
export function readJSON(path) {
  if (lstatSync(path).size>64*1024*1024) throw Error('JSON exceeds 64 MiB');
  return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
}
