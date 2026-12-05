import {channels,point} from './sensor.mjs';
import {faultTable,routesTo,taintedRoutes} from './fault.mjs';
import {travelLimits} from './run.mjs';

// Pure geometry rehearsal. This produces NO colors — only the map of which
// physical detector would hit which original cell under each planned pose.
// A cell channel is clean only if at least one reachable route avoids the fault.
export function rehearse(source, table=[]) {
  const faults = faultTable(table);
  const blocked = taintedRoutes(source,faults);
  const reach = Array.from({length:source.height},()=>
    Array.from({length:source.width},()=>channels.map(()=>({routes:[],clean:0,tainted:0,geometric:false}))));
  const limits = travelLimits(source);
  for (const heading of [0,180]) {
    for (let center=limits.low;center<=limits.high;center++) {
      for (let detector=0;detector<source.width;detector++) {
        const tainted = isFaultedLocal(faults,detector);
        for (const channel of channels) {
          let landing;
          try { landing = point(source.width,heading,center,detector,channel); } catch { continue; }
          if (landing.y<0 || landing.y>=source.height) continue;
          const cell = reach[landing.y][landing.x][channels.indexOf(channel)];
          cell.geometric = true;
          cell.routes.push({heading,center,detector,channel,tainted});
          if (tainted) cell.tainted++; else cell.clean++;
        }
      }
    }
  }
  const rows = reach.map((row,y)=>({
    y,
    complete:row.every(pixel=>pixel.every(channel=>channel.clean>0)),
    cells:row.map(pixel=>pixel.map(channel=>({
      clean:channel.clean>0,
      reasons:channel.clean>0?null
        :channel.geometric?'fault-only: every route passes through the faulted probe'
        :'off-plate: no sensor pose reaches this channel',
    }))),
  }));
  const ranges=[];
  for (const row of rows) {
    if (!row.complete) continue;
    const last=ranges.at(-1);
    if (last?.end===row.y-1) last.end=row.y;
    else ranges.push({start:row.y,end:row.y});
  }
  return {plateId:source.id,width:source.width,height:source.height,faults,rows,ranges,limits};
}

function isFaultedLocal(faults,detector){return faults.includes(detector);}

// Action journal for one sweep of every legal carriage row in a direction.
export function sweepActions(direction, limits) {
  if (direction!==1 && direction!==-1) throw new RangeError('Choose a scan direction.');
  const distance = direction===1 ? limits.high-limits.low : limits.low-limits.high;
  const actions=[{type:'sample'}];
  for (let step=0;step<Math.abs(distance);step++) actions.push({type:'move',delta:direction},{type:'sample'});
  return actions;
}

// The reference campaign: forward sweep, true head rotation, return sweep.
export function pairedActions(limits) {
  return [...sweepActions(1,limits),{type:'turn'},...sweepActions(-1,limits)];
}

function countSamples(actions){return actions.filter(action=>action.type==='sample').length;}
export const countActionsSamples=countSamples;

// Does another pass add any INDEPENDENT evidence? A third sweep only re-reads
// poses whose detector is already in the journal, so fault-only gaps stay fault-
// only. The only honest extra-pass benefit is an unobserved clean channel.
export function extraPassCanHelp(rehearsal) {
  return rehearsal.rows.some(row=>row.cells.some(pixel=>pixel.some(channel=>{
    if (channel.clean) return false;
    const reason=channel.reasons ?? '';
    // Off-plate and fault-only holes can never be helped by another sweep.
    return !reason.startsWith('off-plate') && !reason.startsWith('fault-only');
  })));
}

function markerGaps(rehearsal, marker) {
  const hit=[];
  for (const [index,channel] of channels.entries()) {
    const cell=rehearsal.rows[marker.y].cells[marker.x][index];
    if (!cell.clean) hit.push({...marker,channel,reason:cell.reasons});
  }
  return hit;
}

// Plan a signable campaign inside the rated shot budget.
// budgetShots counts captures; the rated campaign is one paired scan (two
// sweeps) plus at most one extra sweep.
export function planAcquisition(source, table=[], marker=null, budgetShots=null) {
  const faults = faultTable(table);
  const limits = travelLimits(source);
  const paired = pairedActions(limits);
  const sweepShots = Math.abs(limits.high-limits.low)+1;
  const rated = budgetShots ?? sweepShots*3; // paired scan + one extra sweep allowed
  const rehearsal = rehearse(source,faults);
  const extraUseful = extraPassCanHelp(rehearsal);
  let actions=paired;
  let extraPass=false;
  if (extraUseful && countSamples(paired)+sweepShots<=rated) {
    // Re-orient and sweep once more so any merely unobserved clean route is hit.
    actions=[...paired,{type:'turn'},...sweepActions(1,limits)];
    extraPass=true;
  }
  const markerReport = marker ? (()=>{
    const gaps=markerGaps(rehearsal,marker);
    return {...marker,signable:gaps.length===0,gaps};
  })() : null;
  const region = marker ? (()=>{
    const containing = rehearsal.ranges
      .filter(range=>range.start<=marker.y && range.end>=marker.y)
      .sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0] ?? null;
    if (containing) return {plateId:source.id,start:containing.start,end:containing.end,
      width:source.width,height:containing.end-containing.start+1,
      marker:{...marker},note:'cropped to the largest fully confirmed range that keeps the marker'};
    return null;
  })() : (rehearsal.ranges[0] ? {...rehearsal.ranges
      .sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0],plateId:source.id,
      width:source.width,note:'largest fully confirmed range'} : null);
  const permanentGaps=rehearsal.rows.flatMap(row=>row.cells.flatMap((pixel,x)=>
    pixel.map((channel,index)=>({x,y:row.y,channel:channels[index],...channel}))
      .filter(channel=>!channel.clean && channel.reasons?.startsWith('fault-only'))));
  const status = marker && !markerReport.signable ? 'gap-only'
    : region ? (countSamples(actions)<=rated ? 'signable' : 'over-budget')
    : 'gap-only';
  return {
    plateId:source.id,
    faults,
    marker:markerReport,
    actions,
    shots:countSamples(actions),
    ratedShots:rated,
    withinBudget:countSamples(actions)<=rated,
    extraPass,
    extraPassUseful:extraUseful,
    rehearsal,
    region,
    permanentGaps,
    status,
  };
}

// The routes physically available for one marker channel, for receipt planning.
export function markerRoutes(source, marker, channel) {
  return routesTo(source,marker.x,marker.y,channel);
}
