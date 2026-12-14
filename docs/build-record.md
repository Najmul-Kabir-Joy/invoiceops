# Engineering decisions and lessons

This selection from the development record explains the decisions behind the December 14 submission. The identifiers connect the explanations to the original entries and regression tests. For the implementation, see the [architecture](architecture.md).

## Why the reader proposes a draft

**Use one reader for the pilot (D9).** Luna can read PDFs and scans through one interface. Its original-file workflow matched all 12 expected decisions in the [December 13 study](evidence/2026-12-13/Findings.md). That small, AI-reviewed set leaves an important question open. Would a more expensive reader save enough staff time on unfamiliar invoices to justify switching?

**Keep conflicting evidence visible (D43, QA D05).** A second reading once replaced a correct supplier registration number with an incorrect one. Now the draft favors a reading when the printed name and partner list or the PDF text support it unambiguously. If evidence is absent or conflicts, the first reading stays. A disagreement still requires review. Picking whichever number balances could conceal a real billing error. [Reading tests](../test/qa-fixes.test.ts)

**Treat defaults as decisions (M82).** A priced line with a missing unit could silently acquire 式. Two Gemini PDF readings exposed the scale of the issue. Across 30 missing units, 29 defaults were wrong. A reviewer must now check the suggestion and give a reason. Acceptance applies only to the unchanged line. [Unit tests](../test/accounting-review.test.ts) · [Replay results](evidence/2026-12-14/README.md)

## Approval of a changed draft

A list refresh once kept an invoice checked after another tab changed its due date (M77). The approved version matters even when the total stays the same. The list now drops changed selections, and the server rechecks revisions at confirmation. In the [Chrome regression test](../test/browser/screens.browser.ts#L447-L503), a line changes after confirmation opens. Only the unchanged invoice reaches the mock ledger.

## Preventing a second registration

An earlier upload could outrank a copy already being sent (M76). Correcting the earlier draft during a delayed request produced two mock records. The app now reserves the supplier and normalized invoice number before sending. A pending or uncertain attempt blocks another send for that pair. This reservation covers one local database. Other clients still need protection in accounting.

A crash can interrupt the interval between a remote write and a local receipt (D44). The app saves an attempt before sending and commits the result and document status together. On restart, a pending attempt becomes **registration unknown**. The reviewer must reconcile it with accounting. [Registration tests](../test/registration.test.ts) · [Recovery tests](../test/crash-recovery.test.ts)

## Learning from a misleading score

The December 11 comparison counted handwritten notes without checking what they said (M44). A perfect score could hide a mistaken bank-account interpretation on invoice 08. The 470/472 figure originally cited for Luna in D9 used that flawed method. The old JSON retained the printed-field comparisons and hold messages, so the [corrected recount](evidence/model-comparison.md) checks 460 printed fields and extracts note text from those messages (M57). Luna matched 459 printed fields and one of three notes. Sol matched 460 and two. The later study uses a different 462-field reference. Neither reference has independent human verification. [Reproduction guide](evidence/README.md)

## Original defect entries · December 13

| ID | Observation | Reproduction and follow-up |
| --- | --- | --- |
| M77 | List polling adopted a changed version under an existing check mark. | Chrome retained a due date change before opening confirmation. The new test also changes a line, keeps an unchanged selection and verifies the posted date. |
| M82 | A missing unit on a priced line passed silently. | Removed the unit on a non-sample line. Tie acceptance to the unchanged saved line and a written reason. |

## Regression test references

| Original labels | What the tests cover |
| --- | --- |
| [L3–L9](../test/lead-review.test.ts) | Both reading prompts, provider request settings and retries, failed rereads, handwriting comparison and integer configuration. The daily limit follows the computer’s local date (L9). |
| [QA D04–D06](../test/qa-fixes.test.ts) | Empty or mislabeled files, conflicting readings and tax rates written as words. |
| [D-B01–D-B03](../test/leadqa-fixes.test.ts) | A manually selected supplier must agree with the document. The parser accepts JPY amounts, and a fractional-value warning identifies the saved value. |

## Proposed · Isolate the keyless demo

The manual test server shared the configured accounting ledger. A previous registration could therefore change the sample results. The [one-command demo](../test/support/demo.ts) starts a fresh ledger and temporary app store using the test harness. [The isolation test](../test/demo.test.ts) checks that a separate ledger is unchanged after registration and shutdown.
