import test from 'node:test';
import {strict as assert} from 'node:assert';
import {teachingPlate} from '../src/plate.mjs';
import {start,act,sweep} from '../src/run.mjs';
import {reconstruct} from '../src/reconstruct.mjs';
import {point,expose} from '../src/sensor.mjs';
import {parseProtected,planParcel,buildParcel,maskBytes,verifyParcel} from '../src/parcel.mjs';

const source = teachingPlate();
const first = () => sweep(start(source), 1);
const paired = () => sweep(act(first(), {type: 'turn'}), -1);
const modelOf = run => reconstruct(run.source, run.frames);
const allFrames = paired().frames;
const fullModel = modelOf(paired());
const edgeMarkers = [{x: 0, y: 1}, {x: 3, y: 1}, {x: 0, y: 6}, {x: 3, y: 6}];
const checkTarget = {x: 0, y: 1, channel: 'B'};
const trueReceipt = {plateId: 'step-plate', heading: 180, center: 2, detector: 3, channel: 'B', value: 172};
const modelRowsNeverConfirmed = model => model.rows.reduce((sum, row) =>
  sum + row.reduce((rowSum, pixel) => rowSum + pixel.filter(channel => channel.state !== 'confirmed').length, 0), 0);

test('parcel | marker text expands rows, columns and points without duplicates', () => {
  assert.deepEqual(parseProtected('r0 c3 1:2', source),
    [{x: 0, y: 0}, {x: 1, y: 0}, {x: 2, y: 0}, {x: 3, y: 0},
      {x: 3, y: 1}, {x: 3, y: 2}, {x: 3, y: 3}, {x: 3, y: 4}, {x: 3, y: 5}, {x: 3, y: 6}, {x: 3, y: 7},
      {x: 1, y: 2}]);
  assert.throws(() => parseProtected('r9', source), /outside the original plate/);
  assert.throws(() => parseProtected('row-1', source), /protected markers/);
});

test('parcel | unconstrained plan uses the fewest frames that keep the full crop', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 12, protected: []});
  assert.equal(plan.feasible, true);
  assert.equal(plan.exact, true);
  assert.equal(plan.frameCount, 10);
  assert.deepEqual(plan.crop, {start: 1, end: 6});
  assert.equal(plan.completePixels, 24);
  assert.deepEqual(plan.sacrifice.lostCompleteRows, []);
  assert.equal(plan.sacrifice.lostConfirmedChannels, 0);
  assert.deepEqual(plan.sacrifice.droppedFrameIds.length, 2);
});

test('parcel | exact minimum for edge-protected full plate is eight frames', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 8, protected: edgeMarkers});
  assert.equal(plan.feasible, true);
  assert.deepEqual(plan.crop, {start: 1, end: 6});
  assert.equal(plan.frameCount, 8);
  const required = new Set(plan.selectedFrameIds);
  // Rows 1 and 6 are only reachable through forward frames #1/#6, while the
  // rotated edge channels need return frames #8 and #11.
  for (const id of [1, 6, 8, 11]) assert.ok(required.has(id), `edge frame #${id} selected`);
  assert.equal(plan.sacrifice.droppedFrameIds.length, 4);
  assert.deepEqual(plan.sacrifice.lostCompleteRows, []);
  assert.equal(plan.sacrifice.protectedPixelsVerified, 4);
  assert.equal(verifyParcel(buildParcel(fullModel, allFrames, plan), source).state, 'accepted');
});

test('parcel | six frames keep the edge markers on one row only, five cannot', () => {
  const six = planParcel(fullModel, allFrames, {budget: 6, protected: edgeMarkers});
  assert.equal(six.feasible, true);
  assert.equal(six.frameCount, 6);
  assert.equal(six.completePixels, 8);
  assert.deepEqual(six.crop, {start: 1, end: 1});
  assert.ok(six.sacrifice.lostCompleteRows.length > 0);
  assert.equal(six.sacrifice.protectedPixelsVerified, 4);
  const five = planParcel(fullModel, allFrames, {budget: 5, protected: edgeMarkers});
  assert.equal(five.feasible, false);
  assert.equal(five.selectedFrameIds.length, 0);
  assert.ok(five.missingMarkers.length > 0);
  const touched = new Set(five.missingMarkers.map(m => `${m.x},${m.y}`));
  assert.ok([...touched].some(token => ['0,1', '3,1', '0,6', '3,6'].includes(token)));
  assert.match(five.reason, /frame budget/);
});

test('parcel | six frames still certify an interior crop with interior markers', () => {
  const markers = parseProtected('r2 r5', source);
  const plan = planParcel(fullModel, allFrames, {budget: 6, protected: markers});
  assert.equal(plan.feasible, true);
  assert.ok(plan.frameCount <= 6);
  assert.ok(plan.crop.start <= 2 && plan.crop.end >= 5);
  for (const {x, y} of markers) {
    assert.ok(plan.protected.length >= 8);
    assert.equal(plan.sacrifice.protectedPixelsVerified, plan.sacrifice.protectedPixelsTotal);
    assert.ok(!(x === 0 && plan.sacrifice.lostCompleteRows.includes(y)));
  }
  assert.ok(plan.sacrifice.lostCompleteRows.includes(1) || plan.sacrifice.lostCompleteRows.includes(6));
});

test('parcel | a tight budget shrinks the verifiable crop and names every sacrifice', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 4, protected: parseProtected('r3', source)});
  assert.equal(plan.feasible, true);
  assert.equal(plan.frameCount, 4);
  assert.equal(plan.completePixels, 8);
  assert.deepEqual(plan.crop, {start: 2, end: 3});
  assert.ok(plan.sacrifice.lostConfirmedChannels > 0);
  assert.ok(plan.sacrifice.droppedFrameIds.length === 8);
  for (const pixel of plan.sacrifice.unverifiedPixels) {
    assert.ok(['missing', 'partial', 'conflict'].includes(pixel.state));
    assert.ok(pixel.missingChannels.length >= 1);
  }
  const lost = plan.sacrifice.unverifiedChannels.length;
  assert.equal(lost, plan.sacrifice.lostConfirmedChannels);
  // The missing-channel list additionally contains channels the full scan never proved.
  const neverConfirmed = modelRowsNeverConfirmed(fullModel);
  assert.equal(plan.sacrifice.unverifiedPixels.reduce((sum, p) => sum + p.missingChannels.length, 0),
    lost + neverConfirmed);
});

test('parcel | a budget below the marker minimum is infeasible and names the gaps', () => {
  // Full-height columns ask for the carriage edge rows (0 and 7), whose green
  // channels are geometrically unobservable on this plate.
  const plan = planParcel(fullModel, allFrames, {budget: 12, protected: parseProtected('c1', source)});
  assert.equal(plan.feasible, false);
  assert.equal(plan.crop, null);
  assert.deepEqual(plan.missingMarkers.map(m => `${m.x},${m.y}:${m.missingChannels.join('')}`),
    ['1,0:G', '1,7:G']);
  assert.equal(plan.sacrifice.protectedPixelsVerified, 0);
  assert.deepEqual(plan.sacrifice.droppedFrameIds, allFrames.map(frame => frame.id));
  assert.throws(() => buildParcel(fullModel, allFrames, plan), /feasible plan/);
});

test('parcel | exact solver agrees with brute force over the budget frontier', () => {
  for (const budget of [0, 1, 4, 8, 12]) {
    const plan = planParcel(fullModel, allFrames, {budget, protected: edgeMarkers});
    let best = null;
    for (let mask = 0; mask < 2 ** allFrames.length; mask += 1) {
      const ids = allFrames.filter((_, i) => mask & (1 << i)).map(f => f.id);
      if (ids.length > budget) continue;
      const sub = allFrames.filter(f => ids.includes(f.id));
      const model = reconstruct({id: source.id, width: source.width, height: source.height}, sub);
      const markersOk = edgeMarkers.every(({x, y}) =>
        model.rows[y][x].every(c => c.state === 'confirmed'));
      if (!markersOk) continue;
      let pixels = 0;
      let channelCount = 0;
      for (const row of model.rows) for (const pixel of row) {
        if (pixel.every(c => c.state === 'confirmed')) pixels += 1;
        channelCount += pixel.filter(c => c.state === 'confirmed').length;
      }
      const score = [pixels, channelCount, -ids.length];
      if (!best || score[0] > best[0] || (score[0] === best[0] && score[1] > best[1]) ||
        (score[0] === best[0] && score[1] === best[1] && score[2] > best[2])) best = [...score, ids];
    }
    if (!plan.feasible) { assert.equal(best, null); continue; }
    assert.equal(plan.completePixels, best[0], `pixels at budget ${budget}`);
    assert.equal(plan.confirmedChannels, best[1], `channels at budget ${budget}`);
    assert.equal(plan.frameCount, -best[2], `frame count at budget ${budget}`);
  }
});

test('parcel | built parcel re-verifies from its own raw frames with the receipt attached', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 8, protected: edgeMarkers});
  const parcel = buildParcel(fullModel, allFrames, plan, {target: checkTarget, entry: trueReceipt});
  assert.equal(parcel.version, 1);
  assert.deepEqual(parcel.frames.map(f => f.id), plan.selectedFrameIds);
  const verdict = verifyParcel(parcel, source);
  assert.equal(verdict.state, 'accepted');
  assert.equal(verdict.frameCount, 8);
  assert.equal(verdict.completePixels, 24);
  assert.ok(verdict.checks.every(check => check.ok));
  assert.equal(verdict.receipt.state, 'accepted');
  // The parcel never ships the original plate; claims are re-derived, not copied truth.
  assert.equal('rows' in parcel, false);
  // Mask bytes only paint proven pixels; the crop is fully proven here.
  assert.equal(maskBytes(parcel).length, 4 * 6 * 4);
  assert.deepEqual([...maskBytes(parcel).slice(0, 4)], [30, 49, 172, 255]);
});

test('parcel | same color at the other detector is an empirical rejection control', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 8, protected: edgeMarkers});
  const parcel = buildParcel(fullModel, allFrames, plan,
    {target: checkTarget, entry: {...trueReceipt, detector: 0}});
  const verdict = verifyParcel(parcel, source);
  assert.equal(verdict.state, 'rejected');
  assert.match(verdict.reason, /Receipt rejected/);
  assert.deepEqual(verdict.checks.find(c => c.name === 'receipt').ok, false);
});

test('parcel | tampering with a shipped frame byte fails re-derivation', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 8, protected: edgeMarkers});
  const parcel = buildParcel(fullModel, allFrames, plan);
  const tampered = structuredClone(parcel);
  tampered.frames[0].reading[0][0] = tampered.frames[0].reading[0][0] === 10 ? 11 : 10;
  const verdict = verifyParcel(tampered, source);
  assert.equal(verdict.state, 'rejected');
  assert.equal(verdict.checks.find(c => c.name === 'claims').ok, false);
});

test('parcel | an over-budget parcel is refused no matter how the pixels look', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 12, protected: []});
  const parcel = buildParcel(fullModel, allFrames, plan);
  parcel.budget = 8;
  assert.equal(verifyParcel(parcel, source).checks.find(c => c.name === 'budget').ok, false);
  assert.equal(verifyParcel(parcel, source).state, 'rejected');
});

test('parcel | mask fraud that paints an unproven pixel is caught', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 5, protected: parseProtected('r3', source)});
  const parcel = buildParcel(fullModel, allFrames, plan);
  const {y} = plan.sacrifice.unverifiedPixels[0];
  parcel.mask[y][0] = 'verified';
  const verdict = verifyParcel(parcel, source);
  assert.equal(verdict.state, 'rejected');
  assert.equal(verdict.checks.find(c => c.name === 'mask').ok, false);
});

test('parcel | mask bytes stay transparent wherever the frames cannot prove a pixel', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 5, protected: parseProtected('r3', source)});
  const parcel = buildParcel(fullModel, allFrames, plan);
  const bytes = maskBytes(parcel);
  const width = parcel.width;
  for (let row = parcel.crop.start; row <= parcel.crop.end; row += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((row - parcel.crop.start) * width + x) * 4;
      assert.equal(bytes[index + 3], parcel.mask[row][x] === 'verified' ? 255 : 0);
    }
  }
});

test('parcel | a conflict-bearing external frame blocks adoption of its protected pixel', () => {
  const run = paired();
  const raw = expose(source, 13, 180, 3, 'calibration frame');
  const reading = raw.reading.map(([r, g, b], i) => [r, i === 3 ? 181 : g, b]);
  const conflicted = act(run, {type: 'attach-frame', frame: {...raw, reading}});
  const model = modelOf(conflicted);
  const plan = planParcel(model, conflicted.frames,
    {budget: 13, protected: [{x: 0, y: 3}]});
  assert.equal(plan.feasible, false);
  assert.match(plan.reason, /no conflict-free evidence/);
  assert.deepEqual(plan.missingMarkers[0].missingChannels, ['G']);
});

test('parcel | foreign plate and malformed parcels are refused structurally', () => {
  const plan = planParcel(fullModel, allFrames, {budget: 8, protected: edgeMarkers});
  const parcel = buildParcel(fullModel, allFrames, plan);
  const other = teachingPlate('calibration-comb');
  assert.match(verifyParcel(parcel, other).reason, /different plate/);
  assert.match(verifyParcel({...parcel, version: 2}, source).reason, /Unsupported parcel version/);
  assert.match(verifyParcel(null, source).reason, /not a Slit Weave/);
});

test('parcel | detector geometry still reverses for the rotated head in raw evidence', () => {
  assert.deepEqual(point(4, 180, 2, 3, 'B'), {x: 0, y: 1});
  assert.equal(expose(source, 1, 180, 2).reading[3][2], 172);
});

test('parcel | larger frame counts switch to the recorded greedy search and still verify', () => {
  const comb = teachingPlate('calibration-comb');
  let run = sweep(act(sweep(start(comb), 1), {type: 'turn'}), -1);
  while (run.frames.length <= 16) run = act(run, {type: 'sample'});
  const model = reconstruct(comb, run.frames);
  const plan = planParcel(model, run.frames, {budget: 6, protected: [{x: 0, y: 2}]});
  assert.equal(plan.exact, false);
  assert.equal(plan.feasible, true);
  assert.ok(plan.frameCount <= 6);
  const verdict = verifyParcel(buildParcel(model, run.frames, plan), comb);
  assert.equal(verdict.state, 'accepted');
  assert.equal(verdict.checks.every(check => check.ok), true);
});

test('parcel | a conflict elsewhere does not block an unaffected protected marker', () => {
  const run = paired();
  const raw = expose(source, 13, 180, 3, 'calibration frame');
  const reading = raw.reading.map(([r, g, b], i) => [r, i === 3 ? 181 : g, b]);
  const conflicted = act(run, {type: 'attach-frame', frame: {...raw, reading}});
  const model = modelOf(conflicted);
  const plan = planParcel(model, conflicted.frames, {budget: 10, protected: [{x: 0, y: 1}]});
  assert.equal(plan.feasible, true);
  assert.equal(plan.sacrifice.protectedPixelsVerified, 1);
  // The planner drops the conflicting frame, so the affected pixel stays proven
  // by the unconflicted frames and the conflict never reaches the parcel.
  const parcel = buildParcel(model, conflicted.frames, plan);
  assert.ok(!plan.selectedFrameIds.includes(13));
  assert.equal(parcel.mask[3][0], 'verified');
  assert.equal(verifyParcel(parcel, source).state, 'accepted');
  // A parcel that physically contains the conflict frame cannot re-derive its
  // claims, so the verifier rejects it regardless of how the mask was painted.
  const feasible = planParcel(model, conflicted.frames, {budget: 13, protected: [{x: 0, y: 1}]});
  assert.equal(feasible.feasible, true);
  const polluted = buildParcel(model, conflicted.frames, feasible);
  polluted.frames.push(conflicted.frames.find(frame => frame.id === 13));
  const conflictVerdict = verifyParcel(polluted, source);
  assert.equal(conflictVerdict.state, 'rejected');
  assert.ok(conflictVerdict.checks.some(check => !check.ok));
});
