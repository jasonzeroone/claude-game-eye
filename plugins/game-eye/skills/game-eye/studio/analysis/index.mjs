import { isAbsolute, join, relative, sep } from 'node:path';
import { audioReport } from './audio.mjs';
import { visualReport } from './visual.mjs';
import { motionReport } from './motion.mjs';
import { adaptNative } from './native.mjs';
import { readTrace } from './trace.mjs';
import { worldReport } from './world.mjs';
import { uiReport } from './ui.mjs';
import { writeFileSync, realpathSync, statSync, readFileSync } from 'node:fs';
import { performanceReport, verifyCounters } from './performance.mjs';

export async function analyze(input,context) {
  const report = {summary:{},measurements:{},findings:[],artifacts:[],limitations:[]};
  const env = {
    ...report,
    read(name) {
      if (typeof name!=='string'||!name||/[:\\\0]/.test(name)||isAbsolute(name)||name.split('/').includes('..'))
        throw Error('Use a project-relative file with forward slashes.');
      const file=realpathSync(context.resolveFile(name));
      const rel=relative(realpathSync(context.root),file);
      if (rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)) throw Error('File outside project.');
      const stat=statSync(file);
      if (!stat.isFile()||stat.size>96*1024*1024) throw Error('Expected a regular input file up to 96 MiB.');
      return readFileSync(file);
    },
    issue(id,title,detail,severity='warning',extra={}) {
      report.findings.push({id,title,detail,severity,...extra});
    },
    write(label,path,data) {
      if (!context?.out) return;
      writeFileSync(join(context.out,path),data,{flag:'wx'});
      report.artifacts.push({label,path});
    },
  };
  if (input.editor||input.unreal) input=adaptNative(input,env);
  if (input.trace&&input.frames) throw Error('Use either frame data or a trace.');
  if (input.trace) input={...input,frames:readTrace(input.trace,env)};
  if (input.frames) performanceReport(input.frames,input.budgets,env,context?.baseline?.measurements?.performance);
  verifyCounters(input.budgets,env);
  if (input.ui) uiReport(input.ui,env);
  if (input.world) worldReport(input.world,env,input.budgets);
  if (input.characters) motionReport(input.characters,env);
  if (input.visual) visualReport(input.visual,env);
  if (input.audio) audioReport(input.audio,env,input.budgets);
  return report;
}
