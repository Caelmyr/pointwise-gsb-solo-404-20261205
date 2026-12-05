import {channels,point} from './sensor.mjs';

function merge(sources) {
  const values = [...new Set(sources.map(read=>read.value))];
  if (values.length===1) return {state:'confirmed',value:values[0],sources};
  return {state:values.length?'conflict':'empty',value:null,sources};
}

export function reconstruct(source, frames) {
  const pixels = Array.from({length:source.height},()=>Array.from({length:source.width},()=>[[],[],[]]));
  for (const frame of frames) {
    if (frame.plateId!==source.id) throw new TypeError('Cannot merge raw frames from different plates.');
    for (const [detector,colors] of frame.reading.entries()) {
      for (const [index,value] of colors.entries()) {
        if (value===null) continue;
        const {x,y} = point(source.width,frame.heading,frame.center,detector,channels[index]);
        pixels[y][x][index].push({frame:frame.id,heading:frame.heading,center:frame.center,detector,
          channel:channels[index],value,readFrom:frame.readFrom});
      }
    }
  }
  const rows = pixels.map(row=>row.map(pixel=>pixel.map(merge)));
  const coverage = rows.map((row,y)=>{
    const samples = row.flat();
    const confirmed = samples.filter(item=>item.state==='confirmed').length;
    return {y,confirmed,conflicts:samples.filter(item=>item.state==='conflict').length,
      total:source.width*channels.length,complete:confirmed===source.width*channels.length};
  });
  return {plateId:source.id,width:source.width,height:source.height,rows,coverage,ranges:wholeRanges(coverage)};
}

export function wholeRanges(coverage) {
  const ranges = [];
  for (const {y,complete} of coverage) {
    if (!complete) continue;
    const last = ranges.at(-1);
    if (last?.end===y-1) last.end=y;
    else ranges.push({start:y,end:y});
  }
  return ranges;
}
