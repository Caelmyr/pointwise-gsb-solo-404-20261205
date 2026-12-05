import {plate} from './plate.mjs';
import {replay} from './run.mjs';
import {reconstruct} from './reconstruct.mjs';
import {quarantineReconstruct} from './quarantine.mjs';
import {adopt,receive} from './delivery.mjs';

export const storageKey = 'slit-weave:original-session-v1';

export function pack({source,actions,faults=[]}, adoption=null, receipt=null) {
  return JSON.stringify({version:1,plate:{id:source.id,name:source.name,rows:source.rows},
    actions,faults:[...faults],adoption,receipt});
}

export function unpack(text) {
  const document = JSON.parse(text);
  if (document?.version!==1) throw new RangeError('This file is not a Slit Weave session.');
  const modelPlate = plate(document.plate?.rows,document.plate?.id,document.plate?.name);
  const run = replay(modelPlate,document.actions);
  const faults = Array.isArray(document.faults) ? document.faults : [];
  const model = faults.length
    ? quarantineReconstruct(modelPlate,run.frames,faults)
    : reconstruct(modelPlate,run.frames);
  if (faults.length) run.faults=[...faults];
  const adoption = document.adoption ? adopt(model,document.adoption) : null;
  if (adoption && document.adoption.plateId!==modelPlate.id) throw new Error('The adopted rows are for a different plate.');
  const receipt = adoption && document.receipt ? {target:document.receipt.target,entry:document.receipt.entry} : null;
  const verdict = receipt ? receive(model,adoption,receipt.target,receipt.entry) : null;
  return {run,model,adoption,receipt,verdict,faults};
}
