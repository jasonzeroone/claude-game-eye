import {flatView} from './flat.mjs';
import {volumeView} from './volume.mjs';

export function createView(canvas,mode,THREE){
  if(mode==='2d')return flatView(canvas);
  if(mode==='3d')return volumeView(canvas,THREE);
  throw Error('Unknown view mode');
}
