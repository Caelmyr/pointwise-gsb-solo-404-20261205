export const channels = Object.freeze(['R','G','B']);
const offsets = Object.freeze({R:-1,G:0,B:1});

export function point(width, heading, center, detector, channel) {
  if ((heading!==0 && heading!==180) || !Number.isInteger(center) || !Number.isInteger(detector) ||
      detector<0 || detector>=width || !Object.hasOwn(offsets,channel)) {
    throw new RangeError('Choose a real sensor index, color and head position.');
  }
  return {
    x:heading===0?detector:width-1-detector,
    y:center+(heading===0?1:-1)*offsets[channel],
  };
}

export function expose(source, id, heading, center, readFrom='carriage') {
  const reading = Array.from({length:source.width},(_,detector)=>channels.map((channel,i)=>{
    const {x,y} = point(source.width,heading,center,detector,channel);
    return source.rows[y]?.[x]?.[i] ?? null;
  }));
  return freezeFrame(source,id,{heading,center,reading,readFrom});
}

export function freezeFrame(source, id, raw) {
  const {heading,center,reading,readFrom} = raw;
  point(source.width,heading,center,0,'G');
  if (center<0 || center>=source.height || !Array.isArray(reading) || reading.length!==source.width ||
      typeof readFrom!=='string' || !readFrom.trim() || readFrom.length>50) {
    throw new RangeError('Frame needs an on-plate center, origin and all detector columns.');
  }
  for (let i=0;i<reading.length;i++) {
    if (!Array.isArray(reading[i]) || reading[i].length!==channels.length) throw new TypeError('Each raw detector needs R, G and B.');
    for (const [index, channel] of channels.entries()) {
      const value = reading[i][index];
      const {y} = point(source.width,heading,center,i,channel);
      if (value!==null && (!Number.isInteger(value) || value<0 || value>255 || y<0 || y>=source.height)) {
        throw new RangeError('Values must be whole bytes on the plate, or an empty observation.');
      }
    }
  }
  return Object.freeze({id,plateId:source.id,heading,center,readFrom,
    reading:Object.freeze(reading.map(column=>Object.freeze([...column])))});
}
