// Edge-pattern artifacts for the Step-plate center-2 grouped reads.
// Stage 1: one blue selvedge stripe on the verified x=0 blue edge (receipt anchor).
// Stage 2: replace it with a mirror-symmetric blue selvedge on BOTH circled
// edge probes D3->x=0 and D0->x=3, so the mark survives either edge attribution.
import {canvas, fillRect, outlineRect} from './png.mjs';

export const EDGE_STYLE = {
  scale: 26,
  outerInset: 12,
  bandWidth: 16,
  gap: 4,
  topInset: 24,
  baseEven: [30, 58, 138],   // #1e3a8a deep blue
  baseOdd: [29, 78, 216],    // #1d4ed8 cobalt
  stripe: [147, 197, 253],   // #93c5fd light blue
  gemEven: [191, 219, 254],  // #bfdbfe
  gemOdd: [96, 165, 250],    // #60a5fa
  outline: [125, 211, 252],  // #7dd3fc sky
  separator: [11, 20, 14],   // near-black green
  background: [16, 25, 19],  // app bg
};

function geometry(width, height) {
  const S = EDGE_STYLE.scale;
  const gridW = width * S;
  const gridH = height * S;
  const gx = EDGE_STYLE.outerInset + EDGE_STYLE.bandWidth + EDGE_STYLE.gap;
  const gy = EDGE_STYLE.topInset;
  const Wc = gx + gridW + EDGE_STYLE.gap + EDGE_STYLE.bandWidth + EDGE_STYLE.outerInset;
  const Hc = gy + gridH + EDGE_STYLE.topInset;
  const leftBand = {x: EDGE_STYLE.outerInset, y: gy, w: EDGE_STYLE.bandWidth, h: gridH};
  const rightBand = {x: Wc - EDGE_STYLE.outerInset - EDGE_STYLE.bandWidth, y: gy, w: EDGE_STYLE.bandWidth, h: gridH};
  return {S, gridW, gridH, gx, gy, Wc, Hc, leftBand, rightBand};
}

function drawGrid(c, bytes, width, height, g) {
  const {S, gx, gy} = g;
  for (let r = 0; r < height; r++) {
    for (let col = 0; col < width; col++) {
      const i = (r * width + col) * 4;
      fillRect(c, gx + col * S, gy + r * S, S, S, [bytes[i], bytes[i + 1], bytes[i + 2]]);
      // crisp cell separator
      fillRect(c, gx + col * S, gy + r * S + S - 1, S, 1, EDGE_STYLE.separator);
      fillRect(c, gx + col * S + S - 1, gy + r * S, 1, S, EDGE_STYLE.separator);
    }
  }
}

function drawSelvedge(c, band, height, g) {
  const S = g.S;
  for (let r = 0; r < height; r++) {
    const y = band.y + r * S;
    fillRect(c, band.x, y, band.w, S - 2, r % 2 === 0 ? EDGE_STYLE.baseEven : EDGE_STYLE.baseOdd);
    fillRect(c, band.x, y + S - 2, band.w, 2, EDGE_STYLE.separator);
    // internally symmetric woven motif
    const cx = band.x + Math.floor(band.w / 2);
    fillRect(c, cx - 2, y, 4, S - 2, EDGE_STYLE.stripe);
    const gem = r % 2 === 0 ? EDGE_STYLE.gemEven : EDGE_STYLE.gemOdd;
    fillRect(c, cx - 5, y + Math.floor(S / 2) - 5, 10, 10, gem);
  }
}

function anchorCell(g, col, row) {
  return {x: g.gx + col * g.S, y: g.gy + row * g.S, w: g.S, h: g.S};
}

export function buildEdgeImages(bytes, shipment) {
  const width = shipment.width;
  const height = shipment.height;
  const g = geometry(width, height);

  const blue = canvas(g.Wc, g.Hc, EDGE_STYLE.background);
  drawGrid(blue, bytes, width, height, g);
  drawSelvedge(blue, g.leftBand, height, g);
  const leftAnchor = anchorCell(g, 0, 0); // composite row 0 = original y = shipment.start (1)
  outlineRect(blue, leftAnchor.x - 1, leftAnchor.y - 1, leftAnchor.w + 2, leftAnchor.h + 2, 3, EDGE_STYLE.outline);

  const symmetric = canvas(g.Wc, g.Hc, EDGE_STYLE.background);
  drawGrid(symmetric, bytes, width, height, g);
  drawSelvedge(symmetric, g.leftBand, height, g);
  drawSelvedge(symmetric, g.rightBand, height, g);
  const rightAnchor = anchorCell(g, width - 1, 0);
  outlineRect(symmetric, leftAnchor.x - 1, leftAnchor.y - 1, leftAnchor.w + 2, leftAnchor.h + 2, 3, EDGE_STYLE.outline);
  outlineRect(symmetric, rightAnchor.x - 1, rightAnchor.y - 1, rightAnchor.w + 2, rightAnchor.h + 2, 3, EDGE_STYLE.outline);

  // side-by-side comparison panel
  const gap = 14;
  const compare = canvas(2 * g.Wc + gap, g.Hc, EDGE_STYLE.background);
  blit(compare, blue, 0, 0);
  blit(compare, symmetric, g.Wc + gap, 0);
  fillRect(compare, g.Wc + Math.floor(gap / 2) - 1, 0, 2, g.Hc, [54, 70, 63]);

  const manifest = {
    plateId: shipment.plateId,
    adoption: {start: shipment.start, end: shipment.end, width, height},
    scale: g.S,
    canvas: {width: g.Wc, height: g.Hc},
    stage1BlueEdge: {
      file: 'step-plate-edge-blue.png',
      bands: [g.leftBand],
      markedPoints: [{composite:{col:0,row:0}, original:{x:0,y:shipment.start}, channel:'B', detector:3, head:180, center:2, value:172, role:'blue receipt anchor (D3 -> x=0)'}],
    },
    stage2SymmetricEdge: {
      file: 'step-plate-edge-symmetric.png',
      bands: [g.leftBand, g.rightBand],
      markedPoints: [
        {composite:{col:0,row:0}, original:{x:0,y:shipment.start}, channel:'B', detector:3, head:180, center:2, value:172, role:'left symmetric edge (D3 -> x=0)'},
        {composite:{col:width-1,row:0}, original:{x:width-1,y:shipment.start}, channel:'B', detector:0, head:180, center:2, value:133, role:'right symmetric edge (D0 -> x=3)'},
      ],
    },
    comparison: {file: 'step-plate-edge-compare.png'},
  };
  return {blue, symmetric, compare, manifest, geometry: g};
}

export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 4;
      const di = ((y + dy) * dst.width + (x + dx)) * 4;
      if (y + dy < 0 || y + dy >= dst.height || x + dx < 0 || x + dx >= dst.width) continue;
      dst.data[di] = src.data[si];
      dst.data[di + 1] = src.data[si + 1];
      dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = src.data[si + 3];
    }
  }
}
