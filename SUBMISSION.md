# Submission

- Name: Najmul Kabir
- Submission date (YYYY-MM-DD): 2026-12-13
- Hours actually spent: 8 personal hours. AI agents also worked independently on implementation, testing, review and experiments.
- Repository / how to run it: Extract the ZIP. With Node.js 22.18+ and Python 3.9+, run `npm start` and open <http://localhost:3100>. See the [README](README.md) for key setup or the [demo](docs/demo/README.md) to inspect results without a key.

## 1. Understanding the request

Month-end retyping costs the team overtime. A typo nearly caused a second payment. I set out to reduce typing while giving accounting a reliable way to catch mistakes before an invoice enters its existing system.

Staff compare the draft with the original, resolve exceptions and confirm the selected versions together. “Ready” means the checks passed. A plausible scan error can still pass. The API records invoices and cannot tell us whether a payment went out twice.

## 2. What you would have asked the client

| What you wanted to ask | The assumption you made | Why |
|---|---|---|
| Who approves a booking? | One operator checks every original and confirms the batch. | The pilot can test workload before assigning production roles. |
| Who may amend an invoice? | Hold handwriting and PDF marks. Accounting establishes authority. | Even a legible note can leave its target unclear. |
| Can we adjust a ¥1 difference? | Correct a misread with a reason. Refer a genuine mismatch to the supplier. | Balancing the numbers can conceal an error. |
| Copy or revised invoice? | Compare supplier, normalized number, dates, amounts and marks. Hold conflicts. | Either copy may carry a correction. |
| What if master data or units are missing? | Resolve suppliers in accounting. Review any default 式 against the source. | The API requires a known partner and a unit. |
| May invoices leave the company? | Use supplied samples only until approval and retention terms are agreed. | Real invoices can expose bank details. |

## 3. Scoping decisions

**What you built**

I prioritized a working path from PDF, JPEG or PNG to a mock receipt, then checks for wrong suppliers, amounts and duplicates, then correction and approval. The [confirmation screen](docs/demo/12-confirmation-dates-stub.png) shows which versions will be sent. One action covers the checked selection.

**What you left out, and why**

The pilot assumes one invoice per file, whole-yen JPY and a single local database. I deferred mailbox intake, multi-user approvals and unattended posting. They add access decisions before we know if review saves time. The [original plan](docs/phase-1-scope.md) budgeted 12 hours. My ordering is retrospective. The record cannot establish exactly what agents had finished at hour eight.

## 4. Design and technology choices

`Original → structured transcription → deterministic checks → human approval → API receipt`

I used my OpenAI account for PDF and image input. PDF.js inspects text and annotations locally. Node runs TypeScript directly. SQLite keeps versions and reserves an invoice identity across files without another service. Plain JavaScript keeps the review screen local.

**I kept GPT-6 Luna as the supervised pilot default.** It was the only reader tested through the original-file workflow with its conditional reread. All 12 decisions matched. **GPT-6.1 Terra is my first candidate for supervised production** if it passes that same workflow on unseen, human-checked invoices. It retained all normalized and critical fields on three image passes, read the notes better than Luna and cost 51% less than Sol on the first pass. Sol preserved four more literal strings. Astra added cost without a better decision. Switching requires evidence that Terra reduces corrections enough to justify its higher cost than Luna.

## 5. How you used AI, and how you checked it

**What you delegated to AI**

Claude Code assisted with implementation, tests and the initial reference. Codex helped reproduce failures, review changes, run comparisons and draft this submission. I instructed the reader to transcribe printed values, flag uncertainty and leave arithmetic to code. It cannot book an invoice.

**How you verified the output**

Code checks structure, dates, supplier evidence, quantity × price, line sums, tax by rate, totals and available PDF text. Arithmetic or text mismatches can trigger one reread. Disagreement requires review even if one reading balances.

I froze the [reference](docs/evidence/2026-12-13/study/Reference-review.md) before inference. It was **independently cross-model-reviewed, not human-verified**. All rows cover the same 12 invoices and 13 pages. Exact means literal equality. Normalized uses Unicode NFKC and ignores whitespace. Critical counts normalized cells except units and descriptions. Blank cells count. Failed reads earn zero hits.

| Reader and input | Exact /462 | Normalized /462 | Critical /354 | Median | USD / invoice |
|---|---:|---:|---:|---:|---:|
| Luna, originals | 458 | 462 | 354 | 4.56 s | 0.00072 |
| Luna, images | 454 | 459 | 351 | 4.13 s | 0.00074 |
| Terra, images | 458 | 462 | 354 | 5.49 s | 0.00589 |
| GPT-6.2 Sol, images | 462 | 462 | 354 | 5.37 s | 0.01204 |
| GPT-6.3 Astra, images | 459 | 462 | 354 | 5.01 s | 0.05276 |
| Qwen3-VL 4B, images | 343 | 347 | 262 | 216.84 s | Local |
| YomiToku + mapper | 302 | 325 | 276 | 4.48 s | Local |

The live runs used an earlier build. [Offline replay on this delivery](docs/evidence/2026-12-13/Delivery.md) retained Luna’s original decisions. The following image comparisons reuse saved reads. A verifier can block readiness, never release a hold. Serial times are estimates.

| Strategy | Extra reads | Ready | Unsafe ready | Median | USD / 12 |
|---|---:|---:|---:|---:|---:|
| Terra alone | 0 | 7 | 0 | 5.49 s | 0.0707 |
| Luna + Terra on every file | 12 | 6 | 0 | 10.03 s | 0.0795 |
| Luna + selective Terra | 7 | 6 | 0 | 7.70 s | 0.0463 |

Luna misread the supplier identifier on 02. Its hold was warranted. Neither strategy recovered it or prevented an unsafe decision. Qwen failed four first reads and let one wrong description through. Its remaining trials were stopped. The OCR mapper made no invoice ready. Gemini Flash returned seven readings and three service errors across input variants. Its two successful native PDFs omitted 30 units, leaving 29 wrong after defaults. Both reached ready. I excluded Flash from full comparisons. Larger images showed no consistent benefit over native PDFs.

**A case where the AI got it wrong**

On 08, Luna suggested a bank-number change and missed 至急. The red note appears to say “change to 3/15.” Which field it changes remains unresolved. Keep the printed date and ask accounting. If the model misses the mark entirely, only source review may catch it.

[Full comparison](docs/evidence/2026-12-13/Findings.md) · [Interactive dashboard](docs/evidence/2026-12-13/Results.html) · [Reproduce offline](docs/evidence/2026-12-13/Methods.md)

## 6. Integrating with the accounting system

The app fetches partner and tax masters, rounds tax down per code and rechecks the saved version and ledger before sending. A transaction reserves supplier and normalized number. A changed selection needs fresh approval. Authorization failure stops the batch. After a lost reply, reconcile the saved request with accounting. An empty list cannot justify a retry because the mock loses records on restart.

The [recorded browser demonstration](docs/demo/README.md) used fixed readings and posted 43 lines to the supplied mock. The model comparison sent nothing to accounting.

| Invoice | Result | How you handled it |
|---|---|---|
| 01 | Registered | Accepted the first copy. |
| 02 | Registered | Checked 23 lines plus three on page two. |
| 03 | Registered | Restored the deliberately omitted tax group with a reason. |
| 04 | Held | Review the accounting receipt note. |
| 05 | Registered | Preserved blank quantities and prices. |
| 06 | Registered | Matched by registration number. |
| 07 | Duplicate | Withheld the second copy. Reversing order reverses priority. |
| 08 | Held | Establish intent and authority. |
| 09 | Held | ¥134,088 + ¥13,408 = ¥147,496. Printed ¥147,497. Cause unknown. |
| 10 | Held | Resolve the missing supplier in accounting. |
| 11 | Registered | Converted 令和8年 to 2026. |
| 12 | Registered | Preserved the negative ¥30,000 discount. |

## 7. Cost, limits, and risk in production

**Experiment costs.** 231 hosted attempts yielded $2.71 in estimated fees from reported tokens. Three failed requests had unknown charges. Including their allowance gives $3.06 against $15. Provider bills were not checked. Local compute and staff time are excluded.

**Monthly projections for 1,000 invoices** multiply the first-pass cost per page by monthly pages. Only one- and two-page invoices were observed. Luna’s 13 calls included one reread and used 45,124 input and 9,094 output tokens. Its requests and local processing averaged 6.20 seconds per invoice before review.

| Estimated API fees | 1 page each | 3 pages | 5 pages | 10 pages |
|---|---:|---:|---:|---:|
| Luna, original workflow | $0.66 | $1.99 | $3.31 | $6.62 |
| Terra, images | $5.44 | $16.32 | $27.19 | $54.38 |
| Sol, images | $11.12 | $33.35 | $55.59 | $111.17 |

**Review capacity may limit savings first.** Six routine checks at 30 seconds, one long review at three minutes, four holds at 2½ minutes and one duplicate at 30 seconds total 16½ minutes. A slower scenario takes 28 minutes against an assumed 24 manual minutes. Staff time is unmeasured. Two workers and 500 logical calls per day also constrain close-day bursts.

**Detecting errors.** Compare originals, approved versions, outgoing lines, receipts and accounting records for every exception and sampled success. The API summary cannot verify each line. Other clients can race a local reservation. Production needs shared duplicate protection, authenticated approvals and durable history.

## 8. What you would do with another 8 hours

1. **3 hours** with accounting on unseen scans, missed notes and reissues. Compare Luna and Terra on original files against signed-off values.
2. **3 hours** alternating manual and assisted batches. Require less active time for equivalent completed work and zero wrong or duplicate posts. Count unresolved cases separately.
3. **2 hours** rehearsing lost replies and agreeing what evidence accounting needs before any resend.
