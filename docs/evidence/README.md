# Evidence guide · December 14, 2026

## Verify the submission offline

Use the [verifier for the current interface](2026-12-14-navbar/README.md#verify-this-delivery) from the root of this checkout or ZIP. You need Node.js 22.18+ and Python 3.9+. Install the locked dependencies once. Only installation may require network access.

```sh
npm ci
python3 -B docs/evidence/2026-12-14-navbar/regenerate.py
```

Expect **All published and current tables verified.** To keep the results, append `--export replay-output` to the Python command and choose a path that does not exist. Verification needs no Git, model key or running service. It uses recorded responses and makes no registrations.

## Which results apply?

| Record | What it measures |
| --- | --- |
| [December 13 live study](2026-12-13/Findings.md) | Extraction results, latency and estimated fees on 12 files representing 11 invoices and 13 pages. See [methods](2026-12-13/Methods.md) for scoring. |
| [Historical delivery](2026-12-13/Delivery.md) | Decisions after replaying the readings through the checks at `caecf94`. |
| [December 14 comparison](2026-12-14/README.md) | Decisions under `caecf94` and `1f74867`. Open the [dashboard](2026-12-14/Results.html) locally or inspect the [paired CSV](2026-12-14/tables/comparison.csv). |
| [Current screens](2026-12-14-navbar/README.md) | The verifier checks the 27 unchanged files and three new screen files, then restores each earlier version in a temporary directory for replay. |

**Correction for this ZIP.** Dates and source references in the archived reports are fixed. The December 13 instructions require the sources at `caecf94`. The December 14 instructions in the report and dashboard require the screens at `1f74867`. Both older commands reject the updated interface by design. Use the command above to run both replays with their original checks intact.

### How to read the comparison

The 612 rows represent 306 outcomes in two arrival orders. Issue lists changed on 24 rows. Four final decisions changed because two Gemini PDF readings omitted units and each appeared in both orders. No proposed payload changed. Five saved statuses changed because one earlier list entry also lagged behind its final check.

Under the study’s definition, unsafe ready proposals fell from ten to six. Four rows repeat a Qwen description error. Two Gemini rows lack the other copy needed for the expected duplicate decision. None of the 200 complete pairs produced two ready copies. The [analysis](2026-12-14/README.md#decisions-by-version) explains why these results cannot establish an error rate for real postings.

The [reference review](2026-12-13/study/Reference-review.md) used AI without independent human verification. The 462 printed fields and three handwritten notes are scored separately. The intended change on 08 and the cause of the ¥1 discrepancy on 09 remain unresolved. Gemini and Qwen coverage is incomplete. The [image inventory](2026-12-13/study/matched/manifest.json) preserves hashes for derived images. Those images and the duplicate review packet are omitted. The [frozen reference](2026-12-13/study/reference/frozen.json) also names `provenance/Reviewed-draft.pdf` by hash. That file is absent, and its relationship to the packet is unverified. Replay cannot recreate the original model calls, verify the omitted bytes or measure staff time.

## December 11 recount

The [corrected early comparison](model-comparison.md) uses 460 printed fields. The old 472-field score included note counts and missed wrong transcriptions. The recount reads the stored comparisons and extracts note text from hold messages. Earlier statements about the handwriting on 08 reflect an interpretation that the later review could not confirm. Run this separately from the project root.

```sh
node --disable-warning=ExperimentalWarning tools/evidence-legacy-recount.ts docs/evidence/evidence-run-*.json
```

The separate `npm run evidence` utility sends live requests that may incur charges. Its `--register` option writes to accounting. Use it only with explicit approval, a defined budget and a dedicated mock ledger.
