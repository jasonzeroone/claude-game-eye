import { inspect } from '../inspect.mjs';
import { render } from '../dashboard.mjs';

// Only this trusted entrypoint runs. A plan never supplies a module or command.
process.once('message',async ({root,plan,allowPlay})=>{
  try{
    const report=await inspect(root,plan,{allowPlay,render});
    process.send({completed:report.id,pass:report.gate.pass});
  }catch{process.exitCode=1}
  finally{process.disconnect()}
});
