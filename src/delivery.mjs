import {channels,point} from './sensor.mjs';

// How many DISTINCT PHYSICAL PROBES back a channel reading. Re-reads from the
// same detector (including same bad probe after a turn) count once.
export function independentProbes(model, x, y, channel) {
  const cell = model.rows[y][x][channels.indexOf(channel)];
  const probes = new Set((cell.sources??[]).filter(source=>!source.quarantined).map(source=>source.detector));
  return {count:probes.size,detectors:[...probes].sort((a,b)=>a-b)};
}

// Gaps that remain inside an adopted range. QC requires these to be shown as
// holes rather than filled with guessed colors; a complete adopted range has none.
export function regionGaps(model, range) {
  adopt(model,range);
  const gaps=[];
  for (let y=range.start;y<=range.end;y++) {
    for (let x=0;x<model.width;x++) {
      for (const [index,channel] of channels.entries()) {
        const cell=model.rows[y][x][index];
        if (cell.state!=='confirmed') gaps.push({x,y,channel,state:cell.state});
      }
    }
  }
  return gaps;
}

export function adopt(model, range) {
  if (!Number.isInteger(range?.start) || !Number.isInteger(range?.end) || range.end<range.start ||
    !model.ranges.some(row=>row.start<=range.start && row.end>=range.end)) {
    throw new RangeError('Choose a range in which each source pixel has all three confirmed colors.');
  }
  const {start,end} = range;
  return {plateId:model.plateId,start,end,width:model.width,height:end-start+1};
}

function selectedRows(model, shipment) {
  if (shipment?.plateId!==model.plateId) throw new TypeError('The plate selection no longer belongs to this scan.');
  adopt(model,shipment);
  return model.rows.slice(shipment.start,shipment.end+1);
}

export function pixelBytes(model, shipment) {
  const rgba = [];
  for (const row of selectedRows(model,shipment)) {
    for (const pixel of row) rgba.push(...pixel.map(color=>color.value),255);
  }
  return Uint8ClampedArray.from(rgba);
}

function csvValue(value) {
  const text = String(value);
  return /[\n\r,\"]/.test(text) ? `"${text.replaceAll('"','""')}"` : text;
}

export function originCsv(model, shipment) {
  const header = ['plate','x','y','channel','value','frame','center','head','detector','origin'];
  const lines = selectedRows(model,shipment).flatMap((row,y)=>row.flatMap((pixel,x)=>pixel.flatMap(color=>
    color.sources.map(({channel,value,frame,center,heading,detector,readFrom})=>[
      shipment.plateId,x,y+shipment.start,channel,value,frame,center,heading,detector,readFrom,
    ]))));
  return [header,...lines].map(row=>row.map(csvValue).join(',')).join('\n')+'\n';
}

export function receive(model, shipment, target, entry) {
  if (!entry || !entry.plateId) return {state:'waiting',reason:'Enter a raw receipt from the adopted plate.'};
  if (shipment?.plateId!==entry.plateId) return {state:'rejected',reason:'Receipt belongs to a different plate.'};
  if ([entry.heading,entry.center,entry.detector,entry.channel,entry.value].some(value=>value===null || value===undefined || value==='')) {
    return {state:'waiting',reason:'A detector position, orientation or color reading is missing.'};
  }
  selectedRows(model,shipment);
  if (!Number.isInteger(target?.x) || target.x<0 || target.x>=model.width || !Number.isInteger(target?.y) ||
    target.y<shipment.start || target.y>shipment.end || !channels.includes(target.channel)) {
    throw new RangeError('Choose an original point and color on the adopted rows.');
  }
  let actual;
  try { actual = point(model.width,entry.heading,entry.center,entry.detector,entry.channel); }
  catch { return {state:'rejected',reason:'Receipt has an invalid detector location.'}; }
  if (actual.x!==target.x || actual.y!==target.y || entry.channel!==target.channel) {
    return {state:'rejected',reason:'Detector falls on a different original point or color.',actual};
  }
  const expected = model.rows[target.y][target.x][channels.indexOf(target.channel)].value;
  if (entry.value!==expected) return {state:'rejected',reason:'Actual color does not match the adopted source evidence.',actual,expected};
  return {state:'accepted',reason:'Actual position and color match the adopted plate.',actual,expected};
}
