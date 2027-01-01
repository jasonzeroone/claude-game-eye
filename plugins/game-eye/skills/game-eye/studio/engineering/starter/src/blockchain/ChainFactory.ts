import {MockChainAdapter} from './MockChainAdapter.ts';
import {WaxChainAdapter,EvmChainAdapter,SolanaChainAdapter} from './ChainDrivers.ts';
import type {IChainAdapter} from './IChainAdapter.ts';
type Config={mode:'mock'}|
  {mode:'wax';network:string;transport:ConstructorParameters<typeof WaxChainAdapter>[1]}|
  {mode:'evm';network:string;transport:ConstructorParameters<typeof EvmChainAdapter>[1]}|
  {mode:'solana';network:string;transport:ConstructorParameters<typeof SolanaChainAdapter>[1]};
export function createChain(config?:{mode:'mock'}):MockChainAdapter;
export function createChain(config:Config):IChainAdapter;
export function createChain(config:Config={mode:'mock'}):IChainAdapter{
  switch(config.mode){
    case 'mock':return new MockChainAdapter();
    case 'wax':return new WaxChainAdapter(config.network,config.transport);
    case 'evm':return new EvmChainAdapter(config.network,config.transport);
    case 'solana':return new SolanaChainAdapter(config.network,config.transport);
    default:throw Error('Unsupported chain');
  }
}
export const ChainFactory={create:createChain};
