# InvoiceOps comparison · 14 December 2026

[Interactive results](Results.html) · [All 612 decisions](tables/comparison.csv) · [24 changed rows](tables/changes.csv) · [Totals by order](tables/summary.json) · [Original live study](../2026-12-13/Findings.md)

**Two Gemini PDF drafts now require review.** Each appears in both processing orders, so four of 612 final decisions changed. The other 608 decisions, every duplicate link and every proposed payload stayed the same. The current application still uses Luna and requires a person to confirm each registration. Replaying stored responses cost $0 in provider fees.

## Which results apply

| Evidence | Implementation | What it measures |
|---|---|---|
| [December 13 experiment](../2026-12-13/Findings.md) | [Frozen candidate](../2026-12-13/study/reference/baseline-candidate.json) | Recorded readings, extraction accuracy, tokens, time and estimated fees |
| [Historical delivery](../2026-12-13/Delivery.md) | [caecf94](../2026-12-13/reproduction/delivery-snapshot.json) | Nine final decisions changed from the experiment |
| [December 14 replay](tables/comparison.csv) | [1f74867](reproduction/implementation.json) | Four more decisions changed from the historical delivery, 13 in all from the experiment |

The published historical command fails on the reviewed implementation at `public/app.js`. Six other files changed under `src/` — `checks.ts`, `convert.ts`, `duplicates.ts`, `pipeline.ts`, `registration.ts` and `review.ts`. This reproduces Finding B. All 713 archived evidence checksums passed on both versions. The historical source manifest matched 30/30 files at `caecf94` and 23/30 at `1f74867`. The new manifest matches 30/30 at `1f74867`. The instructions here supersede the unqualified command in the [archived methods](../2026-12-13/Methods.md). All December 13 reports, tables, code, hashes and labels remain byte-for-byte historical records. Their references to “delivery” mean `caecf94`.

## Reproduce from this delivery

From the project root in a clean ZIP or checkout, use Node.js 22.18+ and Python 3.9+ with assertions enabled. The reviewed application source is `1f748674fbecc98db29dce7f7af10aa638d724c6`. The evidence-only commit retains those same 30 files. Install dependencies once. Installation may require registry access.

```sh
npm ci
python3 -B docs/evidence/2026-12-14/reproduction/regenerate.py
```

The second command runs offline. It needs neither Git history nor a running service. It checks the original 22 study tables, four historical delivery tables, six current result files and all 612 dashboard records. Look for “All published and current tables verified.” To save a fresh copy, append `--export replay-output` using a directory that does not yet exist. The default uses temporary directories only.

## Reproduce the historical delivery

The command above already runs the original program unchanged against its matching sources. To run **only** that program, extract the [matching source ZIP](https://github.com/Najmul-Kabir-Joy/invoiceops/archive/caecf94015a62714d137d309df22d6a13f0cf0b7.zip) at `caecf94015a62714d137d309df22d6a13f0cf0b7` into a separate directory. In **that** project root run

```sh
npm ci
python3 -B docs/evidence/2026-12-13/reproduction/regenerate.py
```

Expect 612 comparisons and nine differences from the frozen candidate. If either runner rejects a file, restore the matching delivery. Keep the published hashes intact.

## Decisions by version

The independent review's Section 7.3 uses the **nominal order** for its incorrect-ready counts. In that order the count fell from **four to two**. Gemini's two incorrect unit proposals fell to zero, while both Qwen description errors remained. Luna matched 12/12 original-file decisions on both versions in each order. The [summary by reader and order](tables/summary.json) reports those counts separately from the totals below.

Each row pairs one reader, input mode, pass, order and source. The 306 observations include 11 failed readings. We replayed each order once, with 01 or 07 first. The repeated readings cover 12 files, 11 distinct invoices and 13 pages. They cannot estimate a population error rate.

| Version and order | Ready | Held | Duplicate | Failed | Unsafe among ready |
|---|---:|---:|---:|---:|---:|
| caecf94, 01 first | 142 | 137 | 16 | 11 | 4 |
| 1f74867, 01 first | 140 | 139 | 16 | 11 | 2 |
| caecf94, 07 first | 142 | 137 | 16 | 11 | 6 |
| 1f74867, 07 first | 140 | 139 | 16 | 11 | 4 |
| caecf94, both | 284 | 274 | 32 | 22 | 10 |
| 1f74867, both | 280 | 278 | 32 | 22 | 6 |

**What changed.** The [unit check](../../../src/checks.ts#L61) requires review when a default unit accompanies quantity or unit-price evidence. Both Gemini native PDF responses omitted every unit. Conversion still fills 式. On [02, job 56](../2026-12-13/reproduction/records/56.json), 26 defaults were wrong. On [03, job 32](../2026-12-13/reproduction/records/32.json), three of four were wrong. The remaining lump sum keeps its informational default. The new check held both drafts in each order. This blocks those 29 discrepancies without correcting the readings. On 20 YomiToku rows for the same files the issue codes changed but the drafts were already held. The other 588 rows had identical issue codes.

**What remains unsafe.** A ready proposal counts as unsafe if the reference expects another status, a critical check disagrees or the normalized accounting payload differs. No new unsafe proposal appeared. Six remain under the original scoring rule.

- Four rows repeat one Qwen error on 01. [Standard](../2026-12-13/reproduction/records/81.json) and [enlarged](../2026-12-13/reproduction/records/77.json) readings used 棚包・輸送費 in place of 梱包・輸送費 in both orders.
- Two rows are Gemini image readings of 01 in the 07-first order ([standard](../2026-12-13/reproduction/records/86.json) and [enlarged](../2026-12-13/reproduction/records/75.json)). The frozen sequence expects a duplicate, but these incomplete groups have no reading of 07. Their payloads match. The same missing or failed peer affects Qwen's reverse rows, counted once each. No [complete pair check](tables/duplicate-orders.csv) made both copies ready in 200 cases. No registration took place.

**Saved list versus final check.** The historical replay scores a fresh check after peers arrive. In a separate intake test on `caecf94`, Luna’s enlarged [07](../2026-12-13/reproduction/records/292.json) stayed ready in storage after [01](../2026-12-13/reproduction/records/79.json) arrived with a misread number, yet the final check held it. On `1f74867` the saved list agreed with the final check in 612/612 cases. This explains why five stored statuses differ across versions while only four final decisions differ. The CSV separates `previous_saved` and `current_saved` from `previous` and `current`.

**Limits of the unit and duplicate checks.** The saved readings do not simulate editing a preferred copy’s identity after intake. An exact duplicate can remain stale after such an edit. A line missing quantity, unit and unit price together can still resemble a legitimate lump sum. These separate review findings remain outside the replay and require operator attention.

## Reader and verification choices

Luna on the original files still yields seven ready, four held (04, 08, 09, 10) and one duplicate in either order. The first eligible copy takes precedence. The table below uses matched first-pass images, 01 first. Fees and serial times use recorded requests. Review minutes are unknown.

| Strategy | Secondary reads | Ready | Unsafe ready | Unnecessary holds | Median | USD for 12 |
|---|---:|---:|---:|---:|---:|---:|
| Luna | 0 | 6 | 0 | 0 | 4.13 s | 0.0088 |
| Terra | 0 | 7 | 0 | 0 | 5.49 s | 0.0707 |
| Luna and Terra on all files | 12 | 6 | 0 | 0 | 10.03 s | 0.0795 |
| Luna with selective Terra | 7 | 6 | 0 | 0 | 7.70 s | 0.0463 |

All [244 strategy summaries](tables/strategies.csv), [2,576 routing rows](tables/route-detail.csv) and [200 duplicate-order checks](tables/duplicate-orders.csv) reproduced the previous values. The changed Gemini PDF cases lacked a complete group. The YomiToku cases stayed held. A verifier could add a hold but could not release one. Luna lost one eligible file because the supplier error on 02 required a hold. The study counts a hold as unnecessary only when the primary data are correct. Neither policy resolved that error.

Keep the current supervised pilot. Test Terra next on unseen originals. On the first matched image pass Terra matched 458/462 literal and 462/462 normalized fields. Sol matched 462/462 on both measures. Terra cost about 51% less than Sol and reached the same decisions. Only Luna was tested live with the original-file reread workflow. The [historical dashboard](../2026-12-13/Results.html), [document processing results](../2026-12-13/tables/resolution.csv), [costs](../2026-12-13/tables/coverage.csv) and [monthly projections](../2026-12-13/tables/monthly-from-live.csv) retain their original scope. No cost, latency or model accuracy was remeasured.

## Independent checks and limits

1. The [runner](reproduction/regenerate.py) verifies the [historical inventory](../2026-12-13/SHA256SUMS), [new inventory](SHA256SUMS), both delivery manifests, 12 source hashes and the [frozen reference](../2026-12-13/study/reference/frozen.json). Its SHA-256 is `23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824`. The historical build combines 23 identical files with [seven archived source versions](reproduction/caecf94/) in a temporary directory. Each staged source must match its own manifest.
2. The original scorer replays stored first responses with the pinned code for each build. A separate [intake check](reproduction/check-intake.mjs) reconstructs groups from the schedule and saved responses. It processes original file bytes through each build's intake and an in-memory SQLite store, with saved replies, a local supplier and tax snapshot, and an empty ledger. It checks source identities, job numbers, order-dependent labels, final status, readings, payloads, critical agreement, issues and duplicate links. It excludes the informational PDF text-layer message added at intake. The two paths share application rules. This cross-check tests reconstruction and consistency.
3. Keys must be unique and complete. The runner compares both builds against the original job and score data, checks the dashboard against regenerated rows and rejects mismatches. Numeric fields in historical and strategy tables allow the original 1e-12 floating-point tolerance. The current paired CSVs and summary require identical bytes.

The [reference review](../2026-12-13/study/Reference-review.md) was independent across AI models. No human verified the labels. The target of the handwritten change on 08 remains unresolved. The ¥1 discrepancy on 09 has no established cause. Gemini and Qwen coverage was incomplete. The archived Qwen interruption and conditional second look remain outside first-response scoring. This replay cannot establish live extraction quality on new invoices, actual staff time or incorrect registrations.
