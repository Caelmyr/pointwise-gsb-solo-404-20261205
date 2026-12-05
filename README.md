# Slit Weave

Serve this directory with `python3 -m http.server 8000 --bind 127.0.0.1`, then open port 8000. Run the module tests with `node --test --test-reporter=tap`.

The RGB sensor rows have physical offsets −1, 0, and +1. Reversing carriage travel keeps the head orientation. Rotating the head reverses both the row offsets and the order of detector columns. Each captured frame lists the actual carriage row, orientation, detector, and native color readings.

For the Step plate, one forward pass has complete original rows 2–5. After a true head rotation and return scan, rows 1–6 are complete. Adopt any continuous complete range to download its native PNG and per-channel CSV. A matching reading from a different frame remains in the CSV, while conflicting values prevent adoption of the affected rows.

The receipt verifies the first adopted row’s blue reading at original x=0. For the six-row Step plate delivery, use plate ID `step-plate`, head 180°, center 2, detector 3, channel B, value 172. Entering detector 0 gives an actual reading at the other edge even though the other fields match. The local session and JSON file retain the source, actual operations, adoption, and receipt.

Custom plates use six hex digits for every pixel, spaces between pixels and one row per line. An imported raw frame is a JSON object with `plateId`, `heading`, `center`, `readFrom`, and `reading`. The last property is an array of detector columns, each containing an R, G, B triplet with `null` for an unobserved channel.

## Compact evidence parcel

A device that only accepts a few raw frames cannot trust a PNG by itself. The parcel bench plans which raw frames to ship, packages them, and lets the receiver re-run reconstruction from those frames alone.

- **Frame budget** is the hard cap on carried frames. **Protected markers** are written as rows (`r1`), columns (`c0`), or explicit points (`2:3`); every protected pixel must have all three channels confirmed without a conflict, or the plan is infeasible and the missing channels are named.
- The planner first guarantees the markers, then spends the remaining budget on the maximum fully-verified pixel count, then the longest continuous complete crop. With up to 16 candidate frames the search is exact (branch and bound); larger scans use a recorded greedy search.
- The returned plan states the new maximum verifiable range and the actual sacrifice: dropped frame IDs, lost complete rows, lost confirmed channels, and every unverified or partial pixel with the channels it lacks.
- `buildParcel` writes a version-1 JSON object containing only the selected raw frames, per-channel claims with every raw source (frame, pose, detector, origin), a verified/unverified mask, the crop, and an optional independent receipt. The original plate pixels are never included.
- `verifyParcel` re-derives every claim from the shipped frames against the named plate: frame validity and unique IDs, the budget, protected markers, claim values and detector geometry, the mask, the crop, and any receipt. A frame that cannot be re-derived, a mask that paints an unproven pixel, an over-budget frame count, or a same-color probe at the wrong detector all reject the parcel. Rejection only needs the parcel file plus the original plate definition; the PNG is never consulted.
- The mask PNG paints only fully verified pixels; every unverified pixel is fully transparent rather than filled with a guessed color.

