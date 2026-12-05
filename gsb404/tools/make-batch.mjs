// Materialize the imported heading-less batch + coordinate-label card from the
// bench's documented Step-plate acquisition. Run once: node gsb404/tools/make-batch.mjs
import {writeFileSync, mkdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {materializeScene} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(here, '../data');
mkdirSync(dataDir, {recursive: true});

const scene = materializeScene();

const batch = {
  task: 'gsb_solo_404_6',
  plateId: scene.source.id,
  plateName: scene.source.name,
  directionsAllowed: [0, 180],
  note: 'Imported same-source raw frames; the heading/direction bit is missing on every record. Each strip is an array of detector columns, each [R,G,B] with null for an unobserved channel.',
  stripCount: scene.strips.length,
  strips: scene.strips.map(({stripId, center, readFrom, reading}) => ({stripId, center, readFrom, reading})),
};

const labelCard = {
  ...scene.labelCard,
  provenance: 'Coordinate tags described in the gsb_solo_404_6 work order: credible marks beside strips; faded marks reducible to the two circled edge probes.',
};

const groundTruth = {
  task: 'gsb_solo_404_6',
  note: 'Sealed answer key for the independent verifier only. The resolver never reads this file.',
  plateId: scene.source.id,
  truth: scene.truth,
};

writeFileSync(resolve(dataDir, 'batch-headingless.json'), JSON.stringify(batch, null, 2) + '\n');
writeFileSync(resolve(dataDir, 'label-card.json'), JSON.stringify(labelCard, null, 2) + '\n');
writeFileSync(resolve(dataDir, 'ground-truth.json'), JSON.stringify(groundTruth, null, 2) + '\n');
console.log(`Wrote ${batch.stripCount} heading-less strips, ${labelCard.tags.length} tags, and sealed truth to ${dataDir}`);
