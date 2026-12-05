// Scratch: map the orientation-assignment landscape for the documented
// Step-plate two-pass batch when the heading bit is removed.
import {teachingPlate} from '../../src/plate.mjs';
import {expose} from '../../src/sensor.mjs';
import {point} from '../../src/sensor.mjs';
import {channels} from '../../src/sensor.mjs';

const source = teachingPlate('step-plate');
const W = source.width;

// Canonical documented acquisition: forward centers 1..6 @0, turn, return 6..1 @180.
const trueFrames = [];
for (const c of [1,2,3,4,5,6]) trueFrames.push({strip:`F${String(c).padStart(2,'0')}`, trueHeading:0, center:c, frame:expose(source, trueFrames.length+1, 0, c, `forward center ${c}`)});
for (const c of [6,5,4,3,2,1]) trueFrames.push({strip:`R${String(c).padStart(2,'0')}`, trueHeading:180, center:c, frame:expose(source, trueFrames.length+1, 180, c, `return inverted center ${c}`)});

const strips = trueFrames.map(t => ({strip:t.strip, center:t.center, reading:t.frame.reading}));

function observations(strip, heading) {
  const out=[];
  for (let d=0;d<W;d++) for (let ci=0;ci<3;ci++) {
    const v = strip.reading[d][ci];
    if (v===null) continue;
    const {x,y}=point(W,heading,strip.center,d,channels[ci]);
    out.push({key:`${x},${y},${channels[ci]}`, x,y,ch:channels[ci], value:v, strip:strip.strip, d});
  }
  return out;
}

function scoreAssignment(headings) {
  const groups = new Map();
  strips.forEach((s,i)=>{
    for (const o of observations(s, headings[i])) {
      if (!groups.has(o.key)) groups.set(o.key, []);
      groups.get(o.key).push(o);
    }
  });
  let conflicts=0, conflictKeys=0, confirmedKeys=0, totalKeys=groups.size;
  const conflictDetail=[];
  for (const [key,obs] of groups) {
    const vals=[...new Set(obs.map(o=>o.value))];
    if (vals.length>1) { conflictKeys++; conflicts += obs.filter(o=>o.value!==vals[0]).length; conflictDetail.push({key,vals,obs:obs.map(o=>`${o.strip}D${o.d}=${o.value}`)}); }
    else confirmedKeys++;
  }
  return {conflicts, conflictKeys, confirmedKeys, totalKeys, conflictDetail};
}

const N=strips.length;
const solutions=[];
for (let mask=0; mask<(1<<N); mask++) {
  const h=Array.from({length:N},(_,i)=> (mask>>i)&1 ? 180:0);
  const s=scoreAssignment(h);
  if (s.conflictKeys===0) solutions.push({mask,h,...s});
}
console.log('strips:', strips.map(s=>`${s.strip}@c${s.center}`).join(' '));
console.log('zero-conflict assignments:', solutions.length);
for (const sol of solutions) {
  const assigned = sol.h.map((h,i)=>`${strips[i].strip}:${h}`).join(' ');
  const truthMask = strips.map((s,i)=> trueFrames[i].trueHeading===180?1:0);
  let tm=0; truthMask.forEach((b,i)=>{tm|=b<<i;});
  console.log(`mask=${sol.mask.toString(2).padStart(N,'0')} keys=${sol.totalKeys} confirmed=${sol.confirmedKeys} globalFlip=${sol.mask===((1<<N)-1)^tm} truth=${sol.mask===tm}`);
  console.log('   ', assigned);
}

// Per-frame decisiveness when all other frames take truth: how many conflicts
// does flipping one strip create?
const truthH = trueFrames.map(t=>t.trueHeading);
console.log('\nSingle-strip flip damage (others at truth):');
strips.forEach((s,i)=>{
  const h=[...truthH]; h[i]=180-h[i];
  const sc=scoreAssignment(h);
  console.log(`${s.strip} true=${truthH[i]} flipped->${h[i]}: conflictKeys=${sc.conflictKeys} badObs=${sc.conflicts}`);
});
