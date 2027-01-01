import {appendFileSync} from 'node:fs';
import {inspect} from '../inspect.mjs';
import {workspaceContext,readJSON} from '../context.mjs';
import {render} from '../dashboard.mjs';

try {
  const ctx=workspaceContext(process.argv[2]??'.');
  const plan=readJSON(ctx.resolveFile('game-eye.json'));
  const report=await inspect(ctx.root,plan,{render});
  const {errors,warnings,pass}=report.gate;
  const count=report.findings.filter(f=>f.status==='unverified').length;
  // Do not interpolate untrusted project names, paths or diagnostic messages
  // into GitHub Actions annotations, Markdown or command output.
  const summary='### Game Eye · '+(pass?'Passed':'Failed')+'\n\n'+
    errors+' error(s), '+warnings+' warning(s), '+count+' unverified.\n\n'+
    Object.entries(report.results).map(([name,r])=>'- '+name+' — '+(r.error?'incomplete':r.kind)).join('\n')+'\n';
  console.log(summary);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  if(!pass)process.exitCode=1;
} catch {
  console.error('Game Eye could not complete the inspection. Check the plan locally.');
  process.exitCode=2;
}
