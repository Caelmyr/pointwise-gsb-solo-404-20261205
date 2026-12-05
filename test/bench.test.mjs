import test from 'node:test';
import {strict as assert} from 'node:assert';
import {plate,teachingPlate,fromHex,hexGrid} from '../src/plate.mjs';
import {point,expose,freezeFrame} from '../src/sensor.mjs';
import {start,act,sweep,replay,undo,travelLimits} from '../src/run.mjs';
import {reconstruct} from '../src/reconstruct.mjs';
import {adopt,pixelBytes,originCsv,receive} from '../src/delivery.mjs';
import {pack,unpack} from '../src/session.mjs';

const source=teachingPlate();
const first=()=>sweep(start(source),1);
const paired=()=>sweep(act(first(),{type:'turn'}),-1);
const modelOf=run=>reconstruct(run.source,run.frames);
const checkTarget={x:0,y:1,channel:'B'};
const trueReceipt={plateId:'step-plate',heading:180,center:2,detector:3,channel:'B',value:172};
const fullWork=()=>{
  const run=paired();
  const model=modelOf(run);
  return [run,model,adopt(model,{start:1,end:6})];
};

test('plate | keeps exact native codes and immutable rows',()=>{
  assert.deepEqual(source.rows[1][0],[30,49,172]);
  assert.ok(Object.isFrozen(source.rows[1][0]));
});
test('plate | rejects a nonrectangular plate',()=>assert.throws(()=>plate([[[1,2,3],[2,3,4]],[[5,6,7]]]),/three whole-number/));
test('plate | rejects out of range or fractional channels',()=>{
  assert.throws(()=>fromHex('000000 100000\nffffff zzzzzz'),/six hex digits/);
  assert.throws(()=>plate([[[0,256,0],[2,3,4]],[[5,6,7],[8,9,10.2]]]),/three whole-number/);
});
test('plate | custom grid round trips all hex bytes',()=>assert.deepEqual(fromHex(hexGrid(source)).rows,source.rows));
test('plate | bounds inspection to the current original dimensions',()=>{
  const big=teachingPlate('calibration-comb');
  assert.deepEqual([big.width,big.height],[7,10]);
  assert.throws(()=>teachingPlate('constructor'),/known plate/);
  assert.deepEqual(travelLimits(fromHex('000000 000000\n000000 000000')),{low:0,high:1});
});

test('head | channels in a single raw frame come from different rows',()=>{
  const raw=expose(source,1,0,1);
  assert.deepEqual(raw.reading[0],[10,49,164]);
  assert.notDeepEqual(raw.reading[0],source.rows[1][0]);
});
test('head | turn reverses both detector index and the sensor offsets',()=>{
  assert.deepEqual(point(4,180,2,3,'B'),{x:0,y:1});
  assert.deepEqual(point(4,180,2,0,'B'),{x:3,y:1});
  assert.equal(expose(source,1,180,2).reading[3][2],172);
});
test('head | plate edge reads missing outside original rows',()=>{
  assert.deepEqual(expose(source,1,0,0).reading[0],[null,40,172]);
  assert.equal(expose(source,1,180,7).reading[0][0],null);
});
test('head | raw input rejects impossible pose and out of bounds colors',()=>{
  assert.throws(()=>point(4,90,2,1,'R'),/real sensor index/);
  const bad=expose(source,1,0,0);
  const reading=bad.reading.map(r=>[10,...r.slice(1)]);
  assert.throws(()=>freezeFrame(source,2,{...bad,reading}),/whole bytes on the plate/);
});
test('head | acquisition duplicates are real distinct frame identities',()=>{
  const a=expose(source,1,0,2),b=expose(source,2,0,2);
  assert.notEqual(a.id,b.id);
  assert.deepEqual(a.reading,b.reading);
});

test('run | forward is six capture clocks on correct carriage rows',()=>{
  assert.deepEqual(first().frames.map(frame=>frame.center),[1,2,3,4,5,6]);
  assert.equal(first().center,6);
});
test('run | returning reverses travel without turning the sensor head',()=>{
  const returnRun=sweep(first(),-1);
  assert.deepEqual(returnRun.frames.slice(6).map(f=>f.center),[6,5,4,3,2,1]);
  assert.ok(returnRun.frames.every(f=>f.heading===0));
});
test('run | a two-row move acquires no hidden intermediate frame',()=>{
  const firstCapture=act(start(source),{type:'sample'});
  const jumped=act(firstCapture,{type:'move',delta:2});
  assert.equal(jumped.center,3);
  assert.equal(jumped.frames.length,1);
});
test('run | refused travel leaves active states and exact sources alone',()=>{
  const run=first();
  assert.throws(()=>act(run,{type:'move',delta:1}),/travel limit/);
  assert.equal(run.center,6);
  assert.equal(run.frames.length,6);
});
test('run | undo removes the latest sampled frame with replay',()=>{
  const previous=undo(paired());
  assert.equal(previous.frames.length,11);
  assert.equal(previous.heading,180);
  assert.deepEqual(replay(previous.source,previous.actions),previous);
});

test('weave | first pass and unchanged-head return have four complete rows',()=>{
  assert.deepEqual(modelOf(first()).coverage.map(x=>x.confirmed),[4,8,12,12,12,12,8,4]);
  assert.deepEqual(modelOf(sweep(first(),-1)).ranges,[{start:2,end:5}]);
});
test('weave | paired pass supplies exactly two more complete rows',()=>assert.deepEqual(modelOf(paired()).ranges,[{start:1,end:6}]));
test('weave | a dwell preserves two original observations at the same real row',()=>{
  let run=act(start(source),{type:'move',delta:1});
  run=act(act(run,{type:'sample'}),{type:'sample'});
  assert.deepEqual(modelOf(run).rows[2][0][1].sources.map(x=>x.frame),[1,2]);
});
test('weave | an unobserved carriage row is missing its actual three channel lines',()=>{
  const captures = [1,2,4,5,6].map((center,i)=>expose(source,i+1,0,center));
  assert.deepEqual(reconstruct(source,captures).coverage.slice(2,5).map(row=>row.confirmed),[8,8,8]);
});
test('weave | inconsistent repeated codes are displayed as conflict, not averaged',()=>{
  const run=paired();
  const raw=expose(source,13,180,3,'calibration frame');
  const reading=raw.reading.map(([r,g,b],i)=>[r,i===3?181:g,b]);
  const joined=act(run,{type:'attach-frame',frame:{...raw,reading}});
  const hit=modelOf(joined).rows[3][0][1];
  assert.equal(hit.state,'conflict');
  assert.deepEqual(hit.sources.map(p=>p.value),[67,67,181]);
  assert.equal(hit.value,null);
});

test('delivery | native bytes contain only actual contiguous complete rows',()=>{
  const [,model,shipment]=fullWork();
  assert.equal(pixelBytes(model,shipment).length,4*6*4);
  assert.deepEqual([...pixelBytes(model,shipment).slice(0,4)],[30,49,172,255]);
});
test('delivery | color CSV retains original position and raw flipped evidence',()=>{
  const [,model,shipment]=fullWork();
  const csv=originCsv(model,shipment);
  assert.match(csv,/step-plate,0,1,B,172,11,2,180,3,carriage/);
  assert.equal(csv.match(/step-plate,0,2,G,/g).length,2);
});
test('delivery | cannot adopt incomplete edges',()=>assert.throws(()=>adopt(modelOf(first()),{start:1,end:6}),/confirmed colors/));
test('delivery | accepts independently recorded color at the correct detector',()=>{
  const [,model,shipment]=fullWork();
  assert.equal(receive(model,shipment,checkTarget,trueReceipt).state,'accepted');
  assert.equal(receive(model,shipment,checkTarget,{...trueReceipt,center:null}).state,'waiting');
});
test('delivery | identical color code at a different physical detector is rejected',()=>{
  const [,model,shipment]=fullWork();
  const rejected = receive(model,shipment,checkTarget,{...trueReceipt,detector:0});
  assert.deepEqual(rejected.actual,{x:3,y:1});
  assert.equal(rejected.state,'rejected');
  assert.equal(receive(model,shipment,checkTarget,{...trueReceipt,plateId:'not-the-plate'}).state,'rejected');
});

test('session | empty project round trips without a phantom scan',()=>{
  const restored=unpack(pack(start(source)));
  assert.equal(restored.run.frames.length,0);
  assert.equal(restored.adoption,null);
});
test('session | restores actual repeated reads in a partially returned scan',()=>{
  const run=act(act(act(first(),{type:'turn'}),{type:'sample'}),{type:'sample'});
  const restored=unpack(pack(run));
  assert.deepEqual(restored.run.frames.slice(6).map(f=>[f.id,f.heading,f.center]),[[7,180,6],[8,180,6]]);
  const last=act(act(restored.run,{type:'move',delta:-1}),{type:'sample'});
  assert.deepEqual(modelOf(last).ranges,[{start:2,end:6}]);
  assert.deepEqual(modelOf(undo(last)).ranges,[{start:2,end:5}]);
});
test('session | returns an adopted source and independently signed receipt',()=>{
  const [run,,shipment]=fullWork();
  const restored=unpack(pack(run,shipment,{target:checkTarget,entry:trueReceipt}));
  assert.equal(restored.verdict.state,'accepted');
  assert.equal(restored.adoption.height,6);
});
test('session | an imported conflicting external observation persists',()=>{
  const run=paired();
  const raw=expose(source,13,180,3,'calibration frame');
  const reading=raw.reading.map(([r,g,b],i)=>[r,i===3?181:g,b]);
  const restored=unpack(pack(act(run,{type:'attach-frame',frame:{...raw,reading}})));
  assert.equal(restored.model.rows[3][0][1].state,'conflict');
});
test('session | rejects a corrupted age or an unsupported adopted row',()=>{
  assert.throws(()=>unpack('{"version":2}'),/not a Slit Weave/);
  assert.throws(()=>unpack(pack(first(),{plateId:source.id,start:1,end:6})),/confirmed colors/);
});
