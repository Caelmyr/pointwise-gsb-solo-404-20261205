import {act,start} from './run.mjs';
import {faultyExpose} from './fault.mjs';
import {quarantineReconstruct} from './quarantine.mjs';
import {planAcquisition,countActionsSamples} from './plan.mjs';

// Execute a planned campaign with REAL exposures through the faulted head.
// Unlike rehearse(), every sampled frame here carries genuine bytes; a mapping
// rehearsal alone can never stand in for these colors.
export function executeCampaign(source, table=[], marker=null, budgetShots=null) {
  const faults = faultTableLocal(table);
  const plan = planAcquisition(source,faults,marker,budgetShots);
  let run = start(source);
  for (const action of plan.actions) {
    if (action.type==='sample') {
      const frame = faultyExpose(source,run.frames.length+1,run.heading,run.center,faults);
      run = {...run,frames:[...run.frames,frame],actions:[...run.actions,{type:'sample'}]};
    } else {
      run = act(run,action);
    }
  }
  const model = quarantineReconstruct(source,run.frames,faults);
  // Every clean channel the rehearsal predicted must really be confirmed now.
  const predicted = plan.rehearsal.rows;
  const mismatches=[];
  for (let y=0;y<source.height;y++) {
    for (let x=0;x<source.width;x++) {
      for (const [index,channel] of channelList.entries()) {
        const cleanPredicted = predicted[y].cells[x][index].clean;
        const actualState = model.rows[y][x][index].state;
        if (cleanPredicted && actualState!=='confirmed') {
          mismatches.push({x,y,channel,predicted:'confirmed',actual:actualState});
        }
      }
    }
  }
  return {run,model,plan,mismatches,
    markerSignable: marker ? model.rows[marker.y][marker.x].every(cell=>cell.state==='confirmed') : null};
}

const channelList=Object.freeze(['R','G','B']);
function faultTableLocal(detectors){return [...new Set(detectors)].sort((a,b)=>a-b);}

// Build a handoff receipt entry from an ACTUAL captured frame at an original
// point. The handover desk reads finished frames plus this run's real probes.
export function receiptFromFrame(source, model, target) {
  for (const frame of model.rows[target.y][target.x][channelIndex(target.channel)].sources) {
    return {plateId:source.id,heading:frame.heading,center:frame.center,
      detector:frame.detector,channel:target.channel,value:frame.value,frame:frame.frame};
  }
  return null;
}
function channelIndex(channel){return channelList.indexOf(channel);}

export {countActionsSamples};
