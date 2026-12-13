# What the delivered build did with the saved readings

[Study report](Findings.md) · [Dashboard](Results.html) · [Reproduction](Methods.md) · [All paired decisions](delivery/comparison.csv) · [Strategies](delivery/strategies.csv) · [Every routing decision](delivery/route-detail.csv) · [Duplicate order](delivery/duplicate-orders.csv)

**Keep the single-reader workflow and personal confirmation.** Luna remains configured in the delivered app. Terra is my preferred reader for a supervised production pilot, subject to a fresh comparison of original documents and actual corrections. None of these experiments justifies unattended posting.

## Separating the two builds

The 13 December live comparison preceded the final implementation. Fifteen of the 30 files in the [earlier inventory](study/reference/baseline-candidate.json) differ in the [delivered inventory](reproduction/delivery-snapshot.json). Changes include conversion, signed amounts, duplicate handling and provider request handling. The submission and README are outside this inventory. Each application source file in the delivery matches the previously verified release.

The replay loads the saved primary readings into new in-memory SQLite stores and uses the delivered conversion, PDF checks, supplier matching and duplicate rules. It checks each invoice again after all available peers arrive. The commercial API calls, timings and token counts belong to the earlier trial. The replay does not invoke extraction, the current second-look prompt or registration. The earlier control made one reread of 09 that left its decision and payload unchanged. A new live run could have produced different readings.

## Results of the replay

There were 306 recorded document readings including completed failures, scored in two intake orders for 612 comparisons. They cover 12 distinct sources. The two copies of the same business invoice are correlated. No payload content changed. Nine status decisions changed.

| Input and condition | Earlier outcome | Delivery replay | Count |
|---|---|---|---:|
| YomiToku with mapper, three standard passes and one enlarged pass, both orders | Second copy duplicate | Both held as conflicting copies | 8 |
| Luna enlarged, 07 before 01 | 07 ready and 01 held | Both held on similar details after the invoice number was misread | 1 |
| Other paired decisions | Various | Same status | 603 |

The Luna original control kept seven ready, four held and one duplicate in either order. Each duplicate correctly points to the first copy. Ordinary image reads with Terra, Sol and Astra matched all 12 decisions across all three repetitions. Under the first standard image pass, YomiToku's earlier 11 holds and one duplicate become 12 holds in the delivery. The [duplicate rules](../../../src/duplicates.ts) at lines 70–116 compare conflicting copies. With a clean text match the first copy wins. A separate [transactional reservation](../../../src/db.ts) at lines 350–390 prevents another send using the same retained identity. The read-only study does not exercise that send path. The [tests](../../../test/approval.test.ts) cover competing submissions.

Four wrong proposals remained ready among the 306 observations. They came from only three sources. Qwen changed a description on both sizes of 01. The two returned Gemini PDF readings omitted 30 units on 02 and 03. The [conversion rule](../../../src/convert.ts) at lines 119–120 filled 式 and the [check](../../../src/checks.ts) at lines 390–391 reported the default as information. This left 29 units wrong, even though both invoices matched every critical printed field. A ready proposal is a review risk. No actual booking was made. Do not use the pooled observations as a production error rate.

## Decision criteria and costs

| Candidate | Decision and evidence |
|---|---|
| **GPT-6 Luna** | Retain the original-file pilot. It gave all expected decisions for $0.00861 including the reread. On standard images it misread 02’s registration number in two of three passes. On 08 it missed urgency and misinterpreted the amendment. |
| **GPT-6.1 Terra** | Prefer for a supervised production trial. Across three image passes it matched 458/462 raw, 462/462 normalized and 354/354 critical cells each time. It got 8/9 exact note strings across repetitions, missing an arrow once. First-pass costs were $0.07070 versus $0.14453 for Sol, a 51.1% saving. No advantage in review time has been demonstrated. |
| **GPT-6.2 Sol** | Best literal preservation, with all printed cells and all three note strings on every standard pass. Its 5.37 s median was slightly faster than Terra’s 5.49 s. The four extra literal matches did not improve a decision. Prefer Sol if faithfully reproducing typography or annotations justifies the cost. |
| **GPT-6.3 Astra** | 459/462 raw and 462/462 normalized for $0.63312. No better decision than Terra or Sol. |
| **Gemini Flash** | Three service errors, incomplete coverage and incorrect units in both returned native PDFs. The standard images of those two invoices were correct. The evidence is too narrow for a ranking. |
| **Qwen3-VL 4B** | A wrong description survived checks, four first-pass failures and a 217 s median. Stopped early. This result pertains to the local quantization and hardware tested. |
| **YomiToku** | Promising raw recognition. The frozen mapper placed 282/392 nonblank values correctly and produced zero ready items. It could not interpret annotations. Local operation still requires infrastructure. |

The originally reported preference for Sol emphasized raw fidelity. The production recommendation gives weight to equivalent accounting payloads, staff burden and price. Terra's cost advantage is over Sol and Astra. At the observed mix, Terra would cost about $5.89 per 1,000 invoices versus $0.72 for Luna's original-file workflow. This comparison spans different input paths. On matched images Luna costs $0.74 per 1,000. A difference of about $5 per month can easily be outweighed by a few staff corrections. No staff time was measured.

**Dual and selective verification.** All GPT-only first-pass pairs prevented zero additional unsafe ready decisions. Terra alone had seven ready, zero unsafe and zero unnecessary holds. Full Luna + Terra used 12 saved secondary reads in replay and selective Luna → Terra used seven. Both kept six ready. The primary had already been held on 02. The fixed policy never overrides it. Selective verification costs less than Terra alone but adds serial delay and leaves the extra exception unresolved. Requiring Qwen agreement with Sol added three unnecessary holds. Requiring YomiToku agreement lost all seven eligible invoices. A single-reader choice still retains deterministic checks and the existing same-reader conditional reread.

**Input choice.** Keep native PDFs where supported. On the four PDFs, Terra matched 257/257 normalized cells for $0.01552 versus $0.03239 at higher resolution. Luna misread the supplier registration number on the standard rendering of 02 and the invoice number on the larger rendering of 01. Upscaling scans could not establish the target of the handwritten change on 08. More examples of dense, long and handwritten documents are needed.

## Before a production decision

Use unseen originals reviewed by accounting, run Luna and Terra through the same current upload and reread paths, and measure actual staff minutes, corrections and unresolved exceptions. Include wrong units, altered descriptions, missed handwriting, near-duplicate reissues and outages. Compare fully correct completed work, including escalations. A new unsafe proposal or a duplicate booking blocks adoption. A separate system would still need client permission, access controls, durable accounting history and a process for unknown responses.
