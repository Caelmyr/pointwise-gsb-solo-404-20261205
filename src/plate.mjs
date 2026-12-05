const makeGrid = (width, height, fixture) => Array.from({length:height}, (_, y) =>
  Array.from({length:width}, (_, x) => fixture(x,y)));

const fixtures = {
  'step-plate': {name:'Step plate', rows:makeGrid(4,8,(x,y)=>[10+7*x+20*y,40+11*x+9*y,180-13*x-8*y])},
  'calibration-comb': {name:'Calibration comb', rows:makeGrid(7,10,(x,y)=>[
    (x+y)%3===0?228:40+x*12, y%2===0?185:64+x*10, x%2===0?35+y*14:178-y*6,
  ])},
};

export const plateOptions = Object.freeze(Object.keys(fixtures).map(id=>Object.freeze({id,name:fixtures[id].name})));

export function plate(rows, id='custom-plate', name='Custom plate') {
  const width = rows?.[0]?.length;
  const height = rows?.length;
  if (!Array.isArray(rows) || ![width,height].every(value=>Number.isInteger(value) && value>=2 && value<=64)) {
    throw new RangeError('Use a plate from 2 to 64 pixels in both directions.');
  }
  if (typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,70}$/.test(id) || typeof name!=='string' || !name.trim() || name.length>100) {
    throw new TypeError('Provide a valid plate ID and name.');
  }
  for (const row of rows) {
    if (!Array.isArray(row) || row.length!==width || row.some(pixel=>!Array.isArray(pixel) || pixel.length!==3 ||
      pixel.some(value=>!Number.isInteger(value) || value<0 || value>255))) {
      throw new TypeError('Each source pixel needs three whole-number color codes from 0 to 255.');
    }
  }
  return Object.freeze({id,name,width,height,rows:Object.freeze(rows.map(row=>Object.freeze(row.map(value=>Object.freeze([...value])))))});
}

export function teachingPlate(id='step-plate') {
  const match = fixtures[id];
  if (!Object.hasOwn(fixtures,id)) throw new RangeError('Select a known plate.');
  return plate(match.rows,id,match.name);
}

export function fromHex(text) {
  const rows = text.trim().split(/\r?\n/).map(row=>row.trim().split(/[\s,]+/).map(word=>{
    const rgb=word.replace(/^#/,'');
    if (!/^[0-9a-f]{6}$/i.test(rgb)) throw new TypeError('Enter six hex digits per pixel.');
    return [0,2,4].map(start=>Number.parseInt(rgb.slice(start,start+2),16));
  }));
  return plate(rows);
}

export function hexGrid(source) {
  return source.rows.map(row=>row.map(pixel=>pixel.map(code=>code.toString(16).padStart(2,'0')).join('')).join(' ')).join('\n');
}
