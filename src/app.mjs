import {plateOptions,teachingPlate,fromHex,hexGrid} from './plate.mjs';
import {channels,point} from './sensor.mjs';
import {start,act,sweep,undo} from './run.mjs';
import {reconstruct} from './reconstruct.mjs';
import {adopt,pixelBytes,originCsv,receive} from './delivery.mjs';
import {pack,unpack,storageKey} from './session.mjs';
import {faultTable,gapCsv} from './fault.mjs';
import {quarantineReconstruct} from './quarantine.mjs';
import {rehearse,planAcquisition} from './plan.mjs';
import {executeCampaign} from './campaign.mjs';

const get = id => document.getElementById(id);
const element = (tag,content='',style='') => {
  const node = document.createElement(tag);
  if (style) node.className=style;
  if (content!=='') node.textContent=content;
  return node;
};
const number = id => get(id).value===''?null:Number(get(id).value);
const colorBars = {R:'#d37566',G:'#87bc75',B:'#86a7d2'};

let run=start(teachingPlate());
let faults=[];
let model=rebuild(run.source,run.frames,[]);
let adoption=null;
let receipt=null;
let verdict=null;
let selection={x:0,y:run.center};
let frameId=null;

function rebuild(source,frames,table=[]) {
  return table.length ? quarantineReconstruct(source,frames,table) : reconstruct(source,frames);
}
function readFaults() {
  const text=get('fault-probes').value.trim();
  if (!text) return [];
  return faultTable(text.split(',').map(word=>Number(word.trim())).filter(word=>word!==''));
}

function report(message='',error=false) {
  const status=get('status');
  status.textContent=message;
  status.dataset.error=String(error);
}

function guard(action) {
  try { action(); }
  catch (error) { report(error.message,true); }
}

function selectPoint(x,y) {
  selection={x,y};
  for (const cell of document.querySelectorAll('.pixel')) {
    cell.dataset.selected=String(Number(cell.dataset.x)===x && Number(cell.dataset.y)===y);
  }
  showPoint();
}

function showMatrix(id, colorAt) {
  const grid=get(id);
  grid.style.setProperty('--cols',run.source.width);
  const rows=run.source.rows.map((row,y)=>{
    const line=element('div','','matrix-line');
    line.dataset.center=String(y===run.center);
    line.append(element('span',y,'line-index'));
    for (const [x,origin] of row.entries()) {
      const {rgb,state}=colorAt(x,y,origin);
      const cell=element('button','','pixel');
      cell.type='button';
      cell.dataset.x=String(x);
      cell.dataset.y=String(y);
      cell.dataset.state=state;
      cell.dataset.selected=String(selection.x===x && selection.y===y);
      cell.style.setProperty('--pixel',`rgb(${rgb.join(' ')})`);
      cell.setAttribute('aria-label',`${id==='original'?'Original':'Observed'} point ${x}, ${y}: ${state}`);
      cell.addEventListener('click',()=>selectPoint(x,y));
      line.append(cell);
    }
    return line;
  });
  grid.replaceChildren(...rows);
}

function showFrame() {
  const display = get('raw-frame');
  const frame = run.frames.find(row=>row.id===frameId);
  display.replaceChildren();
  if (!frame) { display.append(element('p','Capture a frame to inspect its sensors.')); return; }
  for (const [index,channel] of channels.entries()) {
    const row = element('div','','raw-row');
    row.append(element('span',channel));
    for (const [detector,values] of frame.reading.entries()) {
      const {x,y}=point(run.source.width,frame.heading,frame.center,detector,channel);
      const value=values[index];
      const btn=element('button',value??'—');
      btn.type='button';
      btn.setAttribute('aria-label',`${channel}, detector ${detector}, ${value??'missing'}, original ${x}, ${y}`);
      btn.disabled=value===null;
      btn.addEventListener('click',()=>selectPoint(x,y));
      row.append(btn);
    }
    display.append(row);
  }
}

function showPoint() {
  const {x,y}=selection;
  get('point-title').textContent=`Original point (${x}, ${y})`;
  const evidence=get('point-observations');
  evidence.replaceChildren();
  for (const [index,observation] of model.rows[y][x].entries()) {
    const line=element('div','','source-list');
    const origins=observation.sources.map(s=>`#${s.frame} ${s.center}·${s.heading}°·D${s.detector} = ${s.value}`).join(' / ');
    line.append(element('strong',channels[index]),element('span',observation.value??observation.state),element('span',origins,'source'));
    evidence.append(line);
    for (const q of observation.quarantined??[]) {
      const quarantined=element('div','','source-list quarantined-line');
      quarantined.append(element('strong',q.channel),element('span','quarantined'),
        element('span',`#${q.frame} ${q.center}·${q.heading}°·D${q.detector} = ${q.value} (faulted probe, not evidence)`,'source'));
      evidence.append(quarantined);
    }
  }
}

function showReceipt() {
  const output=get('verdict');
  output.textContent=verdict?`${verdict.state[0].toUpperCase()+verdict.state.slice(1)} · ${verdict.reason}${verdict.actual?` (${verdict.actual.x}, ${verdict.actual.y})`:''}`:'';
  output.dataset.result=verdict?.state??'';
}

function populateReceipt() {
  const stored=receipt?.entry;
  for (const [id,field] of Object.entries({plate:'plateId',head:'heading',center:'center',detector:'detector',color:'channel',value:'value'})) {
    get(`receipt-${id}`).value=stored?.[field]??'';
  }
}

function show({suggest=false}={}) {
  const {source,center,heading,limits,frames}=run;
  if (selection.x>=source.width || selection.y>=source.height) selection={x:0,y:center};
  get('plate-meta').textContent=`${source.id} · ${source.width} × ${source.height} original pixels`+
    (faults.length?` · faulted probes D${faults.join(', D')}`:'');
  const sample=get('sample');
  sample.replaceChildren(...[...plateOptions,...(plateOptions.some(row=>row.id===source.id)?[]:[source])].map(({name,id})=>new Option(name,id)));
  sample.value=source.id;
  get('limit-label').textContent=`Travel rows ${limits.low} to ${limits.high}`;
  get('center').textContent=`y ${center}`;
  get('heading').textContent=`${heading}°`;
  get('frame-count').textContent=frames.length;
  const bars = channels.map(channel=>({channel,y:point(source.width,heading,center,0,channel).y})).sort((a,b)=>a.y-b.y);
  get('sensor-bars').replaceChildren(...bars.map(({channel,y})=>{
    const line=element('div','','sensor');
    line.style.setProperty('--sensor',colorBars[channel]);
    line.append(element('span',channel),element('div'),element('span',`y ${y}`));
    return line;
  }));
  get('head-probes').textContent=heading===0?`Across plate  D0 → D${source.width-1}`:`Across plate  D${source.width-1} → D0`;
  get('undo').disabled=run.actions.length===0;
  for (const button of document.querySelectorAll('[data-move]')) {
    const goal=center+Number(button.dataset.move);
    button.disabled=goal<limits.low || goal>limits.high;
  }
  showMatrix('original',(x,y,rgb)=>({rgb,state:'original'}));
  showMatrix('observed',(x,y)=>{
    const values=model.rows[y][x];
    return {rgb:values.map(item=>item.value??0),state:values.some(c=>c.state==='conflict')?'conflict':values.every(c=>c.state==='confirmed')?'complete':'missing'};
  });
  get('coverage-summary').textContent=model.ranges.length?`Complete original rows ${model.ranges.map(({start,end})=>start===end?start:`${start}–${end}`).join(', ')}`:'No complete original rows yet';
  if (!frames.some(frame=>frame.id===frameId)) frameId=frames.at(-1)?.id??null;
  get('frame-select').replaceChildren(...(frames.length?frames.map(frame=>new Option(`#${frame.id} · y ${frame.center} · ${frame.heading}°`,frame.id)):[new Option('No frames','')]));
  get('frame-select').value=frameId??'';
  get('frame-select').disabled=frames.length===0;
  showFrame();
  showPoint();
  const offered=adoption??[...model.ranges].sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0];
  for (const [id,key] of [['range-start','start'],['range-end','end']]) {
    const input=get(id);
    input.max=source.height-1;
    if (suggest) input.value=offered?.[key]??'';
  }
  get('adopt').disabled=!model.ranges.length;
  get('adopted').textContent=adoption?`Adopted rows ${adoption.start}–${adoption.end} · ${adoption.width} × ${adoption.height}`:'No rows adopted';
  get('receipt-target').textContent=adoption?`Check the blue channel at original point (0, ${adoption.start}).`:'Adopt rows to assign a receipt point.';
  for (const id of ['png','csv','verify']) get(id).disabled=!adoption;
  get('gap-csv').disabled=!(model.gaps?.length>0);
  showReceipt();
}

function transition(next,message) {
  if (next.frames!==run.frames) {
    const added=next.frames.length>run.frames.length;
    adoption=null;
    receipt=null;
    verdict=null;
    populateReceipt();
    model=rebuild(next.source,next.frames,faults);
    if (added) frameId=next.frames.at(-1).id;
  }
  run=next;
  show({suggest:true});
  report(message);
}

function reset(source) {
  selection={x:0,y:start(source).center};
  frameId=null;
  faults=[];
  get('fault-probes').value='';
  get('plan-summary').textContent='';
  transition(start(source),`Ready to sample ${source.name}.`);
  get('custom-grid').value=hexGrid(source);
}

function restore(text) {
  const restored=unpack(text);
  ({run,model,adoption,receipt,verdict}=restored);
  faults=restored.faults??[];
  get('fault-probes').value=faults.join(', ');
  get('plan-summary').textContent='';
  populateReceipt();
  selection={x:0,y:run.center};
  frameId=run.frames.at(-1)?.id??null;
  get('custom-grid').value=hexGrid(run.source);
  show({suggest:true});
  report(`Reopened ${run.source.name}.`);
}

function upload(id,action) {
  get(id).addEventListener('change',async event=>{
    const chooser=event.target;
    try {
      const file=chooser.files[0];
      if (file) action(await file.text());
    } catch (error) { report(error.message,true); }
    finally { chooser.value=''; }
  });
}

function download(file,name) {
  const url=URL.createObjectURL(file);
  const link=element('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function click(id,action) { get(id).addEventListener('click',()=>guard(action)); }
get('sample').addEventListener('change',event=>guard(()=>reset(teachingPlate(event.target.value))));
get('frame-select').addEventListener('change',event=>{frameId=Number(event.target.value); showFrame();});
click('apply-custom',()=>reset(fromHex(get('custom-grid').value)));
click('forward',()=>transition(sweep(run,1),'Forward scan finished.'));
click('backward',()=>transition(sweep(run,-1),'Return scan finished.'));
click('turn',()=>transition(act(run,{type:'turn'}),'The head is seated at the opposite detent.'));
click('capture',()=>transition(act(run,{type:'sample'}),'Captured the three sensor rows.'));
click('undo',()=>transition(undo(run),'Removed the last action.'));
click('clear',()=>reset(run.source));
for (const btn of document.querySelectorAll('[data-move]')) {
  btn.addEventListener('click',()=>guard(()=>transition(act(run,{type:'move',delta:Number(btn.dataset.move)}),'Moved without sampling.')));
}
click('adopt',()=>{
  adoption=adopt(model,{start:number('range-start'),end:number('range-end')});
  receipt=null;
  verdict=null;
  populateReceipt();
  show();
  report('Adopted the confirmed rows.');
});
click('png',()=>{
  const bytes=pixelBytes(model,adoption);
  const canvas=element('canvas');
  canvas.width=adoption.width;
  canvas.height=adoption.height;
  const filename=`${adoption.plateId}-rows-${adoption.start}-${adoption.end}.png`;
  canvas.getContext('2d').putImageData(new ImageData(bytes,adoption.width,adoption.height),0,0);
  canvas.toBlob(blob=>blob?download(blob,filename):report('Could not encode PNG.',true));
});
click('csv',()=>download(new Blob([originCsv(model,adoption)],{type:'text/csv;charset=utf-8'}),`${adoption.plateId}-color-sources.csv`));
click('save',()=>{localStorage.setItem(storageKey,pack({...run,faults},adoption,receipt)); report('Saved this scan in the browser.');});
click('reopen',()=>{
  const text=localStorage.getItem(storageKey);
  if (!text) throw new Error('No scan has been saved in this browser.');
  restore(text);
});
click('export',()=>download(new Blob([pack({...run,faults},adoption,receipt)],{type:'application/json'}),'slit-weave.json'));
click('gap-csv',()=>download(new Blob([gapCsv(model.gaps)],{type:'text/csv;charset=utf-8'}),`${run.source.id}-gap-manifest.csv`));
click('rehearse',()=>guard(()=>{
  const table=readFaults();
  const marker=readMarker();
  const plan=planAcquisition(run.source,table,marker);
  const r=plan.rehearsal;
  get('plan-summary').textContent=
    `Rehearsal only — no colors captured. ${plan.shots} planned frames (rated ${plan.ratedShots}). `+
    `Confirmed ranges: ${r.ranges.map(x=>`${x.start}–${x.end}`).join(', ')||'none'}. `+
    `Permanent fault gaps: ${plan.permanentGaps.length}. Marker: ${plan.status}.`;
  report('Geometry rehearsal finished; run the campaign to acquire real colors.');
}));
click('run-campaign',()=>guard(()=>{
  const table=readFaults();
  const marker=readMarker();
  const result=executeCampaign(run.source,table,marker);
  faults=[...table];
  run=result.run;
  model=result.model;
  adoption=null;
  receipt=null;
  verdict=null;
  populateReceipt();
  frameId=run.frames.at(-1)?.id??null;
  get('plan-summary').textContent=
    `Acquired ${run.frames.length} real frames through faulted probes D${table.join(', D')||'∅'}. `+
    `Mismatches vs rehearsal: ${result.mismatches.length}. Marker signable: ${result.markerSignable??'n/a'}. `+
    `Adoptable: ${model.ranges.map(x=>`${x.start}–${x.end}`).join(', ')||'none'}; gaps shown in the manifest.`;
  show({suggest:true});
  report('Planned campaign executed with genuine exposures.');
}));
function readMarker() {
  const x=get('marker-x').value===''?null:Number(get('marker-x').value);
  const y=get('marker-y').value===''?null:Number(get('marker-y').value);
  if (x===null || y===null) return null;
  if (!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=run.source.width||y<0||y>=run.source.height) {
    throw new RangeError('Choose a marker point on the original plate.');
  }
  return {x,y};
}
upload('import',restore);
upload('attach-frame',text=>transition(act(run,{type:'attach-frame',frame:JSON.parse(text)}),'Attached a raw observation.'));
get('receipt-form').addEventListener('submit',event=>{
  event.preventDefault();
  guard(()=>{
    const target={x:0,y:adoption.start,channel:'B'};
    const entry={plateId:get('receipt-plate').value.trim(),heading:number('receipt-head'),center:number('receipt-center'),
      detector:number('receipt-detector'),channel:get('receipt-color').value,value:number('receipt-value')};
    verdict=receive(model,adoption,target,entry);
    receipt={target,entry};
    showReceipt();
  });
});
reset(run.source);
