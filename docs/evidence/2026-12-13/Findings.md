# InvoiceOps controlled evaluation
13 December 2026 · 12 invoices · 13 pages · independently cross-model-reviewed, not human-verified

[Explore the results](Results.html) · [All physical attempts](tables/attempts.csv) · [Reproduction and definitions](Methods.md)

**Decision for this release.** Keep Luna and human confirmation in the supplied build. Its original-file workflow got all 12 decisions right. For a supervised production pilot I would test a single **Terra** reader first on human-verified originals. The initial study favored Sol when literal fidelity came first. For accounting, Terra gave the same normalized values and ready payloads at approximately half the first-pass fee. Sol remains the alternative when literal preservation or note fidelity is decisive. [Decision analysis and current-build replay](Delivery.md)

**How to read the tables.** This report preserves the measured study and its original offline comparisons. The new [delivery decisions](delivery/comparison.csv) and [strategy replay](delivery/strategies.csv) use the same saved readings with the later implementation. Neither exercise posted invoices. The employer's [originals](../../../invoices/) and the [frozen review](study/Reference-review.md) are included. The earlier [460-field comparison](../model-comparison.md) uses a different denominator.

## What the experiment cost

**$2.705502** in estimated hosted fees from reported usage. The amount charged on provider statements has not been checked. Three Google requests returned no usage. The guard reserved $0.35328 for them. The priced amount plus that allowance is $3.058782. The more conservative budget calculation, which also allows for cache pricing, reached $4.416134 of $15. No jobs remain active.

**$49.38 is a forecast for 1,000 invoices of one page each.** On the first matched 13 pages the Luna reads cost $0.008827855 and Astra cost $0.633118. Combined they represent $0.641945855. Dividing by 13 and multiplying by 1,000 gives $49.38. Those reads are already included once in the experiment total. Pairing them offline incurred no further charge. Across every input and repeat, the two models together account for approximately $1.94.

### Actual attempts and reported tokens

| Reader | Attempts | Valid responses | Known input | Known output | Estimated API fees |
| --- | --- | --- | --- | --- | --- |
| Luna | 65 | 65 | 253,644 | 47,478 | $0.038366 |
| Terra | 52 | 52 | 208,520 | 23,844 | $0.223283 |
| Sol | 52 | 52 | 214,552 | 22,919 | $0.470491 |
| Astra | 52 | 52 | 208,520 | 17,469 | $1.897346 |
| Qwen3-VL 4B | 25 | 16 | 80,314 | 99,082 | $0.000000 |
| Gemini Flash | 10 | 7 | 10,626 | 18,146 | $0.076017 |
| YomiToku + mapper | 56 | 56 | — | — | $0.000000 |


231 of 284 hosted attempts and 81 of 104 local jobs were started. All 221 OpenAI calls succeeded. Flash returned seven readings and three [HTTP 503 service errors](https://aistudio.google.com/docs/troubleshooting). The other 42 Flash inputs were withheld. Eleven possible baseline second looks were never triggered. Qwen supplied 16 usable responses in 24 completed attempts. Two requests timed out and six hit the output limit. Job 222 was interrupted at the user's request, counted against the cap and excluded from quality analysis. The final 23 Qwen jobs were skipped. Local API fees exclude hardware, power, licensing and staff time. See [coverage](tables/coverage.csv).

## Confirmed safety findings

Reproduce all observations below with the single offline command in [Methods](Methods.md). The source line numbers below refer to the experiment snapshot. The corresponding files are preserved as [text for offline replay](reproduction/historical/). A ready result still requires human confirmation. No trial invoices were registered. Actual incorrect registrations remain unmeasured.

1. **Native Gemini PDF readings led to ready proposals with incorrect units.** Both returned native PDFs, 02 and 03, omitted every printed unit. The fallback in `src/convert.ts:109–116` inserted 式. It is informational in `src/checks.ts:358–359`. This left 26 incorrect units on 02 and three on 03. Both payloads reached ready and passed offline shape and business checks, despite 145/145 correct critical printed cells. Standard images of both invoices retained the right units. See [payload audit](tables/payload-audit.csv) and records [56](reproduction/records/56.json) and [32](reproduction/records/32.json), line 1. Test a review requirement for unsupported unit defaults before any switch. Two successes and one service error on native PDFs cannot establish a general Gemini error rate.
2. **Qwen changed a Japanese description on 01.** It returned 棚包・輸送費 for 梱包・輸送費 on both image sizes. The error survived conversion and checks at `src/pipeline.ts:336–362`. One of five ready standard proposals was unsafe, or 1/12 overall. The mock checks would have accepted it. Selective verification skipped this one-page text PDF. See [81](reproduction/records/81.json) and [77](reproduction/records/77.json), line 1. Test description fidelity against the text layer on unseen inputs before relying on this escalation rule.
3. **Larger inputs disrupted duplicate recognition.** Luna misread the number on 01 and the registration identifier on 05. With 01 first, both 01 and 07 were held. With 07 first it was ready and 01 was held. The duplicate rule in `src/duplicates.ts:42–66` relies on the extracted identifiers. The original-file control linked the pair correctly in both orders. The delivery replay holds both enlarged copies in either order. Keep ambiguous cases under review. See [both intake orders](tables/duplicate-orders.csv) and [79](reproduction/records/79.json), line 1.
4. **Luna detected both marked documents but missed the meaning on 08.** The original workflow held both. The receipt on 04 was split into three correct fragments. On 08 the reader missed 至急 and suggested changing a bank number. Leave handwritten changes for a person under `src/checks.ts:235–250`. See [handwriting evidence](tables/note-readings.csv).

## Extraction measured on the first pass

The control used original files and the earlier workflow. Every other complete row used identical standard images. Raw matches preserve printed representation. Folded matches ignore Unicode width and spacing. Critical printed cells exclude units and descriptions. The separate payload check includes them. Failures earn zero matches. Counts in the last two columns show the expected mark strings and the correct rows.

| Reader | Raw /462 | Folded /462 | Critical /354 | Nonblank /392 | Marks /3 | Rows /54 |
| --- | --- | --- | --- | --- | --- | --- |
| Control · Luna | 458 | 462 (100.00%) | 354 (100.00%) | 392 | 0 | 54 |
| Luna | 454 | 459 (99.35%) | 351 (99.15%) | 389 | 0 | 54 |
| Terra | 458 | 462 (100.00%) | 354 (100.00%) | 392 | 3 | 54 |
| Sol | 462 | 462 (100.00%) | 354 (100.00%) | 392 | 3 | 54 |
| Astra | 459 | 462 (100.00%) | 354 (100.00%) | 392 | 3 | 54 |
| Qwen3-VL 4B | 343 | 347 (75.11%) | 262 (74.01%) | 290 | 0 | 42 |
| YomiToku + mapper | 302 | 325 (70.35%) | 276 (77.97%) | 282 | 0 | 11 |


Sol got every printed cell exactly right in all three standard passes. Astra and Terra matched all folded cells across passes. Luna's folded scores were 459, 462 and 461. The first and third passes misread 02’s registration number. The checks held it. Standard Luna's other two first-pass differences were amount formatting on 04. The original control got 462/462 folded cells, all 354 critical cells and seven correct ready payloads. Replaying the original files yielded seven ready, four held and one duplicate in each direction. The control used the available pinned app snapshot. The later revision received a separate offline replay. No new live calls were made on it. See [accuracy](tables/accuracy.csv), [discrepancies](tables/discrepancies.csv) and [operational decisions](tables/operational-control.csv).

**Gemini is incomplete.** The three successful standard readings on 01–03 got 234/234 folded cells. Including the failed 11 gives 234/257 on the four attempted standard invoices. No Gemini handwriting inputs completed. No Gemini strategy is ranked or projected from that subset.

**YomiToku recognized more than the mapper assigned.** All 392 nonblank strings appeared somewhere in the normalized OCR text for their source. Repeated short values can match incidentally. This is an optimistic substring check. Just 282 were assigned to the correct fields. The generic mapper made zero ready. A separate mapping study would be necessary to judge a stronger OCR pipeline. See [OCR evidence](tables/ocr-recognition.csv).

### Japanese handwriting

The three reference marks are the receipt on 04 and two annotations on 08. Terra, Sol and Astra returned all three exact note strings in the first pass. Sol and Astra repeated this in all three passes. Terra omitted the arrow once. In their first passes all three tentatively linked the change to the payment date. The affected field is unknown. There is no credit for guessing it. Qwen mixed the printed number into the amendment, missed urgency, and failed to return 04 on the standard pass. YomiToku’s raw text contained the receipt and urgency but the mapper identified no marks. No amendment was applied. Free-text assessments are exploratory AI judgments, with no human interpretation score. [Notes](tables/note-readings.csv) · [Assessment](tables/note-assessment.csv) · [Join key](tables/note-key.csv)

### Dense table and request time by source type

These are medians in seconds on the first standard pass, with elapsed time for failures included. 02 is the only two-page invoice. Its continuation has three rows. All four GPT readers, Qwen and Flash matched its 26 rows. Luna’s identifier error occurred outside the table. A single example provides no evidence on longer invoices. See [page breakdown](tables/dense.csv) and [latency ranges](tables/latency.csv).

| Reader | One-page text PDF (2) | One-page scan (8) | Scan PDF (1) | Two-page PDF (1) |
| --- | --- | --- | --- | --- |
| Control · Luna | 6.20 | 3.88 | 12.86 | 11.29 |
| Luna | 3.78 | 4.37 | 3.34 | 8.12 |
| Terra | 5.56 | 5.49 | 4.01 | 17.78 |
| Sol | 5.97 | 5.32 | 4.49 | 14.51 |
| Astra | 5.23 | 5.01 | 4.08 | 14.23 |
| Qwen3-VL 4B | 288.46 | 216.84 | 204.94 | 243.71 |
| YomiToku + mapper | 4.75 | 4.22 | 4.79 | 11.34 |


### Native PDFs and larger images

Four matched PDFs contain five pages and 257 printed cells. Three files have vector text. Four pages were re-rendered at 150 and 300 dpi. The scan PDF and eight scan files were interpolated at double width and height. Enlarging a scan does not recover missing strokes. Figures below use only the four PDFs, ordered as native / standard PNG / larger PNG. YomiToku internally rasterizes its PDFs. Qwen only received images. [Source pairs](tables/resolution.csv)

| Reader | Folded hits /257 | Fees for the four files | Total request seconds |
| --- | --- | --- | --- |
| Luna | 257 / 256 / 256 | $0.00159 / $0.00337 / $0.00360 | 20.9 / 19.0 / 20.2 |
| Terra | 257 / 257 / 257 | $0.01552 / $0.02946 / $0.03239 | 31.9 / 32.9 / 32.7 |
| Sol | 257 / 257 / 257 | $0.03737 / $0.05878 / $0.06595 | 35.0 / 30.9 / 30.7 |
| Astra | 257 / 257 / 257 | $0.16703 / $0.25327 / $0.26984 | 32.1 / 28.8 / 28.0 |
| YomiToku + mapper | 227 / 227 / 227 | $0.00000 / $0.00000 / $0.00000 | 26.0 / 25.6 / 28.3 |


Native GPT input was cheaper on these PDFs. No GPT reader gained a folded field over native files by enlarging them. Across all 12 sources the larger images raised Luna’s exact mark count from zero to two but it still misread the amendment. Sol kept 462/462 raw matches. YomiToku mapping improved from 325 to 328 folded cells. These results do not support enlarging every input.

## Verification evaluated by replay

The frozen policies compare independent readings and retain the primary values. A disagreement may veto readiness. A second reader cannot release a hold. Counts below use 01 before 07. “Lost” includes genuine catches and failures. “Needless” counts correct ready-eligible data sent to a hold. “Unsafe” counts wrong proposals marked ready. Every ready invoice still requires a person. [All routes](tables/route-detail.csv) · [Complete strategies](tables/strategies.csv) · [Pairwise outcomes](tables/verification.csv)

| Primary + all or → selective | Extra reads | Ready | Held | Duplicate | Failed | Unsafe | Needless | Lost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Control · Luna | 1 | 7 | 4 | 1 | 0 | 0 | 0 | 0 |
| Luna | 0 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Terra | 0 | 7 | 4 | 1 | 0 | 0 | 0 | 0 |
| Sol | 0 | 7 | 4 | 1 | 0 | 0 | 0 | 0 |
| Astra | 0 | 7 | 4 | 1 | 0 | 0 | 0 | 0 |
| Qwen3-VL 4B | 0 | 5 | 3 | 0 | 4 | 1 | 0 | 2 |
| YomiToku + mapper | 0 | 0 | 11 | 1 | 0 | 0 | 0 | 7 |
| Luna + Terra | 12 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Luna → Terra | 7 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Luna + Sol | 12 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Luna → Sol | 7 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Luna + Astra | 12 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Luna → Astra | 7 | 6 | 5 | 1 | 0 | 0 | 0 | 1 |
| Sol + Qwen3-VL 4B | 12 | 4 | 7 | 1 | 0 | 0 | 3 | 3 |
| Qwen3-VL 4B → Sol | 6 | 5 | 3 | 0 | 4 | 1 | 0 | 2 |


No GPT-only pair prevented an unsafe ready proposal. Luna → Sol used seven secondary calls instead of twelve and saved about 43% of the total paired API cost, but still produced six ready. Sol alone had seven ready and zero unsafe. Adding Qwen to Sol blocked three correct proposals. Qwen → Sol left the erroneous description untouched. Blindly requiring YomiToku agreement with Sol would have blocked all seven. These findings apply to the locked verification rules.

**Human effort** was observed only through workflow counts. The original 12 decisions would require seven personal confirmations, four hold reviews and one duplicate disposition. There were no reviewer sessions, so time, corrections, residual errors and labor cost remain unknown. The planned Flash timing study could not be assembled. A [separate optional timing exercise](review/Review.html) uses Luna and Sol with reader names hidden. Its 36 tasks are excluded from these results. [Review workload](tables/review-burden.csv)

## Measured tokens and derived fees

Known token counts include reasoning where billed. Qwen’s standard counts omit the timeout without usage. YomiToku has no language token meter. Time for combined strategies is a serial estimate from actual requests. The original workflow used 13 calls over 12 documents, with one second look on 09 costing $0.000667425 for 3,492 input and 462 output tokens. It confirmed the same amounts and retained the hold. The workflow took 74.426 seconds in total, including 71.127 seconds of requests. No failed input was retried. Independent repetitions were scheduled in advance. [Usage](tables/usage.csv) · [Ledger](tables/attempts.csv)

| Configuration | Input | Output | Median s | Extra fee | Total fees | Per page | Per invoice |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Control · Luna | 45,124 | 9,094 | 4.56 | $0.000667 | $0.008607 | $0.000662 | $0.000717 |
| Luna | 48,403 | 9,004 | 4.13 | $0.000000 | $0.008828 | $0.000679 | $0.000736 |
| Terra | 48,403 | 5,638 | 5.49 | $0.000000 | $0.070699 | $0.005438 | $0.005892 |
| Sol | 49,795 | 5,173 | 5.37 | $0.000000 | $0.144526 | $0.011117 | $0.012044 |
| Astra | 48,403 | 3,930 | 5.01 | $0.000000 | $0.633118 | $0.048701 | $0.052760 |
| Qwen3-VL 4B | 39,663 | 49,763 | 216.84 | $0.000000 | $0.000000 | $0.000000 | $0.000000 |
| YomiToku + mapper | — | — | 4.48 | $0.000000 | $0.000000 | $0.000000 | $0.000000 |
| Luna + Terra | 96,806 | 14,642 | 10.03 | $0.070699 | $0.079527 | $0.006117 | $0.006627 |
| Luna → Terra | 76,215 | 11,651 | 7.70 | $0.037503 | $0.046331 | $0.003564 | $0.003861 |
| Luna + Sol | 98,198 | 14,177 | 9.73 | $0.144526 | $0.153353 | $0.011796 | $0.012779 |
| Luna → Sol | 77,027 | 11,483 | 7.98 | $0.077863 | $0.086691 | $0.006669 | $0.007224 |
| Luna + Astra | 96,806 | 12,934 | 9.42 | $0.633118 | $0.641946 | $0.049380 | $0.053495 |
| Luna → Astra | 76,215 | 10,781 | 7.42 | $0.344468 | $0.353296 | $0.027177 | $0.029441 |
| Sol + Qwen3-VL 4B | 89,458 | 54,936 | 223.22 | $0.000000 | $0.144526 | $0.011117 | $0.012044 |
| Qwen3-VL 4B → Sol | 66,678 | 52,697 | 220.47 | $0.081031 | $0.081031 | $0.006233 | $0.006753 |


## Forecast only · 1,000 invoices per month

Multiply measured first-pass fees per source page by the projected page count. This assumes the same document mix, cache behavior and escalation ratio. Fixed overhead scales with pages in this simple calculation. There were no 3-, 5- or 10-page trials. These are planning estimates, with no labor or local infrastructure costs. The original control includes its triggered reread. The other single-reader estimates exclude any additional rereads. [Forecasts and 5% retry sensitivity](tables/monthly-from-live.csv) · [No-cache sensitivity](tables/usage.csv)

| Estimated API fees | 1 page each | 3 pages each | 5 pages each | 10 pages each |
| --- | --- | --- | --- | --- |
| Control · Luna | $0.66 | $1.99 | $3.31 | $6.62 |
| Luna | $0.68 | $2.04 | $3.40 | $6.79 |
| Terra | $5.44 | $16.32 | $27.19 | $54.38 |
| Sol | $11.12 | $33.35 | $55.59 | $111.17 |
| Astra | $48.70 | $146.10 | $243.51 | $487.01 |
| Qwen3-VL 4B | $0.00 | $0.00 | $0.00 | $0.00 |
| YomiToku + mapper | $0.00 | $0.00 | $0.00 | $0.00 |
| Luna + Terra | $6.12 | $18.35 | $30.59 | $61.17 |
| Luna → Terra | $3.56 | $10.69 | $17.82 | $35.64 |
| Luna + Sol | $11.80 | $35.39 | $58.98 | $117.96 |
| Luna → Sol | $6.67 | $20.01 | $33.34 | $66.69 |
| Luna + Astra | $49.38 | $148.14 | $246.90 | $493.80 |
| Luna → Astra | $27.18 | $81.53 | $135.88 | $271.77 |
| Sol + Qwen3-VL 4B | $11.12 | $33.35 | $55.59 | $111.17 |
| Qwen3-VL 4B → Sol | $6.23 | $18.70 | $31.17 | $62.33 |


**Gemini planning assumption only.** The pre-run standard estimates at December prices were $9.75, $22.35, $34.95, $66.45 respectively. They are based on the frozen token assumptions. No full-sample Flash estimate is available.

**Limits.** One duplicate pair reduces document diversity. One dense example, two annotated documents and no long invoices cannot establish rare-event safety or reviewer productivity. Repeat reads use the same originals. A different Qwen size, OCR mapper, hardware configuration or verification policy could give different results. Keep the stable system unchanged pending a larger independent human review.
