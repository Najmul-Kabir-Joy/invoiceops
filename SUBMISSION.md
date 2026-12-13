# Submission

- Name: Najmul Kabir
- Submission date (YYYY-MM-DD): 2026-12-13
- Hours actually spent: 8 hours
- Repository / how to run it: Extract the ZIP. With Node.js 22.18+ and Python 3.9+, run `npm start` and open <http://localhost:3100>. [README](README.md) covers the provider key. Without a key, use the [screenshots](docs/demo/README.md) and run `npm test` after installation.

## 1. Understanding the request

Month-end typing costs the accounting team overtime. One typo nearly led to a second payment. I chose to remove rekeying while keeping the existing accounting system and a documented decision for each exception.

InvoiceOps prepares entries from supplier documents. Staff compare each draft with the original, correct transcription mistakes and confirm the ready selection together. “Ready” means the checks passed. Someone still needs to look for missing lines, changed instructions and plausible wrong values. The API records invoices. It cannot tell us whether a payment went out twice.

## 2. What you would have asked the client

| What you wanted to ask | The assumption you made | Why |
|---|---|---|
| Who can approve an entry? | One operator checks originals and approves the displayed versions. | A local trial can test the work before agreeing roles and a second signature. |
| Who can change a due date? | Hold detected handwriting and PDF marks. A reviewer may explain a receipt stamp. Accounting must establish authority for a changed instruction. | Recognizing a date says nothing about who approved it. |
| Can staff clear a ¥1 difference? | Correct a misread against the source with a reason. Keep a genuine discrepancy held for supplier clarification. | Forcing agreement could hide a billing error. |
| How do we distinguish a copy from a reissue? | Compare both originals for the same supplier and normalized number. Escalate conflicting amounts, dates or notes. | Either copy could carry a correction. |
| What if the supplier or unit is missing? | Resolve suppliers in the accounting master. Confirm the visible default 式 with accounting before using it for real work. | The API has no partner creation endpoint and requires a unit. |
| May we send documents to a cloud provider? | Use supplied examples. Require permission and retention terms for real invoices. | Invoices may expose bank details and personal data. |

## 3. Scoping decisions

**What you built**

My eight hours cover personal work. The [planning budget](docs/phase-1-scope.md) was 12 hours. Agents also spent time on implementation, review and follow-up fixes. The records do not establish total agent runtime or exactly what was complete at hour eight.

My priority order in retrospect was a working route from PDF, JPEG or PNG to a receipt first, then supplier, arithmetic and duplicate checks, then source comparison, correction and explicit approval. Without comparison, a consistent reading of the printed date on 08 could hide a handwritten change. One confirmation covers all seven checked entries.

**What you left out, and why**

The pilot assumes one invoice per file, whole-yen JPY and English demo labels. I would trim broad second reads, visual polish and process documentation first under a tighter deadline. I kept the delivered safeguards. Mailbox intake, deployment, unattended posting and multi-user approvals require access or operating rules the client has yet to supply. A wrongly classified non-invoice goes to manual review with a duplicate check.

## 4. Design and technology choices

`File → transcription → conversion and checks → human review → API registration → receipt`

I used my own OpenAI account. Structured output from the Responses API covers scans and PDFs without a separate OCR pipeline. The provider’s internal rendering is unknown. PDF.js also reads available text and annotations locally. Embedded OCR can repeat the same mistake.

I chose `gpt-6-luna` for the [trial](docs/evidence/model-comparison.md). Luna gave the intended disposition on all 12 at lower cost. Sol matched one more selected field and held two more invoices. This sample is too small for a general ranking.

Node runs TypeScript directly. Plain JavaScript and SQLite keep setup local. The existing attempt journal can reserve an invoice across files without another service. Multiple operators would need shared coordination and attribution. The supplied Python API runs unchanged.

## 5. How you used AI, and how you checked it

**What you delegated to AI**

I used Claude Code for implementation, documentation, test readings and initial references. My constraints were to transcribe printed values, flag uncertainty, avoid sample-specific logic and never adjust amounts to balance. Codex helped review, reproduce failures, implement follow-up fixes and draft this submission. The runtime reader has no accounting tools.

**How you verified the output**

Code checks structure, dates, supplier evidence, quantity times price where available, line sums, tax groups and totals. Text PDFs add a check for whole signed amounts and identifiers. An arithmetic or text failure can trigger one second reading. Each requested field needs one answer. Disagreement goes to a person even if one answer balances.

Historically Luna matched **459 of 460** selected converted fields. Invoice 02 contributes 167. These AI-generated references lack human sign-off in this package. The saved runs predate revised field queries and response checks. Field agreement cannot establish current reader accuracy.

A controlled test exposed two registrations when staff corrected one copy while another was sending. Replaying it now gives one dispatch. In [Chrome](docs/demo/12-confirmation-dates-stub.png), a fixed reading omitted a tax group on 03. Restoring it with a reason yielded seven ready rows. The test compared all 43 outgoing lines with the packaged expectations and seven receipts with the ledger. These tests simulate the reader.

**A case where the AI got it wrong**

Both models described the apparent due-date change on 08 as a bank-account change. Detected handwriting stopped registration. If the reader misses the note entirely, the printed date can pass. Staff must check the margins too.

## 6. Integrating with the accounting system

The app reads the partner and tax masters and rounds tax down once per tax-code subtotal. It checks the approved version and accounting list immediately before sending. A changed selection needs fresh approval. One local transaction reserves the supplier and normalized number. Another records the outcome and status together. Authorization failure stops the batch. A known rejection permits correction and fresh approval.

For an unknown response, accounting should compare the saved request, partner, number, dates, totals and line count with its records. An empty list never authorizes resending. The mock forgets records on restart. Another accounting client can still race the local check.

The [historical run](docs/evidence/evidence-run-2026-12-11T08-27-47-129Z.md) pre-authorized the ready batch with `--register` against an empty mock. The [on-screen demo](docs/demo/README.md) was a separate run.

| Invoice | Result | How you handled it |
|---|---|---|
| 01 | ACC-0001 | Registered one copy of the pair. |
| 02 | ACC-0002 | Checked 26 lines across two pages. |
| 03 | ACC-0003 | Checked 8% and 10% separately. |
| 04 | Held | Confirm whether the receipt note changes anything. |
| 05 | ACC-0004 | Preserved absent quantities and prices. |
| 06 | ACC-0005 | Matched the registration number. |
| 07 | Duplicate | Matched 01 and withheld the second entry. |
| 08 | Held | Establish the authorized date with accounting. |
| 09 | Held | Printed ¥147,497 versus calculated ¥147,496. Ask the supplier. |
| 10 | Held | Resolve the supplier missing from the master. |
| 11 | ACC-0006 | Converted 令和8年 to 2026. |
| 12 | ACC-0007 | Kept the ¥30,000 discount negative. |

## 7. Cost, limits, and risk in production

- **Cost per invoice** was about $0.00079 at historical Luna rates including one second look. The calculation is `(43,968 × $0.10 + 10,177 × $0.50) / 1,000,000 / 12`.
- **Monthly cost at 1,000 invoices** would be about $0.79 for Luna or $12.34 for Sol at that mix. Volume is hypothetical. Extra retries, staff and infrastructure cost more.
- **Processing time per invoice** averaged 6.57 seconds. A [later run](docs/evidence/evidence-run-2026-12-11T11-16-21-232Z.md) averaged 11.98 seconds and reached 64.69 seconds. Both exclude review. Defaults are two workers and 500 logical calls per local day. Processing limits are 20 MiB and 20 PDF pages per file.
- **Where this breaks first** is a convincing scan error or missed note. Review capacity also limits how many files can close in a day.
- **Finding incorrect registrations** starts with comparing stored originals, versions, requests and receipts on all exceptions and a sample of successes. The remote summary cannot validate every line. Production requires authenticated approvals, retention rules and durable history.

**Would this reduce overtime?** The seven bookings contain 43 lines, 26 on 02 alone. Here are two assumptions for active work through booking or documented escalation, including upload, inspection, corrections, confirmation and follow-up.

| Illustrative case | Six routine, each | One long | Four holds, each | One duplicate | Total for 12 |
|---|---:|---:|---:|---:|---:|
| Faster | 30 s | 3 min | 2½ min | 30 s | 16½ min |
| Slower | 60 s | 5 min | 4 min | 1 min | 28 min |

Against an assumed 24 manual minutes, one case saves 7½ minutes and the other adds four. With the faster routine, long and duplicate times, break-even is **4 min 22.5 s per hold**. Staff time remains unmeasured.

## 8. What you would do with another 8 hours

1. **3 hours** with accounting on unseen scans and reissues. Look first for wrong entries that pass every check.
2. **3 hours** comparing matched manual and assisted batches in alternating order. Record decisions, active minutes, corrections, reopened and unresolved cases, plus provider and external waits separately. Require lower active time for equivalent correct work and zero wrong or duplicate posts before claiming savings.
3. **2 hours** rehearsing lost replies with accounting. Agree how to reconcile them and what proof would be needed before any resend.
