import {simulateEconomy} from './economy.mjs';
import {exerciseLedger} from './ledger.mjs';
import {readJSON} from '../context.mjs';
import {inspectMultiplayer} from './multiplayer.mjs';

export function analyze(input,ctx){
  const kind=input.multiplayer===undefined?'simulation':input.web3||input.economy?'simulation and multiplayer capture':'multiplayer capture';
  const report={kind,summary:{},findings:[],limitations:[]};
  if(input.economy)report.economy=simulateEconomy(input.economy,report);
  if(input.web3)report.web3=exerciseLedger(input.web3,report);
  if(input.multiplayer!==undefined){
    if(typeof input.multiplayer!=='string')throw Error('Import the project-relative multiplayer capture');
    report.multiplayer=inspectMultiplayer(readJSON(ctx.resolveFile(input.multiplayer)),report,input);
  }
  if(!Object.keys(report.summary).length)throw Error('Choose a supported lab');
  return report;
}
