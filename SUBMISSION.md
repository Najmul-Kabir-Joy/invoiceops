# Submission

- Name: Najmul Kabir
- Submission date (YYYY-MM-DD): 2026-12-14
- Hours actually spent: About 8 personal hours, estimated retrospectively. This includes requirements, planning, directing agents, reviewing the implementation and experimental results, and preparing this submission. I originally budgeted 12 hours. I excluded autonomous agent runtime, which I didn’t track separately.
- Repository / how to run it: Clone [InvoiceOps](https://github.com/Najmul-Kabir-Joy/invoiceops) or extract the ZIP. With Node.js 22.18+ and Python 3.9+, run `npm start` and open <http://localhost:3100>. See [key setup](README.md#read-new-invoices-with-openai) or [try the samples without a key](README.md#try-the-samples-without-a-key).

## 1. Understanding the request

Staff work overtime retyping invoices. A typo nearly caused a second payment. I wanted to cut month-end entry time and catch incorrect or duplicate registrations in the existing system.

The API records invoices and has no payment history. I focused on preventing duplicate registrations. A plausible scan error can pass every check, so the workflow asks staff to inspect the original before confirming.

## 2. What you would have asked the client

| Client question | Pilot assumption | Why |
|---|---|---|
| Volume and staff time? | Estimate review time for 1,000 files a month at the sample mix. | Holds can erase savings. |
| Who approves? | One operator checks each original. | Test workload first. |
| Who can amend an invoice? | Refer detected handwriting and PDF marks to accounting. | A note may omit its target. |
| What if totals differ by ¥1? | Correct misreads with a reason. Ask the supplier about real discrepancies. | Balancing can hide errors. |
| Copy or reissue? | Hold conflicting dates, amounts or marks on matching invoices. | Either copy may be revised. |
| Missing supplier or unit? | Resolve suppliers in accounting. Check any default 式 against the source. | The API requires both. |
| Cloud processing? | Obtain approval and agree on retention first. | Invoices can reveal bank details. |

## 3. Scoping decisions

**What you built**

I prioritized a complete workflow from PDF, JPEG or PNG to a mock receipt. An accurate draft still costs time if accounting rejects it. Supplier, amount and duplicate checks flag problems before staff correct drafts and [confirm a batch](docs/demo/12-confirmation-dates-stub.png).

**What you left out, and why**

I spent the available time on wrong amounts, duplicate copies and lost replies. Mailbox intake could wait until one upload worked reliably. I kept one reviewer, one local database, one invoice per file and whole yen. I deferred multi-user approvals and unattended posting until accounting can measure the error rate on new invoices.

## 4. Design and technology choices

I used my OpenAI account so one reader could transcribe both PDFs and scans into a common schema. PDF.js reads text and annotations locally. TypeScript handles conversion and checks so the rules can be tested independently. Node runs the source directly, and SQLite keeps drafts and registration attempts together without another service.

**Keep GPT-6 Luna for the pilot.** I asked agents to compare OpenAI models, Gemini, Qwen and Japanese OCR. In the December 13 study, only Luna ran on originals with conditional rereading. All 12 decisions matched the AI-reviewed reference. YomiToku with the tested mapper produced no ready invoices.

**Test GPT-6.1 Terra next.** Luna misread a supplier identifier in two of three image passes. Terra and Sol matched every normalized field each time. Sol reproduced all three notes on every pass. Terra missed one arrow. Terra cost 51% less than Sol on the first pass, a projected saving of just $6.15 per 1,000 invoices at this mix. Astra cost more for the same decisions. I would switch only if a trial on unseen originals showed less reviewer effort without more errors.

## 5. How you used AI, and how you checked it

**What you delegated to AI**

I used Claude Code for implementation, tests and the initial reference. Codex helped audit the code, reproduce failures, run comparisons and draft this submission. I used separate sessions for implementation and evaluation. I instructed the agents to preserve the supplied files, reproduce defects against the mock and distinguish fixed test readings from live results.

**How you verified the output**

I reviewed the agents’ evidence and approved fixes. When a review used an old checkout, I required a rerun on the exact GitHub commit. [An earlier defect](docs/build-record.md#approval-of-a-changed-draft) kept edited invoices selected. In the [Chrome test for changed selections](test/browser/screens.browser.ts#L447-L503), one of two invoices changed after confirmation opened. Only the unchanged invoice reached the mock ledger.

The reader transcribes and flags uncertainty. Code checks supplier, dates, lines, tax, totals and PDF text. Arithmetic or text mismatches can trigger one reread. Disagreement requires review.

**December 13 live study.** An earlier build processed 12 files covering 11 distinct invoices and 13 pages. I don’t read Japanese, so I asked Claude to review the AI-generated [reference](docs/evidence/2026-12-13/study/Reference-review.md) independently before testing. No person verified it.

**[First-pass results](docs/evidence/2026-12-13/Findings.md)** use matched images except where marked. Scores include 70 blanks. Normalization applies NFKC and removes whitespace. Critical cells exclude units and descriptions. Failures score zero. Notes are separate. Times and estimated fees for originals include one reread.

| Reader | Exact /462 | Normalized /462 | Critical /354 | Median request | USD/file |
|---|---:|---:|---:|---:|---:|
| Luna (originals) | 458 | 462 | 354 | 4.56 s | 0.00072 |
| Luna | 454 | 459 | 351 | 4.13 s | 0.00074 |
| Terra | 458 | 462 | 354 | 5.49 s | 0.00589 |
| GPT-6.2 Sol | 462 | 462 | 354 | 5.37 s | 0.01204 |
| GPT-6.3 Astra | 459 | 462 | 354 | 5.01 s | 0.05276 |
| Qwen3-VL 4B | 343 | 347 | 262 | 216.84 s | Local |
| YomiToku | 302 | 325 | 276 | 4.48 s | Local |

**[December 14 replay](docs/evidence/2026-12-14/README.md).** The checks at `1f74867` preserved Luna’s original-file decisions. The [strategies below](docs/evidence/2026-12-14/README.md#reader-and-verification-choices) reuse first-pass image readings and estimate sequential request times. “Unsafe ready” counts incorrect proposals, including missed holds and duplicates. The replay made no model calls or registrations.

| Strategy | Extra reads | Ready | Unsafe ready | Median | USD / 12 |
|---|---:|---:|---:|---:|---:|
| Luna alone | 0 | 6 | 0 | 4.13 s | 0.0088 |
| Terra alone | 0 | 7 | 0 | 5.49 s | 0.0707 |
| Luna + Terra on every file | 12 | 6 | 0 | 10.03 s | 0.0795 |
| Luna + selective Terra | 7 | 6 | 0 | 7.70 s | 0.0463 |

I’d keep one reader. Both policies increased estimated wait time without changing decisions. Selective verification skipped 02, which Luna held after misreading the supplier identifier. Neither policy could release a hold. Luna had no unsafe proposals here, so Terra’s ability to catch one remains untested.

Qwen stopped early with four first-pass failures and one incorrect description that passed checks. Gemini Flash returned seven readings and three errors. Its two native PDF successes omitted 30 units. The default unit was wrong on 29 lines. Both passed on `caecf94` and now require review. Replaying 306 outcomes in two orders reduced unsafe proposals from ten to six without changing any payload. Four rows repeat Qwen’s description error. Two Gemini rows lacked the matching copy needed for the expected duplicate decision.

**A case where the AI got it wrong**

On 08, Luna suggested a bank account change and missed 至急 (urgent). The red note appears to say “change to 3/15.” Its target is unclear. Keep the printed date and ask accounting before changing anything.

[Live comparison](docs/evidence/2026-12-13/Findings.md) · [Replay dashboard](docs/evidence/2026-12-14/Results.html) · [Reproduce both versions offline](docs/evidence/2026-12-14-navbar/README.md#verify-this-delivery)

## 6. Integrating with the accounting system

The app uses the supplier and tax lists from accounting and rounds tax down per code. Confirmation shows supplier, invoice number, dates and total. The server skips changed invoices pending fresh approval, rechecks the ledger and reserves the supplier and normalized invoice number as a pair. Authorization failure stops the batch.

The app compares receipt identifiers, dates, amounts and line count with the request. After a lost reply, “registration unknown” is final. The app never resends that invoice. Reconcile the saved request with accounting because a restart clears the mock ledger.

The [browser demo](docs/demo/README.md) used fixed readings and an empty mock. I report the seven registrations below separately from the live study, which made no posts. The batch contained 43 lines totaling ¥3,278,815.

| Invoice | Result | How you handled it |
|---|---|---|
| 01 | Registered | First matching copy to finish extraction. |
| 02 | Registered | Checked 23 lines plus three on page two. |
| 03 | Registered | Staged demo edit — restored the omitted 8% tax row with a reason. The ordinary test reading includes it. |
| 04 | Held | Review the accounting receipt note. |
| 05 | Registered | Preserved blank quantities and prices. |
| 06 | Registered | Matched by registration number. |
| 07 | Duplicate | Matched 01 and finished later. Conflicting copies are held. |
| 08 | Held | Establish intent and authority. |
| 09 | Held | ¥134,088 + ¥13,408 = ¥147,496. Printed ¥147,497. Cause unknown. |
| 10 | Held | Resolve the missing supplier in accounting. |
| 11 | Registered | Converted 令和8年 to 2026. |
| 12 | Registered | Preserved the negative ¥30,000 discount. |

## 7. Cost, limits, and risk in production

**Study fees.** Reported tokens imply $2.71 for 228 of 231 hosted attempts, or $3.06 including allowances for three failures. The conservative [budget check](docs/evidence/2026-12-13/Findings.md#what-the-experiment-cost) counted $4.42 against $15. Bills remain unverified.

**Monthly projections for 1,000 invoices.** I asked for estimates by page count because a flat invoice rate hides document length. Luna’s 13 calls included one reread and used 45,124 input and 9,094 output tokens. [End-to-end processing](docs/evidence/2026-12-13/tables/operational-control.csv) averaged 6.20 seconds per file before review. The estimated $0.00861 for 13 pages scales to $0.66 for 1,000 pages assuming similar caching. Terra and Sol exclude rereads. Only one file had two pages. Longer files are projections. Fees exclude labor and local compute.

| Estimated API fees | 1 page each | 3 pages | 5 pages | 10 pages |
|---|---:|---:|---:|---:|
| Luna, original workflow | $0.66 | $1.99 | $3.31 | $6.62 |
| Terra, images | $5.44 | $16.32 | $27.19 | $54.38 |
| Sol, images | $11.12 | $33.35 | $55.59 | $111.17 |

**When would review take longer?** Staff time is unmeasured. Assume the same work takes 24 minutes manually. Six 30-second reviews, one three-minute review and a 30-second duplicate check take 6½ minutes. Four holds at 2½ minutes each bring that to 16½ minutes. Break-even is **about 4 min 23 sec per hold**. At five minutes each, review takes 26½ minutes.

At month-end, two workers and a daily limit of 500 logical model calls constrain throughput. A reread consumes another call. The API receipt omits line details. Audit exceptions and sampled successes against originals, approved lines and accounting records. Production needs authenticated approvals, durable history and duplicate protection across clients.

## 8. What you would do with another 8 hours

1. **Check accuracy first (3 hours).** Compare Luna and Terra on unseen originals, including marked scans and reissues. Have accounting verify the expected values.
2. **Measure active time (3 hours).** Alternate manual and assisted batches. Require less time for equivalent work and zero incorrect or duplicate posts. Count unresolved cases separately.
3. **Rehearse lost replies (2 hours).** If both targets hold, agree with accounting on reconciliation before rollout.

**Longer term**, I would consider unattended registration for low-risk invoices only with explicit client approval, agreed checks and a larger human-verified trial meeting agreed limits for incorrect and duplicate registrations.
