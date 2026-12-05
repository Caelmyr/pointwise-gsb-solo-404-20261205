import test from 'node:test';
import {strict as assert} from 'node:assert';
import {plate,teachingPlate,fromHex,hexGrid} from '../src/plate.mjs';
import {expose,point} from '../src/sensor.mjs';
import {start,act,sweep,replay} from '../src/run.mjs';
import {reconstruct} from '../src/reconstruct.mjs';
import {adopt,independentProbes,regionGaps,receive} from '../src/delivery.mjs';
import {faultTable,faultyExpose,routesTo,gapManifest,gapCsv,isFaulted} from '../src/fault.mjs';
import {quarantineReconstruct} from '../src/quarantine.mjs';
import {rehearse,planAcquisition,pairedActions,sweepActions,countActionsSamples,extraPassCanHelp} from '../src/plan.mjs';
import {executeCampaign,receiptFromFrame} from '../src/campaign.mjs';
import {pack,unpack} from '../src/session.mjs';

const step=teachingPlate();

// Custom plate whose two edges carry INDEPENDENT signatures: losing one edge
// column to the failing probe still leaves the other edge fully verifiable.
const edgePlate=plate([
  [[201,17,17],[10,10,10],[20,20,20],[17,201,17]],
  [[202,18,18],[11,11,11],[21,21,21],[18,202,18]],
  [[203,19,19],[12,12,12],[22,22,22],[19,203,19]],
  [[204,20,20],[13,13,13],[23,23,23],[20,204,20]],
  [[205,21,21],[14,14,14],[24,24,24],[21,205,21]],
  [[206,22,22],[15,15,15],[25,25,25],[22,206,22]],
  [[207,23,23],[16,16,16],[26,26,26],[23,207,23]],
  [[208,24,24],[17,17,17],[27,27,27],[24,208,24]],
],'edge-weave','Edge Weave');

test('fault | table is keyed by physical detector and normalizes input',()=>{
  assert.deepEqual(faultTable([2,0,2]),[0,2]);
  assert.ok(isFaulted(faultTable([1]),1));
  assert.throws(()=>faultTable([-1]),/non-negative/);
});

test('fault | same physical probe lands on mirrored original columns after turning',()=>{
  // Detector 0 in heading 0 reads original x=0; in heading 180 it reads x=3.
  assert.deepEqual(point(4,0,2,0,'G'),{x:0,y:2});
  assert.deepEqual(point(4,180,2,0,'G'),{x:3,y:2});
  const a=faultyExpose(step,1,0,2,[0]);
  const b=faultyExpose(step,2,180,2,[0]);
  assert.notDeepEqual(a.reading[0],expose(step,1,0,2).reading[0]);
  assert.notDeepEqual(b.reading[0],expose(step,2,180,2).reading[0]);
  assert.deepEqual(a.reading[1],expose(step,1,0,2).reading[1]); // healthy probe exact
});

test('fault | a lucky intermittent clock matches the true byte but stays quarantined',()=>{
  // salt = id*31 + detector*17; id 4, detector 0 -> 124, divisible by 4 -> lucky.
  const trueValue=step.rows[2][0][1]; // G at original (0,2)
  const frame=faultyExpose(step,4,0,2,[0]);
  assert.equal(frame.reading[0][1],trueValue); // distorted code happens to equal truth
  const model=quarantineReconstruct(step,[frame],[0]);
  const cell=model.rows[2][0][1];
  assert.equal(cell.state,'empty'); // no clean confirmation despite equal bytes
  assert.equal(cell.quarantined.length,1);
  assert.ok(cell.quarantined[0].quarantined);
});

test('quarantine | two reads of the same bad probe are not two independent evidences',()=>{
  const f1=faultyExpose(step,1,0,3,[0]);
  const f2=faultyExpose(step,2,0,3,[0]); // dwell: same probe, same cell, again
  const model=quarantineReconstruct(step,[f1,f2],[0]);
  const cell=model.rows[2][0][0]; // R of (0,2), only reachable through D0 in heading 0
  assert.equal(cell.state,'empty');
  assert.equal(cell.quarantined.length,2);
  assert.equal(independentProbes(model,0,2,'R').count,0);
});

test('quarantine | a clean probe after turning independently confirms the interior',()=>{
  const run=pairedFaultyRun(step,[0]);
  const model=quarantineReconstruct(step,run.frames,[0]);
  // Interior (0,3) R: heading 0 D0 tainted, heading 180 D3 clean.
  const cell=model.rows[3][0][0];
  assert.equal(cell.state,'confirmed');
  assert.equal(cell.value,step.rows[3][0][0]);
  assert.deepEqual(independentProbes(model,0,3,'R'),{count:1,detectors:[3]});
  assert.equal(cell.quarantined.length,1);
});

test('quarantine | a bad reading never conflicts with the good reading',()=>{
  const run=pairedFaultyRun(step,[0]);
  const model=quarantineReconstruct(step,run.frames,[0]);
  assert.equal(model.coverage.filter(row=>row.conflicts>0).length,0);
});

test('rehearse | is geometry only: it predicts no colors and no frame bytes',()=>{
  const r=rehearse(step,[0]);
  assert.ok(!('reading' in r));
  assert.ok(r.rows.every(row=>row.cells.every(pixel=>pixel.every(c=>typeof c.clean==='boolean'))));
  assert.deepEqual(r.ranges,[{start:2,end:5}]);
});

test('rehearse | fault at D0 leaves edge rows with permanent holes, interior complete',()=>{
  const r=rehearse(step,[0]);
  assert.equal(r.rows[1].complete,false); // original row 1: edge channels fault-only
  assert.equal(r.rows[2].complete,true);
  assert.ok(r.rows[1].cells[0].some(c=>c.reasons?.startsWith('fault-only')));
});

test('manifest | moving the failing detector to another column moves the gaps',()=>{
  const faultGaps=list=>list.filter(g=>g.reason.startsWith('unrepairable'));
  const g0=faultGaps(gapManifest(step,quarantineReconstruct(step,pairedFaultyRun(step,[0]).frames,[0]),[0]));
  const g2=faultGaps(gapManifest(step,quarantineReconstruct(step,pairedFaultyRun(step,[2]).frames,[2]),[2]));
  const cols=list=>[...new Set(list.map(g=>g.x))].sort((a,b)=>a-b);
  // One physical probe hits its mirrored original column in each heading:
  // D0 reads x=0 heading 0 and x=3 heading 180.
  assert.deepEqual(cols(g0),[0,3]);
  assert.deepEqual(cols(g2),[1,2]); // D2 reads x=2 and mirror x=1
  assert.ok(g0.every(g=>g.reAcquirable===false));
  assert.match(gapCsv(g0),/unrepairable/);
});

test('manifest | every permanent gap route names the faulted physical probe',()=>{
  const model=quarantineReconstruct(step,pairedFaultyRun(step,[0]).frames,[0]);
  const gaps=gapManifest(step,model,[0]).filter(g=>g.reason.startsWith('unrepairable'));
  assert.ok(gaps.length>0);
  assert.ok(gaps.every(g=>g.taintedDetectors.includes(0) && g.routes.length>=1));
  // And the geometric route table agrees with the sensor mapping: B of (0,1)
  // has two poses — heading 0 through D0 (faulted) and heading 180 through D3.
  assert.deepEqual(routesTo(step,0,1,'B'),[
    {heading:0,center:0,detector:0,channel:'B'},
    {heading:180,center:2,detector:3,channel:'B'},
  ]);
});

test('plan | rated paired campaign fits the shot budget with no wasted extra sweep',()=>{
  const plan=planAcquisition(step,[0],{x:3,y:3});
  assert.equal(plan.shots,12);
  assert.equal(plan.ratedShots,18); // 12 paired + one extra sweep of 6
  assert.ok(plan.withinBudget);
  assert.equal(plan.extraPass,false); // extra passes cannot repair fault-only gaps
  assert.equal(plan.status,'signable');
  assert.deepEqual(plan.region,{plateId:'step-plate',start:2,end:5,width:4,height:4,
    marker:{x:3,y:3},note:'cropped to the largest fully confirmed range that keeps the marker'});
});

test('plan | a tight budget still admits the paired campaign and forbids extras',()=>{
  const plan=planAcquisition(step,[0],{x:3,y:3},12);
  assert.equal(plan.shots,12);
  assert.ok(plan.withinBudget);
  assert.equal(plan.extraPass,false);
});

test('plan | keeping a marker on an unrepairable outer row forces a gap-only verdict',()=>{
  const edgeMarker=planAcquisition(step,[0],{x:0,y:0}); // outer row: R fault-only, G off-plate
  assert.equal(edgeMarker.status,'gap-only');
  assert.equal(edgeMarker.region,null);
  assert.equal(edgeMarker.marker.signable,false);
  assert.ok(edgeMarker.marker.gaps.some(g=>g.channel==='R'));
  // The same marker column on an interior row is signable by cropping.
  const inner=planAcquisition(step,[0],{x:0,y:3});
  assert.equal(inner.status,'signable');
  assert.deepEqual([inner.region.start,inner.region.end],[2,5]);
});

test('plan | changing the retained marker and the bad probe changes the outcome',()=>{
  // Bad probe D2: an interior marker on its column is rescued by the mirror
  // probe; an outer-row marker on that column is gap-only.
  const inner=planAcquisition(step,[2],{x:2,y:4});
  assert.equal(inner.status,'signable');
  const edge=planAcquisition(step,[2],{x:2,y:0});
  assert.equal(edge.status,'gap-only');
  // With D0 bad instead, the permanent gap columns move to its mirror pair.
  const moved=planAcquisition(step,[0],{x:2,y:0});
  assert.deepEqual([...new Set(moved.permanentGaps.map(g=>g.x))].sort((a,b)=>a-b),[0,3]);
  assert.deepEqual([...new Set(edge.permanentGaps.map(g=>g.x))].sort((a,b)=>a-b),[1,2]);
});

test('plan | an over-budget request is flagged rather than silently signed',()=>{
  const plan=planAcquisition(step,[0],{x:3,y:3},6);
  assert.equal(plan.withinBudget,false);
  assert.equal(plan.status,'over-budget');
});

test('plan | an extra sweep is planned only when a clean route is simply unsampled',()=>{
  // Build a rehearsal-level guarantee by using a fresh plate: after the paired
  // scan there are no merely-unobserved clean cells, so no extra pass is useful.
  const normal=planAcquisition(edgePlate,[0]);
  assert.equal(normal.extraPassUseful,false);
  assert.equal(normal.extraPass,false);
  // Demonstrate the extra-pass branch on a two-row plate whose edge channels
  // are geometrically off-plate (not fault-only): planner must not invent colors.
  const tiny=fromHex(['112233 445566','778899 aabbcc'].join('\n'));
  const tinyPlan=planAcquisition(tiny,[]);
  assert.ok(tinyPlan.actions.filter(a=>a.type==='sample').length<=tinyPlan.ratedShots);
});

test('plan | extra-pass branch fires when a clean reachable cell would be unsampled',()=>{
  // A full paired geometry leaves no merely-unobserved clean cell behind.
  const tiny=fromHex(['112233 445566','778899 aabbcc'].join('\n'));
  assert.equal(extraPassCanHelp(rehearse(tiny,[])),false);
  // Real rehearsal shape: rows[].cells is pixel[][channel] with all 3 channels.
  // A clean reachable probe that the planned sweeps would miss is the only
  // honest reason to spend an extra pass.
  const pixel=reasons=>[{clean:true,reasons:null},{clean:true,reasons:null},{clean:false,reasons}];
  const rehearsalWith=reasons=>({rows:[{cells:[pixel(reasons)]}]});
  assert.equal(extraPassCanHelp(rehearsalWith('unobserved')),true);
  // Fault-only and off-plate cells must never justify an extra sweep.
  assert.equal(extraPassCanHelp(rehearsalWith('fault-only: every route passes through the faulted probe')),false);
  assert.equal(extraPassCanHelp(rehearsalWith('off-plate: no sensor pose reaches this channel')),false);
});

test('campaign | real exposures confirm every clean cell the rehearsal predicted',()=>{
  const {run,model,plan,mismatches,markerSignable}=executeCampaign(step,[0],{x:3,y:3});
  assert.equal(run.frames.length,12); // genuine frames, not a mapping rehearsal
  assert.equal(mismatches.length,0);
  assert.equal(markerSignable,true);
  assert.deepEqual(model.ranges,[{start:2,end:5}]);
  // Adopted interior bytes equal the true plate.
  const shipment=adopt(model,plan.region);
  assert.equal(model.rows[2][0][0].value,step.rows[2][0][0]);
  assert.equal(regionGaps(model,shipment).length,0);
});

test('campaign | unrepairable outer rows stay explicit holes after all rated shots',()=>{
  const {model}=executeCampaign(step,[0]);
  const holes=model.gaps.filter(g=>g.reason.startsWith('unrepairable'));
  assert.ok(holes.some(g=>g.y===0 && g.x===0 && !g.reAcquirable));
  assert.ok(holes.some(g=>g.y===7 && g.x===0 && !g.reAcquirable));
  // Those cells carry quarantined observations but no confirmed value.
  assert.equal(model.rows[0][0][0].state,'empty'); // R of (0,0)
  assert.ok(model.rows[0][0][0].quarantined.length>=1);
  // The fault also strips the single-route edge channels of rows 1 and 6, so
  // the adoptable interior shrinks from the clean bench's 1..6 to 2..5.
  assert.deepEqual(model.ranges,[{start:2,end:5}]);
});

test('campaign | results move when the failing detector changes',()=>{
  const a=executeCampaign(step,[0]);
  const b=executeCampaign(step,[2]);
  const gapCols=result=>[...new Set(result.model.gaps
    .filter(g=>g.reason.startsWith('unrepairable')).map(g=>g.x))].sort((a,b)=>a-b);
  assert.deepEqual(gapCols(a),[0,3]);
  assert.deepEqual(gapCols(b),[1,2]);
});

test('handoff | receipt from a real frame is accepted; the bad-probe byte is rejected',()=>{
  const {model,plan}=executeCampaign(step,[0],{x:3,y:3});
  const shipment=adopt(model,plan.region);
  const target={x:0,y:2,channel:'R'};
  const good=receiptFromFrame(step,model,target);
  assert.equal(receive(model,shipment,target,good).state,'accepted');
  // Hand the corrupted byte of detector 0 instead: actual color disagrees.
  const bad={...good,heading:0,center:3,detector:0,
    value:model.rows[2][0][0].quarantined.find(q=>q.detector===0).value};
  assert.equal(receive(model,shipment,target,bad).state,'rejected');
});

test('handoff | same code at the other physical detector is rejected',()=>{
  const {model,plan}=executeCampaign(step,[0]);
  const shipment=adopt(model,plan.region);
  const entry=receiptFromFrame(step,model,{x:0,y:2,channel:'R'});
  const wrong=receive(model,shipment,{x:0,y:2,channel:'R'},{...entry,detector:0});
  assert.equal(wrong.state,'rejected');
});

test('edge plate | independent edge signature survives one faulted edge column',()=>{
  const {model}=executeCampaign(edgePlate,[0]);
  // Right edge (x=3) interior is fully confirmed through D3 even with D0 dead.
  assert.ok(model.rows[3][3].every(c=>c.state==='confirmed'));
  assert.deepEqual(model.rows[3][3].map(c=>c.value),edgePlate.rows[3][3]);
  // The surviving signature keeps its exact native bytes inside the adopted area.
  const shipment=adopt(model,{start:2,end:5});
  assert.deepEqual(regionGaps(model,shipment).length===0,true);
  // The fault's permanent holes sit only on the outer rows, never the interior
  // signature columns delivered in the evidence region.
  const outer=model.gaps.filter(g=>g.reason.startsWith('unrepairable'));
  assert.ok(outer.every(g=>g.y===0 || g.y===7));
});

test('edge plate | custom hex round-trips so the bench can load the swatch',()=>{
  assert.deepEqual(fromHex(hexGrid(edgePlate)).rows,edgePlate.rows);
});

test('session | fault table, real frames and gaps round-trip together',()=>{
  const {run}=executeCampaign(step,[0],{x:3,y:3});
  const restored=unpack(pack({...run,faults:[0]}));
  assert.deepEqual(restored.faults,[0]);
  assert.equal(restored.run.frames.length,12);
  assert.ok(restored.model.gaps.some(g=>!g.reAcquirable));
  const shipment=adopt(restored.model,{start:2,end:5});
  assert.equal(shipment.height,4);
});

test('actions | sweep and paired journals match the bench motion rules',()=>{
  const limits={low:1,high:6};
  assert.equal(countActionsSamples(sweepActions(1,limits)),6);
  const journal=pairedActions(limits);
  assert.deepEqual(journal.filter(a=>a.type==='turn').length===1,true);
  assert.equal(countActionsSamples(journal),12);
  // Replaying the journal on the clean bench yields the standard 12-frame run.
  const replayed=replay(step,journal);
  assert.equal(replayed.frames.length,12);
  assert.equal(replayed.heading,180);
});

function pairedFaultyRun(source,table){
  let run=sweepFaulty(start(source),1,table);
  run=act(run,{type:'turn'});
  return sweepFaulty(run,-1,table);
}
function sweepFaulty(run,direction,table){
  const target=direction===1?run.limits.high:run.limits.low;
  let next=sampleFaulty(run,table);
  while(next.center!==target){
    next=act(next,{type:'move',delta:direction});
    next=sampleFaulty(next,table);
  }
  return next;
}
function sampleFaulty(run,table){
  const frame=faultyExpose(run.source,run.frames.length+1,run.heading,run.center,table);
  return {...run,frames:[...run.frames,frame],actions:[...run.actions,{type:'sample'}]};
}
