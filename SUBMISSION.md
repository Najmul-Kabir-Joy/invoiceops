# Submission

- Name: Najmul Kabir
- Submission date (YYYY-MM-DD): 2026-12-14
- **Hours actually spent:** Approximately 7-9 hours of active work, including understanding the requirements, planning, designing the solution, directing AI-assisted development, reviewing and testing the implementation, and preparing the submission. I initially allocated 12 hours for the assignment. AI agents also worked independently, and their execution time is not included in this estimate.
- Repository / how to run it: Clone [InvoiceOps](https://github.com/Najmul-Kabir-Joy/invoiceops) or extract the ZIP. With Node.js 22.18+ and Python 3.9+ installed, choose one command from the project root.
  - **`npm start`** — [Use your own OpenAI API key](README.md#read-new-invoices-with-openai) to process new invoices at <http://localhost:3100>. Live calls may incur charges.
  - **`npm run demo`** — [Try the 12 samples without a key](README.md#try-the-samples-without-a-key). Open the printed URL. The demo uses fixed readings and an empty mock ledger, with no AI charges. **Ctrl+C** discards the demo data.

## 1. Understanding the request

Invoice 02 has 23 lines on the first page and three more on the next. Someone in accounting has to copy the descriptions, quantities and prices into another screen, then check what they just typed. If the totals disagree, they may have to work back through all 26 lines to find out why.

That takes concentration, especially when each supplier uses a different layout. Checking your own entries after hours of typing gets harder as the deadline approaches. The team already works overtime at month-end, and a typo nearly led to a second payment.

I wanted to cut the retyping and catch mistakes while staff can still fix them. That leaves them time to decide, for example, whether a second copy is a correction. The existing API registers invoices but doesn’t process payments, so I focused on catching duplicate registrations.

## 2. What you would have asked the client

I’d ask someone in accounting to walk me through the last close, from receipt to registration, including one invoice they had to send back. Here’s what I assumed for the pilot.

| What I’d ask | My pilot assumption | Why |
|---|---|---|
| How do invoices arrive? Who enters them? | One reviewer uploads PDFs and scans in varied layouts. | This covers the samples without mailbox access. |
| Where does work pile up, and which mistakes recur? | Start with line entry and checking for repeat invoices. | Long bills take time. Duplicates can be costly. |
| How busy is month-end? What counts as success? | Plan for 1,000 a month. Compare time per correct entry. | Time spent resolving holds counts too. |
| What can we automate? Who approves changes? | Staff confirm each entry and check who authorized changes. | A note may omit which field to change. |
| How does the system handle new suppliers and reissues? | Resolve missing suppliers in accounting. Hold conflicting copies. | The API requires a known supplier and blocks repeats. |
| How do you round tax and resolve differences? | Use API rounding. Refer real mismatches to the supplier. | Even ¥1 can signal an error. |
| May we send invoices to a cloud service? | Obtain approval and agree on retention first. | Invoices can contain bank details. |

## 3. Scoping decisions

**What you built**

I prioritized the full workflow because an accurate draft still costs time if accounting rejects it. Staff can check each draft against the original PDF, JPEG or PNG, correct the draft and confirm a batch.

**What you left out, and why**

I deferred mailbox intake and multiple approvers to focus on amount errors, duplicates and lost replies. I assumed one reviewer, one local database, one invoice per file and whole yen. I kept human approval because a plausible misread can pass every check.

## 4. Design and technology choices

### Invoice processing workflow

![PDFs go through PDF.js. JPEG and PNG files go directly to extraction after file checks. InvoiceOps validates the draft against accounting records, blocks duplicates and rechecks resolved exceptions. It verifies the approved revision and checks for duplicates again before sending.](docs/invoice-processing.svg)

The accounting API supplies data for validation and accepts approved invoices. Dashed arrows show what InvoiceOps saves locally.

### Technology stack and architecture

![The web app sends invoices to the Node.js backend. OpenAI transcribes the fields. TypeScript rules check the draft, block duplicates and return exceptions for review. Registration requires human approval and a final check against accounting.](docs/invoice-workflow.svg)

PDF.js lets the app inspect text and annotations independently of the model. Keeping date conversion and arithmetic in TypeScript makes each rule testable with fixed readings. Node and plain browser JavaScript avoid a build step. SQLite needs no separate server.

### AI model selection

I had a paid OpenAI API key and a free Gemini API key. I also explored running Qwen3-VL and YomiToku OCR locally to keep invoices on the client’s machine and avoid per-call fees. The Gemini and Qwen trials ended early. YomiToku recognized the text, but our rules struggled to map it to invoice fields.

I chose **GPT-6 Luna** for the pilot because it handled original PDFs and scans at low cost. Its decisions matched the AI-reviewed reference, though the [model comparison](docs/evidence/2026-12-13/Findings.md) covered only 12 files.

I’d test **GPT-6.1 Terra** next. On the same images, Terra consistently read a supplier ID that Luna sometimes misread. I’d switch if it saved reviewers time without increasing errors on new invoices.

## 5. How you used AI, and how you checked it

**What you delegated to AI**

I set priorities and approved fixes. I used Claude Code and Codex to plan comparisons, research API behavior, implement and test the app, run experiments and draft this submission. I asked agents in separate review sessions to reproduce defects against the supplied mock.

**How you verified the output**

I reviewed the agents’ reports and required a rerun when one used an outdated checkout. One defect kept edited invoices selected. The app now drops changed selections and rechecks each approval. In the agents’ [Chrome test](test/browser/screens.browser.ts#L447-L503), one of two drafts changed after confirmation opened. Only the unchanged one reached the ledger.

I don’t read Japanese, so I asked Claude to review the AI-generated [reference](docs/evidence/2026-12-13/study/Reference-review.md) independently. No person verified it. The live study used an earlier build. The [offline replay](docs/evidence/2026-12-14-navbar/README.md#verify-this-delivery) preserved Luna’s original-file decisions without new calls or registrations.

**A case where the AI got it wrong**

On invoice 08, Luna suggested a bank account change and missed 至急 (urgent). The red note appears to say “change to 3/15.” I’d ask accounting what it refers to before changing anything.

## 6. Integrating with the accounting system

The app matches suppliers to accounting’s list and rounds tax down per tax code. Before sending, it rechecks the approved version and ledger. It reserves the supplier and normalized invoice number as a pair in SQLite.

Gemini omitted 30 units of measure across two PDFs. The default 式 was wrong on 29 lines. The [revised checks](docs/evidence/2026-12-14/README.md#decisions-by-version) held both drafts in replay. If a quantity or unit price is present, staff must check the original and explain why they kept or changed the suggested unit.

The [browser demo](docs/demo/README.md) used fixed readings and an empty mock ledger. Confirmation produced seven records with 43 lines totaling ¥3,278,815. The live study made no registrations.

| Invoice | Result | How the workflow handled it |
|---|---|---|
| 01 | Registered | This copy finished extraction before 07. |
| 02 | Registered | The request included all 26 lines across both pages. |
| 03 | Registered | The reviewer restored the 8% tax row omitted for the demo. |
| 04 | Held | Accounting must check the handwritten receipt note. |
| 05 | Registered | Missing quantities and prices stayed blank. |
| 06 | Registered | The supplier matched by registration number. |
| 07 | Duplicate | The scanned copy matched 01 and was blocked. |
| 08 | Held | The intended amendment needs clarification. |
| 09 | Held | ¥134,088 plus ¥13,408 is ¥147,496. The invoice says ¥147,497. |
| 10 | Held | Accounting needs to resolve the missing supplier. |
| 11 | Registered | The app converted 令和8年 to 2026. |
| 12 | Registered | The ¥30,000 discount remained negative. |

## 7. Cost, limits, and risk in production

### Cost

Luna’s workflow averaged 6.20 seconds per file before review. Its 13 calls included one reread. Reported token usage puts the 13 pages at $0.00861, about $0.00072 per file. I scaled fees by page count to show the effect of longer bills, assuming similar caching. Terra and Sol exclude rereads. The estimates exclude labor and local computing costs.

| Monthly API fees for 1,000 invoices | 1 page each | 3 pages | 5 pages | 10 pages |
|---|---:|---:|---:|---:|
| Luna on originals | $0.66 | $1.99 | $3.31 | $6.62 |
| Terra on images | $5.44 | $16.32 | $27.19 | $54.38 |
| Sol on images | $11.12 | $33.35 | $55.59 | $111.17 |

At published rates, reported usage across the study comes to $2.71, including Gemini. Three failures had no usage data. I haven’t verified provider bills.

**When would staff save time?** Suppose manual entry takes 24 minutes for the same batch. Six 30-second reviews, one three-minute review and a 30-second duplicate check leave 17½ minutes for four holds. At about **4 minutes 23 seconds per hold**, the time saving disappears. We haven’t measured staff time.

### Limits

The 12 files represent 11 invoices and 13 pages. Only one invoice had two pages. Longer bills and unfamiliar layouts need testing. The app defaults to two workers and 500 model calls a day, including rereads. A busy close could exhaust that allowance.

### Risk

A reader can miss handwriting or misread a scan without flagging uncertainty. I’d keep checking every original. The receipt omits line details, so I’d audit exceptions and a sample of successful entries against originals and accounting records.

After a lost reply, the app blocks resending. Staff must check the saved request against accounting. Restarting the mock clears its ledger. Other clients can bypass a local reservation. Before rollout I’d require shared duplicate protection, authenticated approvals and agreed rules for cloud processing and retention.

## 8. What you would do with another 8 hours

1. **Resolve holds faster (3 hours).** I’d link missing-unit and arithmetic warnings to the affected draft row so reviewers can find it on a long invoice without losing edits.
2. **Measure the result (3 hours).** With accounting, I’d compare manual and assisted entry on a few unseen invoices with human-verified values. I’d measure time per correct entry and count errors and unresolved cases separately.
3. **Investigate lost replies (2 hours).** I’d prototype a filter for uncertain registrations, show the attempt time and test that a lost reply still blocks resending.

Longer term, I want staff to focus on exceptions. I’d automate registration for verified, low-risk invoices only with explicit client approval and a larger human-verified trial showing that incorrect and duplicate registration rates meet agreed limits.
