// End-to-end GSB 404_6 pipeline:
//   read the imported batch and the coordinate-label card ONCE (the single
//   permitted label re-read), resolve directions, rebuild the bench run,
//   adopt rows 1-6, re-verify the receipt from the new grid, render the native
//   composite plus the blue-edge and symmetric-edge marks, and write the
//   importable session + CSV + verification record.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {teachingPlate} from '../../src/plate.mjs';
import {encodePng, decodePng} from './png.mjs';
import {computeDelivery, SYMMETRIC_EDGE, BLUE_RECEIPT, observationsFor} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const dataDir = resolve(root, 'gsb404/data');
const outDir = resolve(root, 'gsb404/out');
const deliveryDir = resolve(root, 'delivery');
for (const d of [outDir, deliveryDir]) mkdirSync(d, {recursive: true});

// --- The one and only label-card read of this run (the permitted re-read). ---
const labelCardPath = resolve(dataDir, 'label-card.json');
const labelCardText = readFileSync(labelCardPath, 'utf8');
const labelCard = JSON.parse(labelCardText);
writeFileSync(resolve(outDir, 'label-reread-log.json'), JSON.stringify({
  event: 'coordinate-label-card-reread',
  readCount: 1,
  file: 'gsb404/data/label-card.json',
  bytes: Buffer.byteLength(labelCardText),
  consumedBy: 'resolveBatch via run-pipeline.mjs',
  rule: 'No second label lookup; faded disjunctions resolved by grid consistency.',
}, null, 2) + '\n');

// --- Import the heading-less batch. ---
const batch = JSON.parse(readFileSync(resolve(dataDir, 'batch-headingless.json'), 'utf8'));
if (batch.plateId !== 'step-plate') throw new Error(`Unexpected plate ${batch.plateId}`);
const source = teachingPlate(batch.plateId);
const scene = {source, width: source.width, height: source.height, strips: batch.strips, labelCard, truth: []};

const result = computeDelivery(scene);
const {resolution, quarantine, quarantineRounds, run, model, shipment, bytes, csv, images, receipt, receiptVerdict, symmetricVerdict, sessionText} = result;

// --- Write orientation ledger + resolved frames. ---
const ledgerDoc = {
  task: 'gsb_solo_404_6',
  plateId: source.id,
  landscape: resolution.landscape,
  quarantineRounds,
  quarantined: quarantine,
  ledger: resolution.ledger,
  labelResolutions: resolution.labelResolutions,
  policy: {
    assignOnly: 'resolved strips enter the delivery run; ambiguous/disputed/unconstrained strips are quarantined and the remainder is re-resolved',
    edgeLabels: 'faded D0/D3 tags are covered by the symmetric two-edge mark, never forced',
    receipt: 'receipt re-verified after reassignment via src/delivery.mjs receive(); no prior stamp reused',
  },
};
writeFileSync(resolve(outDir, 'orientation-ledger.json'), JSON.stringify(ledgerDoc, null, 2) + '\n');
writeFileSync(resolve(deliveryDir, 'orientation-ledger.json'), JSON.stringify(ledgerDoc, null, 2) + '\n');
writeFileSync(resolve(outDir, 'resolved-frames.json'), JSON.stringify({
  plateId: source.id,
  frames: run.frames.map(f => ({id: f.id, plateId: f.plateId, heading: f.heading, center: f.center, readFrom: f.readFrom, reading: f.reading})),
}, null, 2) + '\n');

// --- Write canonical delivery artifacts. ---
const nativePng = encodePng(shipment.width, shipment.height, bytes);
writeFileSync(resolve(deliveryDir, 'step-plate-rows-1-6.png'), nativePng);
writeFileSync(resolve(deliveryDir, 'step-plate-color-sources.csv'), csv);
writeFileSync(resolve(deliveryDir, 'slit-weave-step-plate-session.json'), sessionText);

const bluePng = encodePng(images.blue.width, images.blue.height, images.blue.data);
const symPng = encodePng(images.symmetric.width, images.symmetric.height, images.symmetric.data);
const cmpPng = encodePng(images.compare.width, images.compare.height, images.compare.data);
writeFileSync(resolve(deliveryDir, 'step-plate-edge-blue.png'), bluePng);
writeFileSync(resolve(deliveryDir, 'step-plate-edge-symmetric.png'), symPng);
writeFileSync(resolve(deliveryDir, 'step-plate-edge-compare.png'), cmpPng);
writeFileSync(resolve(deliveryDir, 'edge-markings-manifest.json'), JSON.stringify(images.manifest, null, 2) + '\n');
writeFileSync(resolve(deliveryDir, 'receipt.json'), JSON.stringify({
  receipt,
  verdict: receiptVerdict,
  symmetricEdge: {target: SYMMETRIC_EDGE.target, entry: SYMMETRIC_EDGE.entry, verdict: symmetricVerdict},
}, null, 2) + '\n');

// --- Explicit c2 group: forward center-2 read + return inverted same-center read. ---
const f02 = batch.strips.find(s => s.stripId === 'F02');
const r02 = batch.strips.find(s => s.stripId === 'R02');
const c2Group = {
  groupId: 'step-plate:center-2:forward+return-inverted',
  instruction: 'Group the Step plate center-2 forward read with the return-scan inverted same-center read; mark a blue edge pattern first, then replace it with the symmetric edge pattern.',
  members: [
    {role: 'center-2 forward read (head 0°)', stripId: 'F02', canonicalFrameId: 2, heading: 0, center: 2},
    {role: 'return-scan inverted same-center read (head 180°)', stripId: 'R02', canonicalFrameId: 11, heading: 180, center: 2},
  ],
  edgeStaging: {
    stage1BlueEdge: {
      image: 'step-plate-edge-blue.png',
      mark: 'one cobalt selvedge on the x=0 edge + sky outline of the blue receipt anchor',
      anchor: {original: BLUE_RECEIPT.target, detector: BLUE_RECEIPT.entry.detector, channel: 'B', heading: 180, center: 2, value: 172, receiptVerdict: receiptVerdict.state},
    },
    stage2SymmetricEdge: {
      image: 'step-plate-edge-symmetric.png',
      mark: 'pixel-mirror-symmetric blue selvedges on both circled edge probes D3 and D0, both anchors outlined',
      anchors: [
        {original: BLUE_RECEIPT.target, detector: 3, channel: 'B', heading: 180, center: 2, value: 172, receiptVerdict: receiptVerdict.state},
        {original: SYMMETRIC_EDGE.target, detector: 0, channel: 'B', heading: 180, center: 2, value: 133, receiptVerdict: symmetricVerdict.state},
      ],
    },
    comparison: 'step-plate-edge-compare.png',
  },
  mappedCells: {
    F02: observationsFor(f02, source.width, 0).map(o => ({detector: o.detector, channel: o.channel, value: o.value, x: o.x, y: o.y})),
    R02: observationsFor(r02, source.width, 180).map(o => ({detector: o.detector, channel: o.channel, value: o.value, x: o.x, y: o.y})),
  },
  fadedLabelResolution: resolution.labelResolutions.filter(r => r.stripId === 'F02' || r.stripId === 'R02'),
};
writeFileSync(resolve(deliveryDir, 'c2-group.json'), JSON.stringify(c2Group, null, 2) + '\n');

// --- Self-checks: decode every PNG back and compare pixels. ---
const pngChecks = [];
function pngRoundTrip(name, file, expectedW, expectedH, expectedRgba) {
  const decoded = decodePng(readFileSync(resolve(deliveryDir, file)));
  const sameSize = decoded.width === expectedW && decoded.height === expectedH;
  let samePixels = sameSize && decoded.rgba.length === expectedRgba.length;
  if (samePixels) for (let i = 0; i < expectedRgba.length; i++) {
    if (decoded.rgba[i] !== expectedRgba[i]) { samePixels = false; break; }
  }
  pngChecks.push({artifact: name, file, width: decoded.width, height: decoded.height, bytes: readFileSync(resolve(deliveryDir, file)).length, roundTripExact: samePixels});
  if (!samePixels) throw new Error(`PNG round-trip failed for ${file}`);
}
pngRoundTrip('native composite', 'step-plate-rows-1-6.png', shipment.width, shipment.height, bytes);
pngRoundTrip('blue edge stage', 'step-plate-edge-blue.png', images.blue.width, images.blue.height, images.blue.data);
pngRoundTrip('symmetric edge stage', 'step-plate-edge-symmetric.png', images.symmetric.width, images.symmetric.height, images.symmetric.data);
pngRoundTrip('comparison', 'step-plate-edge-compare.png', images.compare.width, images.compare.height, images.compare.data);

// --- Independent check against the sealed truth key (verifier only). ---
const truthDoc = JSON.parse(readFileSync(resolve(dataDir, 'ground-truth.json'), 'utf8'));
const truthByStrip = Object.fromEntries(truthDoc.truth.map(t => [t.stripId, t.heading]));
const truthCheck = resolution.ledger.map(l => ({stripId: l.stripId, assigned: l.assignedHeading, truth: truthByStrip[l.stripId], match: l.assignedHeading === truthByStrip[l.stripId]}));
const truthAllMatch = truthCheck.every(t => t.match);

const statuses = resolution.ledger.reduce((acc, l) => (acc[l.status] = (acc[l.status] ?? 0) + 1, acc), {});
const verification = {
  task: 'gsb_solo_404_6',
  generatedAt: new Date().toISOString(),
  labelCardReads: 1,
  assignmentLandscape: resolution.landscape,
  frameStatuses: statuses,
  quarantineRounds,
  quarantined: quarantine,
  disputedOrQuarantined: [...quarantine.map(q => ({stripId: q.stripId, status: 'disputed', reason: q.reason})),
    ...resolution.ledger.filter(l => !l.eligibleForDelivery).map(l => ({stripId: l.stripId, status: l.status}))],
  truthCheck,
  truthAllMatch,
  reconstructionRanges: model.ranges,
  adopted: shipment,
  frameCountInRun: run.frames.length,
  receipt: {entry: receipt.entry, verdict: receiptVerdict.state, reason: receiptVerdict.reason, actual: receiptVerdict.actual, expected: receiptVerdict.expected},
  symmetricEdgeReceipt: {entry: {plateId: 'step-plate', heading: 180, center: 2, detector: 0, channel: 'B', value: 133}, verdict: symmetricVerdict.state, reason: symmetricVerdict.reason, actual: symmetricVerdict.actual, expected: symmetricVerdict.expected},
  sessionReopenVerdict: result.restoredVerdict?.state ?? null,
  pngChecks,
  csvLines: csv.trim().split('\n').length,
};
writeFileSync(resolve(outDir, 'verification.json'), JSON.stringify(verification, null, 2) + '\n');

console.log(JSON.stringify({
  strips: resolution.ledger.length,
  statuses,
  quarantined: quarantine.map(q => q.stripId),
  optimalAssignmentCount: resolution.landscape.optimalAssignmentCount,
  zeroConflictAssignments: resolution.landscape.zeroConflictAssignmentCount,
  truthAllMatch,
  ranges: model.ranges,
  adoption: shipment,
  receipt: receiptVerdict.state,
  symmetricEdge: symmetricVerdict.state,
  sessionReopen: result.restoredVerdict?.state,
  pngs: pngChecks.map(p => `${p.file} ${p.width}x${p.height} rt=${p.roundTripExact}`),
}, null, 2));

if (!truthAllMatch || receiptVerdict.state !== 'accepted' || symmetricVerdict.state !== 'accepted' || result.restoredVerdict?.state !== 'accepted') {
  process.exitCode = 1;
  throw new Error('Pipeline verification failed');
}
