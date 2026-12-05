import {channels, point, freezeFrame} from './sensor.mjs';
import {reconstruct} from './reconstruct.mjs';
import {receive} from './delivery.mjs';

export const parcelVersion = 1;
// Beyond this many candidate frames the exact branch-and-bound search is replaced
// by a greedy search; the plan records which mode produced it.
export const exactFrameLimit = 16;

const maskStates = Object.freeze(['verified', 'unverified']);

function channelNumber(channel) {
  const index = channels.indexOf(channel);
  if (index < 0) throw new RangeError('Channel must be R, G or B.');
  return index;
}

const observerKey = (width, x, y, channel) => BigInt(((y * width + x) * 3 + channel));
const bitFor = (width, x, y, channel) => 1n << observerKey(width, x, y, channel);

function popcount(bits) {
  let count = 0;
  while (bits) { bits &= bits - 1n; count += 1; }
  return count;
}

function frameObserverMask(frame, width) {
  let mask = 0n;
  for (const [detector, colors] of frame.reading.entries()) {
    for (const [channel, value] of colors.entries()) {
      if (value === null) continue;
      const {x, y} = point(width, frame.heading, frame.center, detector, channels[channel]);
      mask |= bitFor(width, x, y, channel);
    }
  }
  return mask;
}

function modelMasks(model) {
  let confirmed = 0n;
  let conflict = 0n;
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      for (let channel = 0; channel < channels.length; channel += 1) {
        const state = model.rows[y][x][channel].state;
        if (state === 'confirmed') confirmed |= bitFor(model.width, x, y, channel);
        else if (state === 'conflict') conflict |= bitFor(model.width, x, y, channel);
      }
    }
  }
  return {confirmed, conflict};
}

function completePixelCount(mask, model) {
  let count = 0;
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      let whole = true;
      for (let channel = 0; channel < channels.length; channel += 1) {
        if (!(mask & bitFor(model.width, x, y, channel))) { whole = false; break; }
      }
      if (whole) count += 1;
    }
  }
  return count;
}

// Protected markers accept whole rows ("r3"), whole columns ("c0") or explicit
// points ("2,3"). Tokens are separated by spaces, commas, semicolons or new lines.
export function parseProtected(text, source) {
  const markers = [];
  const seen = new Set();
  const add = (x, y) => {
    if (!Number.isInteger(x) || x < 0 || x >= source.width || !Number.isInteger(y) || y < 0 || y >= source.height) {
      throw new RangeError('A protected marker falls outside the original plate.');
    }
    const token = `${x},${y}`;
    if (!seen.has(token)) { seen.add(token); markers.push({x, y}); }
  };
  const tokens = String(text ?? '').trim().split(/[\s,;]+/).filter(Boolean);
  for (const token of tokens) {
    const row = /^r(\d+)$/i.exec(token);
    const column = /^c(\d+)$/i.exec(token);
    const pixel = /^(\d+)\s*[:x](\d+)$/.exec(token);
    if (row) {
      const y = Number(row[1]);
      for (let x = 0; x < source.width; x += 1) add(x, y);
    } else if (column) {
      const x = Number(column[1]);
      for (let y = 0; y < source.height; y += 1) add(x, y);
    } else if (pixel) {
      add(Number(pixel[1]), Number(pixel[2]));
    } else {
      throw new RangeError(`Write protected markers as r2, c1 or x:y points; "${token}" is not one.`);
    }
  }
  return markers;
}

function markerMask(markers, model, confirmed) {
  let mask = 0n;
  const blocked = [];
  for (const {x, y} of markers) {
    for (let channel = 0; channel < channels.length; channel += 1) {
      const bit = bitFor(model.width, x, y, channel);
      if (confirmed & bit) mask |= bit;
      else blocked.push({x, y, channel: channels[channel]});
    }
  }
  return {mask, blocked};
}

function compareIdSets(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function exactSolve(observers, budget, markerBits, confirmBits, model) {
  const count = observers.length;
  const suffix = new Array(count + 1);
  suffix[count] = 0n;
  for (let i = count - 1; i >= 0; i -= 1) suffix[i] = suffix[i + 1] | observers[i].mask;
  if ((markerBits & suffix[0]) !== markerBits) return null;
  let best = null;
  const visit = (index, chosen, union) => {
    if (chosen.length > budget) return;
    const reachable = union | suffix[index];
    if ((markerBits & reachable) !== markerBits) return;
    if (best && popcount(reachable & confirmBits) < best.confirmedChannels) return;
    if (index === count) {
      if ((union & markerBits) !== markerBits) return;
      const confirmedChannels = popcount(union & confirmBits);
      const completePixels = completePixelCount(union & confirmBits, model);
      const candidate = {indices: [...chosen], confirmedChannels, completePixels};
      if (!best ||
          candidate.completePixels > best.completePixels ||
          (candidate.completePixels === best.completePixels && candidate.confirmedChannels > best.confirmedChannels) ||
          (candidate.completePixels === best.completePixels && candidate.confirmedChannels === best.confirmedChannels &&
           candidate.indices.length < best.indices.length) ||
          (candidate.completePixels === best.completePixels && candidate.confirmedChannels === best.confirmedChannels &&
           candidate.indices.length === best.indices.length &&
           compareIdSets(candidate.indices.map(i => observers[i].frame.id),
                         best.indices.map(i => observers[i].frame.id)) < 0)) {
        best = candidate;
      }
      return;
    }
    visit(index + 1, [...chosen, index], union | observers[index].mask);
    visit(index + 1, chosen, union);
  };
  visit(0, [], 0n);
  return best;
}

function greedySolve(observers, budget, markerBits, confirmBits, model) {
  const remaining = new Set(observers.map((_, index) => index));
  const chosen = [];
  let union = 0n;
  const pick = scoreOf => {
    let winner = null;
    let winnerScore = -1;
    for (const index of remaining) {
      const score = scoreOf(index);
      if (score > winnerScore ||
          (score === winnerScore && winner !== null && observers[index].frame.id < observers[winner].frame.id)) {
        winner = index;
        winnerScore = score;
      }
    }
    return winnerScore > 0 ? winner : null;
  };
  while ((union & markerBits) !== markerBits) {
    const index = pick(i => popcount(observers[i].mask & markerBits & ~union));
    if (index === null) return null;
    chosen.push(index);
    remaining.delete(index);
    union |= observers[index].mask;
    if (chosen.length > budget) return null;
  }
  while (chosen.length < budget) {
    const index = pick(i => popcount(observers[i].mask & confirmBits & ~union));
    if (index === null) break;
    chosen.push(index);
    remaining.delete(index);
    union |= observers[index].mask;
  }
  chosen.sort((a, b) => observers[a].frame.id - observers[b].frame.id);
  return {indices: chosen,
    confirmedChannels: popcount(union & confirmBits),
    completePixels: completePixelCount(union & confirmBits, model)};
}

function completeRowIndices(model) {
  return model.coverage.filter(row => row.complete).map(row => row.y);
}

function chooseCrop(ranges, markers) {
  if (!ranges.length) return null;
  const markerRows = new Map();
  for (const {y} of markers) markerRows.set(y, (markerRows.get(y) ?? 0) + 1);
  const scored = ranges.map(range => ({
    ...range,
    length: range.end - range.start + 1,
    markerPixels: [...markerRows].reduce((sum, [y, amount]) =>
      sum + (y >= range.start && y <= range.end ? amount : 0), 0),
  }));
  scored.sort((a, b) =>
    (b.length - a.length) || (b.markerPixels - a.markerPixels) || (a.start - b.start));
  const {start, end} = scored[0];
  return {start, end};
}

// Choose the smallest frame set, inside the budget, that still certifies every
// protected marker, then spend the rest of the budget on the widest verifiable area.
export function planParcel(model, frames, options = {}) {
  const budget = options.budget;
  if (!Number.isInteger(budget) || budget < 0) throw new RangeError('Choose a whole frame budget of zero or more.');
  if (!Array.isArray(frames) || frames.some(frame => frame?.plateId !== model.plateId)) {
    throw new TypeError('Only raw frames of the modeled plate can be shipped.');
  }
  const protectedPixels = (options.protected ?? []).map(marker => {
    if (!Number.isInteger(marker?.x) || !Number.isInteger(marker?.y) ||
        marker.x < 0 || marker.x >= model.width || marker.y < 0 || marker.y >= model.height) {
      throw new RangeError('Every protected marker must be an original point on the plate.');
    }
    return {x: marker.x, y: marker.y};
  });
  const {confirmed} = modelMasks(model);
  const {mask: markerBits, blocked} = markerMask(protectedPixels, model, confirmed);
  const observers = frames.map(frame => ({frame, mask: frameObserverMask(frame, model.width)}))
    .sort((a, b) =>
      popcount(b.mask & confirmed) - popcount(a.mask & confirmed) || a.frame.id - b.frame.id);
  const exact = frames.length <= exactFrameLimit;
  const solved = blocked.length ? null
    : exact ? exactSolve(observers, budget, markerBits, confirmed, model)
      : greedySolve(observers, budget, markerBits, confirmed, model);
  if (!solved) {
    const missing = new Map();
    const remember = key => {
      const channel = Number(key % 3n);
      const rest = Number(key / 3n);
      const point = {x: rest % model.width, y: Math.floor(rest / model.width), channel: channels[channel]};
      const token = `${point.x},${point.y}`;
      if (!missing.has(token)) missing.set(token, {x: point.x, y: point.y, missingChannels: []});
      missing.get(token).missingChannels.push(point.channel);
    };
    // Best effort: spend the whole budget on the frames that cover the most
    // protected channels, so the reported gaps are what that budget truly misses.
    let reachable = 0n;
    const candidates = [...observers];
    for (let used = 0; used < budget && candidates.length; used += 1) {
      let winner = 0;
      for (let i = 1; i < candidates.length; i += 1) {
        if (popcount(candidates[i].mask & markerBits & ~reachable) >
            popcount(candidates[winner].mask & markerBits & ~reachable)) winner = i;
      }
      reachable |= candidates[winner].mask;
      candidates.splice(winner, 1);
    }
    let uncovered = markerBits & ~reachable;
    while (uncovered) {
      const bit = uncovered & -uncovered;
      remember(observerKeyOf(bit));
      uncovered ^= bit;
    }
    for (const item of blocked) {
      const token = `${item.x},${item.y}`;
      if (!missing.has(token)) missing.set(token, {x: item.x, y: item.y, missingChannels: []});
      const entry = missing.get(token);
      if (!entry.missingChannels.includes(item.channel)) entry.missingChannels.push(item.channel);
    }
    return {
      feasible: false, exact, budget, reason: blocked.length
        ? 'A protected marker has no conflict-free evidence, even with every frame.'
        : 'The frame budget cannot carry enough raw frames to certify every protected marker.',
      protected: protectedPixels, missingMarkers: [...missing.values()].sort((a, b) => a.y - b.y || a.x - b.x),
      selectedFrameIds: [], frameCount: 0, confirmedChannels: 0,
      completePixels: 0,
      totalPixels: model.width * model.height, ranges: [], crop: null,
      sacrifice: {
        droppedFrameIds: frames.map(frame => frame.id),
        lostCompleteRows: completeRowIndices(model),
        lostConfirmedChannels: popcount(confirmed),
        fullConfirmedChannels: popcount(confirmed),
        unverifiedPixels: [],
        protectedPixelsVerified: 0,
        protectedPixelsTotal: protectedPixels.length,
        markerPixels: new Set(protectedPixels.map(({x, y}) => `${x},${y}`)).size,
      },
    };
  }
  const selectedFrames = solved.indices.map(index => observers[index].frame)
    .sort((a, b) => a.id - b.id);
  const stub = {id: model.plateId, width: model.width, height: model.height};
  const parcelModel = reconstruct(stub, selectedFrames);
  const crop = chooseCrop(parcelModel.ranges, protectedPixels);
  const fullRows = new Set(completeRowIndices(model));
  const parcelRows = new Set(completeRowIndices(parcelModel));
  const unverifiedPixels = [];
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      const states = parcelModel.rows[y][x].map(channel => channel.state);
      if (states.every(state => state === 'confirmed')) continue;
      unverifiedPixels.push({
        x, y,
        state: states.includes('conflict') ? 'conflict' : states.includes('confirmed') ? 'partial' : 'missing',
        missingChannels: channels.filter((_, channel) => states[channel] !== 'confirmed'),
      });
    }
  }
  const markerSet = new Set(protectedPixels.map(({x, y}) => `${x},${y}`));
  const fullConfirmed = popcount(confirmed);
  const parcelConfirmedBits = modelMasks(parcelModel).confirmed;
  const parcelConfirmed = popcount(parcelConfirmedBits);
  const unverifiedChannels = [];
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      for (let channel = 0; channel < channels.length; channel += 1) {
        const bit = bitFor(model.width, x, y, channel);
        if ((confirmed & bit) && !(parcelConfirmedBits & bit)) {
          unverifiedChannels.push({x, y, channel: channels[channel]});
        }
      }
    }
  }
  return {
    feasible: true, exact, budget, reason: '',
    protected: protectedPixels, missingMarkers: [],
    selectedFrameIds: selectedFrames.map(frame => frame.id),
    frameCount: selectedFrames.length,
    confirmedChannels: parcelConfirmed,
    completePixels: solved.completePixels,
    totalPixels: model.width * model.height,
    ranges: parcelModel.ranges,
    crop,
    sacrifice: {
      droppedFrameIds: frames.map(frame => frame.id).filter(id => !selectedFrames.some(frame => frame.id === id)),
      lostCompleteRows: [...fullRows].filter(y => !parcelRows.has(y)),
      lostConfirmedChannels: fullConfirmed - parcelConfirmed,
      fullConfirmedChannels: fullConfirmed,
      unverifiedChannels,
      unverifiedPixels,
      protectedPixelsVerified: protectedPixels.filter(({x, y}) =>
        parcelModel.rows[y][x].every(channel => channel.state === 'confirmed')).length,
      protectedPixelsTotal: protectedPixels.length,
      markerPixels: markerSet.size,
    },
  };
}

function observerKeyOf(bit) {
  let key = 0n;
  let value = bit;
  while (value > 1n) { value >>= 1n; key += 1n; }
  return key;
}

// Build the shippable, self-contained evidence parcel. It carries only the raw
// frames selected by the plan and claims derived from those frames, so the
// receiving device can re-run reconstruction instead of trusting the PNG.
export function buildParcel(model, frames, plan, receipt = null) {
  if (!plan?.feasible) throw new RangeError('Only a feasible plan can be packaged.');
  const selectedFrames = plan.selectedFrameIds.map(id => {
    const frame = frames.find(item => item.id === id && item.plateId === model.plateId);
    if (!frame) throw new RangeError(`Frame #${id} named by the plan is not part of this scan.`);
    return frame;
  });
  const stub = {id: model.plateId, width: model.width, height: model.height};
  const parcelModel = reconstruct(stub, selectedFrames);
  const claims = [];
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      for (let channel = 0; channel < channels.length; channel += 1) {
        const cell = parcelModel.rows[y][x][channel];
        if (cell.state !== 'confirmed') continue;
        claims.push({
          x, y, channel: channels[channel], value: cell.value,
          sources: cell.sources.map(source => ({
            frame: source.frame, heading: source.heading, center: source.center,
            detector: source.detector, channel: source.channel, value: source.value,
            readFrom: source.readFrom,
          })),
        });
      }
    }
  }
  const mask = parcelModel.rows.map(row => row.map(pixel =>
    pixel.every(channel => channel.state === 'confirmed') ? 'verified' : 'unverified'));
  return {
    version: parcelVersion,
    plateId: model.plateId,
    width: model.width,
    height: model.height,
    budget: plan.budget,
    exact: plan.exact,
    protected: plan.protected,
    frames: selectedFrames,
    claims,
    mask,
    crop: plan.crop,
    receipt: receipt ? {target: {...receipt.target}, entry: {...receipt.entry}} : null,
  };
}

// RGBA bytes for the adopted crop. Unverified pixels are fully transparent: the
// mask never invents a color for a channel the shipped frames cannot prove.
export function maskBytes(parcel) {
  const values = new Map();
  for (const claim of parcel.claims) values.set(`${claim.x},${claim.y},${claim.channel}`, claim.value);
  const bytes = [];
  for (let y = parcel.crop.start; y <= parcel.crop.end; y += 1) {
    for (let x = 0; x < parcel.width; x += 1) {
      if (parcel.mask[y][x] !== 'verified') { bytes.push(0, 0, 0, 0); continue; }
      bytes.push(
        values.get(`${x},${y},R`), values.get(`${x},${y},G`), values.get(`${x},${y},B`), 255);
    }
  }
  return Uint8ClampedArray.from(bytes);
}

function rejection(reason, checks) {
  return {state: 'rejected', reason, checks, accepted: false};
}

// Re-certify a parcel purely from its own raw frames against the named plate.
// The PNG is never consulted: every claimed byte must be re-derived, and any
// pixel that cannot be proven stays out of the verified mask.
export function verifyParcel(parcel, source) {
  const checks = [];
  const record = (name, ok, detail) => { checks.push({name, ok, detail}); return ok; };
  if (!parcel || typeof parcel !== 'object' || Array.isArray(parcel)) {
    return rejection('The parcel is not a Slit Weave evidence object.', checks);
  }
  if (parcel.version !== parcelVersion) {
    return rejection(`Unsupported parcel version ${parcel.version}; expected ${parcelVersion}.`, checks);
  }
  const structural = Number.isInteger(parcel.width) && Number.isInteger(parcel.height) &&
    Number.isInteger(parcel.budget) && Array.isArray(parcel.frames) &&
    Array.isArray(parcel.claims) && Array.isArray(parcel.mask) &&
    Array.isArray(parcel.protected) && typeof parcel.plateId === 'string';
  if (!record('structure', structural, 'Parcel fields and arrays are present.')) {
    return rejection('The parcel is missing required fields or has the wrong shape.', checks);
  }
  if (!record('plate', parcel.plateId === source.id && parcel.width === source.width &&
      parcel.height === source.height, 'Parcel plate and dimensions match the original.')) {
    return rejection('The parcel belongs to a different plate or plate size.', checks);
  }
  const frames = [];
  const ids = new Set();
  for (const raw of parcel.frames) {
    let frame;
    try { frame = freezeFrame(source, raw?.id, raw); }
    catch { break; }
    if (ids.has(frame.id)) break;
    ids.add(frame.id);
    frames.push(frame);
  }
  if (!record('frames', frames.length === parcel.frames.length,
      `All ${parcel.frames.length} shipped frames are valid, on-plate raw observations with unique IDs.`)) {
    return rejection('A shipped frame is not a valid raw observation or its ID is duplicated.', checks);
  }
  if (!record('budget', parcel.budget >= frames.length,
      `${frames.length} frames carried under a budget of ${parcel.budget}.`)) {
    return rejection('The parcel ships more raw frames than its declared budget.', checks);
  }
  const model = reconstruct(source, frames);
  const markers = [];
  for (const marker of parcel.protected) {
    const inRange = Number.isInteger(marker?.x) && Number.isInteger(marker?.y) &&
      marker.x >= 0 && marker.x < source.width && marker.y >= 0 && marker.y < source.height;
    if (!inRange) { markers.push(marker); continue; }
    if (!model.rows[marker.y][marker.x].every(channel => channel.state === 'confirmed')) {
      markers.push(marker);
    }
  }
  if (!record('protected-markers', markers.length === 0,
      'Every protected pixel has all three channels confirmed by shipped frames.')) {
    return rejection('A protected marker cannot be certified from the shipped raw frames.', checks);
  }
  const claimFailures = [];
  const claimedKeys = new Set();
  for (const claim of parcel.claims) {
    if (!Number.isInteger(claim?.x) || !Number.isInteger(claim?.y) || claim.x < 0 ||
        claim.x >= source.width || claim.y < 0 || claim.y >= source.height ||
        !channels.includes(claim?.channel) || !Number.isInteger(claim.value) ||
        claim.value < 0 || claim.value > 255 || !Array.isArray(claim.sources) || !claim.sources.length) {
      claimFailures.push(claim);
      continue;
    }
    const channel = channelNumber(claim.channel);
    const cell = model.rows[claim.y][claim.x][channel];
    const key = `${claim.x},${claim.y},${claim.channel}`;
    claimedKeys.add(key);
    if (cell.state !== 'confirmed' || cell.value !== claim.value) { claimFailures.push(claim); continue; }
    const expected = new Set(cell.sources.map(s =>
      JSON.stringify([s.frame, s.heading, s.center, s.detector, s.channel, s.value, s.readFrom])));
    const actual = new Set();
    let geometryFailed = false;
    for (const s of claim.sources) {
      let landed;
      try { landed = point(source.width, s.heading, s.center, s.detector, s.channel); }
      catch { geometryFailed = true; break; }
      if (landed.x !== claim.x || landed.y !== claim.y || s.channel !== claim.channel ||
          s.value !== claim.value) { geometryFailed = true; break; }
      actual.add(JSON.stringify([s.frame, s.heading, s.center, s.detector, s.channel, s.value, s.readFrom]));
    }
    if (geometryFailed || actual.size !== expected.size || [...actual].some(item => !expected.has(item))) {
      claimFailures.push(claim);
    }
  }
  const rebuiltKeys = new Set();
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      for (let channel = 0; channel < channels.length; channel += 1) {
        if (model.rows[y][x][channel].state === 'confirmed') {
          rebuiltKeys.add(`${x},${y},${channels[channel]}`);
        }
      }
    }
  }
  const completeSet = [...rebuiltKeys].filter(key => {
    const [x, y] = key.split(',').map(Number);
    return model.rows[y][x].every(channel => channel.state === 'confirmed');
  });
  if (!record('claims', claimFailures.length === 0 &&
      claimedKeys.size === rebuiltKeys.size && [...claimedKeys].every(key => rebuiltKeys.has(key)),
      `${rebuiltKeys.size} channel claims re-derived from raw frames; none omitted or invented.`)) {
    return rejection('A claimed color cannot be re-derived, points at the wrong detector, or hides a source.', checks);
  }
  let maskOk = parcel.mask.length === source.height &&
    parcel.mask.every(row => Array.isArray(row) && row.length === source.width &&
      row.every(state => maskStates.includes(state)));
  if (maskOk) {
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const verified = model.rows[y][x].every(channel => channel.state === 'confirmed');
        if (parcel.mask[y][x] !== (verified ? 'verified' : 'unverified')) { maskOk = false; }
      }
    }
  }
  if (!record('mask', maskOk, 'Verified pixels are exactly the fully confirmed ones.')) {
    return rejection('The mask paints an unverified pixel as verified or hides a proven one.', checks);
  }
  let cropOk = parcel.crop === null;
  if (parcel.crop) {
    const {start, end} = parcel.crop;
    cropOk = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end < source.height &&
      start <= end && model.coverage.slice(start, end + 1).every(row => row.complete);
  }
  if (!record('crop', cropOk, 'The adopted crop only contains continuous complete rows.')) {
    return rejection('The crop includes rows the shipped frames cannot fully prove.', checks);
  }
  let receipt = null;
  if (parcel.receipt) {
    if (!parcel.crop) return rejection('A parcel without a complete crop cannot carry a point receipt.', checks);
    const target = parcel.receipt.target;
    receipt = receive(model, {plateId: parcel.plateId, start: parcel.crop.start, end: parcel.crop.end},
      target, parcel.receipt.entry);
    if (!record('receipt', receipt.state === 'accepted',
        `Independent probe at detector ${parcel.receipt.entry?.detector} ${receipt.state}.`)) {
      return rejection(`Receipt rejected: ${receipt.reason}.`, checks);
    }
  }
  const confirmedChannels = rebuiltKeys.size;
  return {
    state: 'accepted',
    reason: 'Every claimed color and the mask re-derive from the shipped raw frames.',
    checks, accepted: true,
    frameCount: frames.length, budget: parcel.budget,
    confirmedChannels,
    completePixels: completeSet.length / 3,
    totalPixels: source.width * source.height,
    protected: parcel.protected,
    crop: parcel.crop,
    receipt,
  };
}
