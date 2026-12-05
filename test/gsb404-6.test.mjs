// GSB solo 404_6 — regression checks for the heading-less batch resolution,
// the grouped Step-plate center-2 pair, the blue->symmetric edge staging, and
// the quarantine policy that keeps the adopted grid consistent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  materializeScene, resolveBatch, computeDelivery, buildRunFromResolution,
  BLUE_RECEIPT, SYMMETRIC_EDGE,
} from '../gsb404/tools/lib.mjs';
import {encodePng, decodePng, pixelAt} from '../gsb404/tools/png.mjs';

const scene = materializeScene();
const resolution = resolveBatch(scene);

function countOutline(c, x0, y0, x1, y1, color = [125, 211, 252]) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = pixelAt(c, x, y);
    if (p[0] === color[0] && p[1] === color[1] && p[2] === color[2]) n++;
  }
  return n;
}

test('gsb404-6 | 4096 pose assignments collapse to one conflict-free attribution', () => {
  assert.equal(resolution.landscape.assignmentsEnumerated, 4096);
  assert.equal(resolution.landscape.zeroConflictAssignmentCount, 1);
  assert.equal(resolution.landscape.optimalAssignmentCount, 1);
  const truthByStrip = Object.fromEntries(scene.truth.map(t => [t.stripId, t.heading]));
  for (const row of resolution.ledger) {
    assert.equal(row.assignedHeading, truthByStrip[row.stripId], `${row.stripId} heading`);
    assert.equal(row.status, 'resolved');
    assert.equal(row.eligibleForDelivery, true);
  }
  assert.deepEqual(
    resolution.ledger.map(l => [l.stripId, l.assignedHeading]),
    [['F01', 0], ['F02', 0], ['F03', 0], ['F04', 0], ['F05', 0], ['F06', 0],
     ['R06', 180], ['R05', 180], ['R04', 180], ['R03', 180], ['R02', 180], ['R01', 180]],
  );
});

test('gsb404-6 | exact tags pin headings; faded D0/D3 tags resolve to both symmetric edges', () => {
  for (const r of resolution.labelResolutions.filter(r => r.kind === 'exact')) {
    assert.equal(r.satisfied, true, r.tagId);
    assert.equal(r.pinnedHeading, r.assignedHeading, r.tagId);
  }
  const fadedR02 = resolution.labelResolutions.find(r => r.tagId === 'tag-R02-blue-edge-faded');
  assert.equal(fadedR02.policy, 'symmetric-coverage');
  assert.deepEqual(fadedR02.candidates.map(c => [c.detector, c.coord.x, c.coord.y, c.value]).sort(),
    [[0, 3, 1, 133], [3, 0, 1, 172]]);
  const fadedF02 = resolution.labelResolutions.find(r => r.tagId === 'tag-F02-blue-edge-faded');
  assert.deepEqual(fadedF02.candidates.map(c => [c.detector, c.coord.x, c.coord.y, c.value]).sort(),
    [[0, 0, 3, 156], [3, 3, 3, 117]]);
});

test('gsb404-6 | resolved batch adopts rows 1-6 and re-verifies both edge receipts', () => {
  const d = computeDelivery(scene);
  assert.deepEqual(d.ranges, [{start: 1, end: 6}]);
  assert.deepEqual(d.shipment, {plateId: 'step-plate', start: 1, end: 6, width: 4, height: 6});
  assert.equal(d.frameCount, 12);
  assert.equal(d.receiptVerdict.state, 'accepted');
  assert.deepEqual(d.receiptVerdict.actual, {x: 0, y: 1});
  assert.equal(d.receiptVerdict.expected, 172);
  assert.equal(d.symmetricVerdict.state, 'accepted');
  assert.deepEqual(d.symmetricVerdict.actual, {x: 3, y: 1});
  assert.equal(d.symmetricVerdict.expected, 133);
  assert.equal(d.restoredVerdict.state, 'accepted'); // exported session reopens cleanly
  assert.deepEqual([...d.bytes.slice(0, 4)], [30, 49, 172, 255]);
  assert.match(d.csv, /step-plate,0,1,B,172,11,2,180,3,/);
  assert.match(d.csv, /step-plate,3,1,B,133,11,2,180,0,/);
  assert.deepEqual(BLUE_RECEIPT.entry, {plateId: 'step-plate', heading: 180, center: 2, detector: 3, channel: 'B', value: 172});
  assert.deepEqual(SYMMETRIC_EDGE.entry.detector, 0);
});

test('gsb404-6 | edge images stage blue one-sided mark then pixel-symmetric two-sided mark', () => {
  const d = computeDelivery(scene);
  const {blue, symmetric} = d.images;
  // Anchor outline regions (geometry from edge-images: gx=32 gy=24 S=26).
  assert.ok(countOutline(blue, 28, 20, 62, 54) > 200, 'blue stage outlines left anchor');
  assert.equal(countOutline(blue, 106, 20, 140, 54), 0, 'blue stage has no right anchor mark');
  assert.ok(countOutline(symmetric, 28, 20, 62, 54) > 200, 'symmetric stage outlines left anchor');
  assert.ok(countOutline(symmetric, 106, 20, 140, 54) > 200, 'symmetric stage outlines right anchor');
  // Band regions are exact mirror images in the symmetric stage.
  let mismatches = 0;
  for (let y = 24; y < 180; y++) for (let k = 0; k < 16; k++) {
    const l = pixelAt(symmetric, 12 + k, y);
    const r = pixelAt(symmetric, 155 - k, y);
    if (l[0] !== r[0] || l[1] !== r[1] || l[2] !== r[2]) mismatches++;
  }
  assert.equal(mismatches, 0);
  // PNG codec round trip preserves every pixel.
  for (const [canvas, w, h] of [[blue, blue.width, blue.height], [symmetric, symmetric.width, symmetric.height]]) {
    const decoded = decodePng(encodePng(w, h, canvas.data));
    assert.equal(decoded.width, w);
    assert.equal(decoded.height, h);
    assert.deepEqual([...decoded.rgba], [...canvas.data]);
  }
});

test('gsb404-6 | null-only and conflicting strips are quarantined without poisoning the grid', () => {
  // A strip with no observations cannot carry a direction.
  const emptyStrip = {stripId: 'X0', center: 2, readFrom: 'empty', reading: Array.from({length: 4}, () => [null, null, null])};
  const emptyRes = resolveBatch({width: 4, strips: [emptyStrip], labelCard: {tags: []}});
  assert.equal(emptyRes.ledger[0].status, 'unconstrained');
  assert.equal(emptyRes.ledger[0].eligibleForDelivery, false);

  // A real R02 copy with one corrupted G byte at R02 D3 (maps to (0,2,G),
  // a key already confirmed by F02 D0 and R02 D3 = 58) behaves like the bench's
  // conflict fixture: the corrupt strip is the minority outlier, flagged
  // disputed and excluded, while the genuine R02/F02 evidence stays resolved.
  const badReading = JSON.parse(JSON.stringify(scene.strips.find(s => s.stripId === 'R02').reading));
  assert.equal(badReading[3][1], 58);
  badReading[3][1] = 200; // was 58 at (0,2,G)
  const badStrip = {stripId: 'BAD', center: 2, readFrom: 'corrupt-copy', reading: badReading};
  const withBad = {...scene, strips: [...scene.strips, badStrip]};
  const resBad = resolveBatch(withBad);
  const badRow = resBad.ledger.find(l => l.stripId === 'BAD');
  assert.equal(badRow.status, 'disputed');
  assert.equal(badRow.outlierCount, 1);
  assert.equal(badRow.eligibleForDelivery, false);
  for (const id of ['F02', 'R02']) {
    const row = resBad.ledger.find(l => l.stripId === id);
    assert.equal(row.status, 'resolved', `${id} stays consistent`);
    assert.equal(row.eligibleForDelivery, true);
  }
  const run = buildRunFromResolution(scene.source, withBad.strips, resBad);
  assert.equal(run.frames.length, 12, 'only the implicated strip is removed');
  const d = computeDelivery(withBad);
  assert.deepEqual(d.quarantine.map(q => q.stripId), ['BAD']);
  assert.equal(d.frameCount, 12);
  assert.equal(d.receiptVerdict.state, 'accepted', 'quarantine keeps the adopted grid consistent');
  assert.deepEqual(d.ranges, [{start: 1, end: 6}]);
});
