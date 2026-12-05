import {channels,point} from './sensor.mjs';
import {faultTable,gapManifest,isFaulted} from './fault.mjs';

function merge(sources) {
  const values = [...new Set(sources.map(read=>read.value))];
  if (values.length===1) return {state:'confirmed',value:values[0],sources};
  return {state:values.length?'conflict':'empty',value:null,sources};
}

// Reconstruction under a physical fault table. Any reading whose detector is in
// the fault table is quarantined BEFORE merging: two readings of the same bad
// probe never become "two independent evidences", and a bad reading can neither
// confirm nor conflict with the good probe's reading.
export function quarantineReconstruct(source, frames, table=[]) {
  const faults = faultTable(table);
  const pixels = Array.from({length:source.height},()=>
    Array.from({length:source.width},()=>channels.map(()=>({clean:[],quarantined:[]}))));
  for (const frame of frames) {
    if (frame.plateId!==source.id) throw new TypeError('Cannot merge raw frames from different plates.');
    for (const [detector,colors] of frame.reading.entries()) {
      const tainted = isFaulted(faults,detector);
      for (const [index,value] of colors.entries()) {
        if (value===null) continue;
        const channel = channels[index];
        const {x,y} = point(source.width,frame.heading,frame.center,detector,channel);
        const observation = {frame:frame.id,heading:frame.heading,center:frame.center,detector,
          channel,value,readFrom:frame.readFrom,quarantined:tainted};
        pixels[y][x][index][tainted?'quarantined':'clean'].push(observation);
      }
    }
  }
  const rows = pixels.map(row=>row.map(pixel=>pixel.map(({clean,quarantined})=>{
    const cell = merge(clean);
    cell.quarantined = quarantined;
    return cell;
  })));
  const coverage = rows.map((row,y)=>{
    const samples = row.flat();
    const confirmed = samples.filter(item=>item.state==='confirmed').length;
    return {y,confirmed,conflicts:samples.filter(item=>item.state==='conflict').length,
      total:source.width*channels.length,complete:confirmed===source.width*channels.length,
      quarantined:samples.reduce((count,item)=>count+item.quarantined.length,0)};
  });
  const ranges = (()=>{
    const out=[];
    for (const {y,complete} of coverage) {
      if (!complete) continue;
      const last=out.at(-1);
      if (last?.end===y-1) last.end=y;
      else out.push({start:y,end:y});
    }
    return out;
  })();
  const model = {plateId:source.id,width:source.width,height:source.height,rows,coverage,ranges,faults};
  return {...model,gaps:gapManifest(source,model,faults)};
}
