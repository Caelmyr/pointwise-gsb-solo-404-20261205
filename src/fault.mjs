import {channels,expose,point} from './sensor.mjs';

// A fault table is keyed by PHYSICAL detector index. Rotating the head keeps
// the head orientation, so the same failing probe is always the same detector;
// it simply lands on a different original column when heading = 180.
export function faultTable(detectors) {
  if (!Array.isArray(detectors)) throw new TypeError('The fault table needs a list of detector indexes.');
  const faults = [...new Set(detectors)];
  if (!faults.every(value=>Number.isInteger(value) && value>=0)) {
    throw new RangeError('Fault table entries must be non-negative whole detector indexes.');
  }
  return Object.freeze(faults.sort((a,b)=>a-b));
}

export function isFaulted(table, detector) {
  return table.includes(detector);
}

// Intermittent distortion: the probe usually corrupts its byte, but on some
// capture clocks the distorted code happens to equal the true code. Either
// way the observation came through the failing probe and must be quarantined.
function corruptByte(value, frameId, detector) {
  const salt = frameId * 31 + detector * 17;
  if (salt % 4 === 0) return value; // intermittent "lucky" clock: bytes look fine, probe is still bad
  return (value + 37 + (frameId % 7) + detector) % 256;
}

// Real acquisition through a head carrying the fault table. This produces
// genuine raw readings (the only thing that may ever count as a color):
// failing detectors emit their intermittent distortion, healthy ones are exact.
export function faultyExpose(source, id, heading, center, table, readFrom='carriage') {
  const frame = expose(source,id,heading,center,readFrom);
  const reading = frame.reading.map((column,detector)=>isFaulted(table,detector)
    ? column.map(value=>value===null?null:corruptByte(value,id,detector))
    : [...column]);
  return {...frame,reading:Object.freeze(reading.map(column=>Object.freeze(column)))};
}

// Every physical route that can observe an original pixel's channel. A route is
// one (heading, center, detector) capture pose. At most two routes exist per
// channel because head rotation pairs detector d with detector width-1-d.
export function routesTo(source, x, y, channel) {
  const routes = [];
  for (const heading of [0,180]) {
    const detector = heading===0 ? x : source.width-1-x;
    // Recover the carriage center from the sensor's authoritative row mapping:
    // point().y = center + (heading===0 ? 1 : -1) * offset[channel].
    const offset = {R:-1,G:0,B:1}[channel];
    const center = y - (heading===0 ? 1 : -1) * offset;
    if (center<0 || center>=source.height) continue;
    const landing = point(source.width,heading,center,detector,channel);
    if (landing.x===x && landing.y===y) routes.push({heading,center,detector,channel});
  }
  return routes;
}

// Re-runs of any route in this set cannot create independent evidence, because
// every re-read passes through one and the same failing physical probe.
export function taintedRoutes(source, table) {
  const blocked = new Set();
  for (const detector of table) {
    for (const heading of [0,180]) {
      const x = heading===0 ? detector : source.width-1-detector;
      for (let center=0;center<source.height;center++) {
        for (const channel of channels) {
          const landing = point(source.width,heading,center,detector,channel);
          if (landing.y<0 || landing.y>=source.height || landing.x!==x) continue;
          blocked.add(`${heading}|${center}|${detector}|${channel}`);
        }
      }
    }
  }
  return blocked;
}

// Gap classification for every unconfirmed channel of the model. A gap whose
// only geometric route goes through the fault table can never be re-acquired.
export function gapManifest(source, model, table) {
  const blocked = taintedRoutes(source,table);
  const gaps = [];
  for (let y=0;y<source.height;y++) {
    for (let x=0;x<source.width;x++) {
      for (const [index,channel] of channels.entries()) {
        const cell = model.rows[y][x][index];
        if (cell.state==='confirmed') continue;
        const routes = routesTo(source,x,y,channel);
        const usable = routes.filter(route=>!blocked.has(
          `${route.heading}|${route.center}|${route.detector}|${route.channel}`));
        const tainted = routes.filter(route=>blocked.has(
          `${route.heading}|${route.center}|${route.detector}|${route.channel}`));
        let reason;
        if (!routes.length) reason='off-plate: no sensor pose reaches this channel';
        else if (!usable.length) reason='unrepairable: every route reads through the faulted probe';
        else reason='unobserved: a clean route exists, more samples needed';
        gaps.push({x,y,channel,state:cell.state,reason,routes,
          taintedDetectors:[...new Set(tainted.map(route=>route.detector))],
          reAcquirable:usable.length>0});
      }
    }
  }
  return gaps;
}

export function gapCsv(gaps) {
  const header=['x','y','channel','state','reAcquirable','reason','taintedDetectors'];
  const lines=gaps.map(gap=>[gap.x,gap.y,gap.channel,gap.state,gap.reAcquirable,gap.reason,
    gap.taintedDetectors.join('|')]);
  return [header,...lines].map(row=>row.join(',')).join('\n')+(lines.length?'\n':'');
}
