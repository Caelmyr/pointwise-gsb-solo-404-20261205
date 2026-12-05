# Slit Weave

Serve this directory with `python3 -m http.server 8000 --bind 127.0.0.1`, then open port 8000. Run the module tests with `node --test --test-reporter=tap`.

The RGB sensor rows have physical offsets −1, 0, and +1. Reversing carriage travel keeps the head orientation. Rotating the head reverses both the row offsets and the order of detector columns. Each captured frame lists the actual carriage row, orientation, detector, and native color readings.

For the Step plate, one forward pass has complete original rows 2–5. After a true head rotation and return scan, rows 1–6 are complete. Adopt any continuous complete range to download its native PNG and per-channel CSV. A matching reading from a different frame remains in the CSV, while conflicting values prevent adoption of the affected rows.

The receipt verifies the first adopted row’s blue reading at original x=0. For the six-row Step plate delivery, use plate ID `step-plate`, head 180°, center 2, detector 3, channel B, value 172. Entering detector 0 gives an actual reading at the other edge even though the other fields match. The local session and JSON file retain the source, actual operations, adoption, and receipt.

Custom plates use six hex digits for every pixel, spaces between pixels and one row per line. An imported raw frame is a JSON object with `plateId`, `heading`, `center`, `readFrom`, and `reading`. The last property is an array of detector columns, each containing an R, G, B triplet with `null` for an unobserved channel.

## Faulted detector campaign

One read-head detector column can distort a whole column intermittently. The fault table is keyed by **physical detector index**, not by original column: rotating the head keeps the head orientation, so the same failing probe lands on the mirrored original column on the return scan. A reading that passed through a faulted probe is quarantined before merging, so it can never confirm a pixel, never conflicts with the good probe, and two reads of the same bad probe are never treated as two independent evidences.

- `src/fault.mjs` builds the fault table, produces genuine faulty exposures (`faultyExpose`), enumerates every physical `(heading, center, detector)` route to a pixel channel, and emits the gap manifest.
- `src/plan.mjs` separates the **geometry rehearsal** (no frames, no colors — only the detector-to-original-point map and predicted clean/fault-only/off-plate cells) from acquisition. `planAcquisition` returns the rated action journal (forward sweep, head turn, return sweep; one extra sweep is allowed only when a clean reachable channel would otherwise stay unsampled — never for fault-only holes) and, when a keep-marker is given, either the largest fully confirmed row range containing that marker or a `gap-only` verdict.
- `src/campaign.mjs` executes the plan with real exposures. A mapping rehearsal alone never supplies colors; the campaign produces actual frames and checks that every channel the rehearsal predicted clean is really confirmed.
- `src/quarantine.mjs` reconstructs under the fault table, attaching the quarantined observations to each cell. Unrepairable channels (whose only routes all read through the bad probe) stay explicit holes; the gap CSV lists each hole with its reason, routes, tainted detectors and whether re-acquisition could ever help.

QC may therefore either spend the one extra sweep or crop the delivery to an evidence region that keeps the specified marker; points that cannot be re-acquired are reported as gaps rather than filled. Changing the faulted detector moves the gap columns (the probe's mirrored column pair), and changing the retained marker can switch the verdict between signable and gap-only. The saved session carries the fault table together with the real frames, so the handover desk reads finished frames and this run's actual detector positions.
