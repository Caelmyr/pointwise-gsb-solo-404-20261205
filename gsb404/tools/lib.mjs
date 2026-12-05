// GSB solo 404_6 — orientation recovery for a heading-less same-source batch.
// Every geometric/merge/delivery operation goes through the bench's own modules
// (src/sensor.mjs, src/reconstruct.mjs, src/delivery.mjs, src/session.mjs), so
// the resolved delivery is exactly what the Slit Weave bench would adopt.
import {teachingPlate} from '../../src/plate.mjs';
import {expose, point, channels} from '../../src/sensor.mjs';
import {start, act} from '../../src/run.mjs';
import {reconstruct} from '../../src/reconstruct.mjs';
import {adopt, receive, pixelBytes, originCsv} from '../../src/delivery.mjs';
import {pack, unpack} from '../../src/session.mjs';
import {buildEdgeImages} from './edge-images.mjs';

export const PLATE_ID = 'step-plate';
export const GROUP_CENTER = 2;
export const BLUE_RECEIPT = {
  target: {x: 0, y: 1, channel: 'B'},
  entry: {plateId: PLATE_ID, heading: 180, center: 2, detector: 3, channel: 'B', value: 172},
};
export const SYMMETRIC_EDGE = {
  target: {x: 3, y: 1, channel: 'B'},
  entry: {plateId: PLATE_ID, heading: 180, center: 2, detector: 0, channel: 'B', value: 133},
};

const tuple = (labelViolations, conflictKeys, mismatchPairs) => [labelViolations, conflictKeys, mismatchPairs];
const better = (a, b) => a[0] !== b[0] ? a[0] < b[0]
  : a[1] !== b[1] ? a[1] < b[1]
  : a[2] < b[2];

// Materialize the batch documented by README + tests: the Step-plate paired
// acquisition (forward centers 1..6 @0°, true head rotation, return centers
// 6..1 @180°), with the heading bit stripped on import. The label card carries
// the brief's coordinate tags: legible exact tags and two faded blue-edge tags
// whose only surviving evidence is the circled D0/D3 probe pair.
export function materializeScene() {
  const source = teachingPlate(PLATE_ID);
  const W = source.width;
  const plan = [
    ...[1, 2, 3, 4, 5, 6].map(c => ({stripId: `F${String(c).padStart(2, '0')}`, pass: 'forward', heading: 0, center: c})),
    ...[6, 5, 4, 3, 2, 1].map(c => ({stripId: `R${String(c).padStart(2, '0')}`, pass: 'return-inverted', heading: 180, center: c})),
  ];
  const strips = [];
  const truth = [];
  const tags = [];
  plan.forEach((p, i) => {
    const frame = expose(source, i + 1, p.heading, p.center, `gsb404-6:${p.stripId}:${p.pass}:center-${p.center}`);
    // Imported record: direction bit deliberately absent.
    strips.push({stripId: p.stripId, center: p.center, readFrom: frame.readFrom, reading: frame.reading});
    truth.push({stripId: p.stripId, heading: p.heading, center: p.center, canonicalFrameId: i + 1, pass: p.pass});

    if (p.stripId === 'F02' || p.stripId === 'R02') {
      // The grouped center-2 pair: faded blue coordinate tag, only the two
      // circled symmetric edge probes (D3 / D0) remain legible.
      tags.push({
        id: `tag-${p.stripId}-blue-edge-faded`,
        stripId: p.stripId,
        kind: 'faded',
        channel: 'B',
        circledProbes: [{detector: 3}, {detector: 0}],
        note: 'Faded pen coordinate mark; only the two circled edge probes survive.',
      });
    } else {
      // Credible exact coordinate tag anchored on the shared original column
      // x=1 of the G row at the pedestal center. Same original point is read
      // at D1 under 0° and at D2 under 180° — the head reversal fingerprint.
      const detector = p.heading === 0 ? 1 : 2;
      const coord = point(W, p.heading, p.center, detector, 'G');
      tags.push({
        id: `tag-${p.stripId}-g-anchor`,
        stripId: p.stripId,
        kind: 'exact',
        probe: {detector, channel: 'G'},
        coord: {x: coord.x, y: coord.y},
        note: 'Legible original-plate coordinate mark beside the strip.',
      });
    }
  });
  const labelCard = {
    cardId: 'gsb404-6-coordinate-tags',
    rule: 'The card is re-read exactly once by the resolver; faded disjunctions are resolved by grid self-consistency, never by repeated peeking.',
    tags,
  };
  return {source, width: W, height: source.height, strips, labelCard, truth};
}

export function observationsFor(strip, width, heading) {
  const out = [];
  for (let detector = 0; detector < width; detector++) {
    for (const [ci, channel] of channels.entries()) {
      const value = strip.reading[detector]?.[ci] ?? null;
      if (value === null) continue;
      const {x, y} = point(width, heading, strip.center, detector, channel);
      out.push({key: `${x},${y},${channel}`, x, y, channel, value, stripId: strip.stripId, detector});
    }
  }
  return out;
}

export function evaluateAssignment(width, strips, headings, labelCard) {
  const groups = new Map();
  strips.forEach((strip, i) => {
    for (const obs of observationsFor(strip, width, headings[i])) {
      if (!groups.has(obs.key)) groups.set(obs.key, []);
      groups.get(obs.key).push(obs);
    }
  });
  let conflictKeys = 0;
  let mismatchPairs = 0;
  const conflictKeyList = [];
  const consensus = new Map();
  for (const [key, obs] of groups) {
    const byValue = new Map();
    for (const o of obs) byValue.set(o.value, (byValue.get(o.value) ?? 0) + 1);
    if (byValue.size > 1) {
      conflictKeys++;
      let pairs = 0;
      const counts = [...byValue.values()];
      const total = obs.length;
      pairs = total * (total - 1) / 2 - counts.reduce((s, n) => s + n * (n - 1) / 2, 0);
      mismatchPairs += pairs;
      const valueCounts = Object.fromEntries(byValue);
      const maxCount = Math.max(...byValue.values());
      const modalValues = [...byValue.keys()].filter(v => byValue.get(v) === maxCount);
      conflictKeyList.push({
        key, values: [...byValue.keys()], valueCounts,
        modalValue: modalValues.length === 1 ? modalValues[0] : null,
        tied: modalValues.length > 1,
        observations: obs.map(o => `${o.stripId} D${o.detector} ${o.channel}=${o.value}`),
        obs,
      });
    } else {
      consensus.set(key, {value: obs[0].value, sources: [...new Set(obs.map(o => o.stripId))]});
    }
  }
  let labelViolations = 0;
  const labelChecks = [];
  for (const tag of labelCard?.tags ?? []) {
    const i = strips.findIndex(s => s.stripId === tag.stripId);
    if (i < 0) { labelViolations++; labelChecks.push({tagId: tag.id, ok: false, reason: 'unknown strip'}); continue; }
    if (tag.kind === 'exact') {
      const mapped = point(width, headings[i], strips[i].center, tag.probe.detector, tag.probe.channel);
      const coordOk = mapped.x === tag.coord.x && mapped.y === tag.coord.y;
      if (!coordOk) labelViolations++;
      labelChecks.push({tagId: tag.id, stripId: tag.stripId, ok: coordOk, assignedHeading: headings[i], mapped, expected: tag.coord});
    } else {
      labelChecks.push({tagId: tag.id, stripId: tag.stripId, kind: 'faded'});
    }
  }
  return {cost: tuple(labelViolations, conflictKeys, mismatchPairs), labelViolations, conflictKeys, mismatchPairs, groups, consensus, conflictKeyList, labelChecks};
}

export function resolveBatch(scene) {
  const {width, strips, labelCard} = scene;
  const N = strips.length;
  if (N > 20) throw new RangeError('Exhaustive orientation enumeration supports up to 20 strips.');
  const total = 2 ** N;
  const candidates = [];
  const forced = Array.from({length: N}, () => ({0: null, 180: null}));
  let zeroConflict = 0;
  for (let mask = 0; mask < total; mask++) {
    const headings = strips.map((_, i) => ((mask >> i) & 1) ? 180 : 0);
    const ev = evaluateAssignment(width, strips, headings, labelCard);
    candidates.push({mask, headings, cost: ev.cost, conflictKeys: ev.conflictKeys, labelViolations: ev.labelViolations});
    if (ev.conflictKeys === 0 && ev.labelViolations === 0) zeroConflict++;
    for (let i = 0; i < N; i++) {
      const h = headings[i];
      const cur = forced[i][h];
      if (!cur || better(ev.cost, cur)) forced[i][h] = ev.cost;
    }
  }
  const ranked = [...candidates].sort((a, b) => better(a.cost, b.cost) ? -1 : better(b.cost, a.cost) ? 1 : a.mask - b.mask);
  const best = ranked[0];
  const optimal = candidates.filter(c => c.cost[0] === best.cost[0] && c.cost[1] === best.cost[1] && c.cost[2] === best.cost[2]);
  const optimalMasks = new Set(optimal.map(c => c.mask));

  const bestEval = evaluateAssignment(width, strips, best.headings, labelCard);
  // Attribute conflict responsibility: a reading carrying the modal value in a
  // conflict key stays consistent with the grid; minority/outlier readings and
  // genuinely tied keys mark their strips as disputed (quarantine candidates).
  const dispute = new Map(strips.map(s => [s.stripId, {outlierCount: 0, tiedConflict: false}]));
  for (const ck of bestEval.conflictKeyList) {
    for (const o of ck.obs) {
      const d = dispute.get(o.stripId);
      if (!d) continue;
      if (ck.tied) d.tiedConflict = true;
      else if (o.value !== ck.modalValue) d.outlierCount++;
    }
  }

  const ledger = strips.map((strip, i) => {
    const assignedHeading = best.headings[i];
    const alternative = assignedHeading === 0 ? 180 : 0;
    const readingsCount = strip.reading.flat().filter(v => v !== null).length;
    const agreesAcrossOptimal = optimal.every(c => c.headings[i] === assignedHeading);
    const d = dispute.get(strip.stripId);
    let status;
    if (readingsCount === 0) status = 'unconstrained';
    else if (d.tiedConflict || d.outlierCount > 0) status = 'disputed';
    else if (!agreesAcrossOptimal) status = 'ambiguous';
    else status = 'resolved';
    const tags = (labelCard?.tags ?? []).filter(t => t.stripId === strip.stripId).map(t => t.id);
    return {
      stripId: strip.stripId,
      center: strip.center,
      assignedHeading,
      status,
      outlierCount: d.outlierCount,
      tiedConflict: d.tiedConflict,
      readingCells: strip.reading.length * channels.length,
      observedCells: readingsCount,
      costAtAssigned: best.cost,
      costIfAlternative: forced[i][alternative],
      flipWouldAdd: {
        labelViolations: forced[i][alternative][0] - best.cost[0],
        conflictKeys: forced[i][alternative][1] - best.cost[1],
        mismatchPairs: forced[i][alternative][2] - best.cost[2],
      },
      tags,
      eligibleForDelivery: status === 'resolved',
    };
  });

  // Resolve the coordinate tags under the winning assignment.
  const labelResolutions = (labelCard?.tags ?? []).map(tag => {
    const i = strips.findIndex(s => s.stripId === tag.stripId);
    const heading = best.headings[i];
    const center = strips[i].center;
    if (tag.kind === 'exact') {
      const mapped = point(width, heading, center, tag.probe.detector, tag.probe.channel);
      const pinned = [0, 180].find(h => {
        const p = point(width, h, center, tag.probe.detector, tag.probe.channel);
        return p.x === tag.coord.x && p.y === tag.coord.y;
      }) ?? null;
      return {tagId: tag.id, stripId: tag.stripId, kind: 'exact', assignedHeading: heading, mapped, expected: tag.coord, satisfied: mapped.x === tag.coord.x && mapped.y === tag.coord.y, pinnedHeading: pinned};
    }
    const candidatesProbes = tag.circledProbes.map(p => {
      const mapped = point(width, heading, center, p.detector, tag.channel);
      const key = `${mapped.x},${mapped.y},${tag.channel}`;
      const consensus = bestEval.consensus.get(key);
      return {detector: p.detector, channel: tag.channel, coord: mapped, value: consensus?.value ?? null, confirmedBy: consensus?.sources ?? []};
    });
    return {
      tagId: tag.id, stripId: tag.stripId, kind: 'faded', assignedHeading: heading,
      policy: 'symmetric-coverage',
      resolution: 'The faded mark cannot choose between the circled probes; both cells are independently confirmed in the merged grid, so the delivery marks both symmetric edges instead of forcing one attribution and inheriting the old receipt.',
      candidates: candidatesProbes,
    };
  });

  const assignmentByStrip = Object.fromEntries(ledger.map(l => [l.stripId, l.assignedHeading]));
  return {
    width, strips, labelCard, ledger, labelResolutions,
    landscape: {
      stripCount: N,
      assignmentsEnumerated: total,
      optimalCost: best.cost,
      optimalAssignmentCount: optimal.length,
      zeroConflictAssignmentCount: zeroConflict,
      bestMask: best.mask,
      bestHeadings: best.headings,
      optimalMasks: [...optimalMasks],
    },
    bestEval,
    assignmentByStrip,
  };
}

// Iteratively quarantine strips that carry outlier/tied conflict evidence,
// re-resolving the remainder until the grid is clean. This is the "fewest
// disputed frames while keeping one consistent grid" policy: remove only the
// frames the evidence implicates, never force an uncertain attribution.
export function resolveWithQuarantine(scene, maxRounds = 16) {
  const quarantined = [];
  let current = scene;
  let resolution = null;
  for (let round = 1; round <= maxRounds; round++) {
    resolution = resolveBatch(current);
    const bad = resolution.ledger.filter(l => l.status === 'disputed');
    if (bad.length === 0) return {resolution, quarantined, rounds: round};
    const removed = new Set(bad.map(l => l.stripId));
    for (const l of bad) {
      quarantined.push({stripId: l.stripId, round, outlierCount: l.outlierCount, tiedConflict: l.tiedConflict,
        reason: l.tiedConflict ? 'tied conflicting readings; attribution not safe' : `${l.outlierCount} minority outlier reading(s) against the merged grid`});
    }
    const keptStrips = current.strips.filter(s => !removed.has(s.stripId));
    const keptIds = new Set(keptStrips.map(s => s.stripId));
    current = {
      ...scene,
      strips: keptStrips,
      labelCard: current.labelCard ? {...current.labelCard, tags: current.labelCard.tags.filter(t => keptIds.has(t.stripId))} : current.labelCard,
    };
  }
  throw new Error('Quarantine did not converge');
}

// Build the bench run from only delivery-eligible (resolved) strips, restoring
// the direction bit. Frame ids are assigned by the bench in attachment order.
export function buildRunFromResolution(source, strips, resolution, {eligibleOnly = true} = {}) {
  let run = start(source);
  for (const strip of strips) {
    const entry = resolution.ledger.find(l => l.stripId === strip.stripId);
    if (eligibleOnly && !entry?.eligibleForDelivery) continue;
    const heading = resolution.assignmentByStrip[strip.stripId];
    const frame = {
      plateId: source.id,
      heading,
      center: strip.center,
      readFrom: strip.readFrom || `gsb404-6:${strip.stripId}`,
      reading: strip.reading,
    };
    run = act(run, {type: 'attach-frame', frame});
  }
  return run;
}

export function computeDelivery(scene = materializeScene()) {
  const q = resolveWithQuarantine(scene);
  const resolution = q.resolution;
  const run = buildRunFromResolution(scene.source, scene.strips, resolution);
  const model = reconstruct(run.source, run.frames);
  const shipment = adopt(model, {start: 1, end: 6});
  const receiptVerdict = receive(model, shipment, BLUE_RECEIPT.target, BLUE_RECEIPT.entry);
  const symmetricVerdict = receive(model, shipment, SYMMETRIC_EDGE.target, SYMMETRIC_EDGE.entry);
  const bytes = pixelBytes(model, shipment);
  const csv = originCsv(model, shipment);
  const images = buildEdgeImages(bytes, shipment);
  const receipt = {target: BLUE_RECEIPT.target, entry: BLUE_RECEIPT.entry};
  const sessionText = pack(run, shipment, receipt);
  const restored = unpack(sessionText);
  return {
    resolution, quarantine: q.quarantined, quarantineRounds: q.rounds,
    run, model, shipment, bytes, csv, images,
    receipt, receiptVerdict, symmetricVerdict,
    sessionText, restoredVerdict: restored.verdict,
    frameCount: run.frames.length,
    ranges: model.ranges,
  };
}
