# InvoiceOps in screenshots

## December 14 · current interface with fixed readings

[Try the samples without a key](../../README.md#try-the-samples-without-a-key). Start with an empty mock ledger. The **Connections** menu identifies the reader and accounting service. The **TEST STUB** label stays visible when the menu closes.

![Connections menu showing fixed readings and a connected accounting API](13-connections-stub.png)

For this demonstration, the test deliberately omitted the 8% tax row on invoice 03. The reviewer restored it and recorded a reason. The [ordinary sample reading](../../test/fixtures/model-output/sample-03.json) already includes that row in the [sample tests](../../test/samples.test.ts). Both paths finish with **7 ready, 4 held and 1 duplicate**.

![Seven selected invoices with issue and due dates before confirmation](12-confirmation-dates-stub.png)

The confirmation shows both dates for each selection. Confirming created seven mock records with 43 lines totaling ¥3,278,815. The [submission](../../SUBMISSION.md#6-integrating-with-the-accounting-system) lists each outcome.

## December 13 · a changed draft

In [this earlier browser test](11-stale-confirmation-stub.png), one tab opened confirmation for invoice 05. Another tab changed its invoice number to `QA-CHANGED` with a reason. The server skipped the stale approval and returned the latest version. The mock ledger remained empty. This test used a fixed reading.

## December 11 · earlier live interface

These screenshots document a separate live Luna run. The confirmation at that time omitted the two dates shown in the current interface above. The 12 samples entered through the upload endpoint. The reviewer then used the screens. The reader made 13 calls, including one second look. The mock started empty. The later [December 13 comparison](../evidence/2026-12-13/Findings.md) made no registrations.

| Screen | What to inspect |
| --- | --- |
| [List after reading](01-list-after-processing.png) | Seven ready, four held and one duplicate. |
| [Two-page invoice](02-review-02-ready-26-lines.png) | Invoice 02 has 26 lines. Compare the fields with the PDF. |
| [Handwriting](03-review-08-handwriting.png) | Invoice 08 has a red note near the due date. Its target is unclear. |
| [Printed and calculated totals](04-review-09-printed-vs-calculated.png) | Invoice 09 shows ¥147,497 against a calculated ¥147,496. |
| [Missing supplier](05-review-10-supplier-not-in-accounting.png) | Invoice 10 has no matching accounting partner. |
| [After confirmation](07-list-after-registration.png) | Seven registrations have accounting IDs. The other five files remain unsent. |
| [Duplicate](08-duplicate-07.png) | Invoice 07 matched invoice 01. |
| [Mock ledger](09-accounting-api-list.png) | A local page displays the API response. Three of seven records fit on screen. |
| [PDF annotations](10-review-pdf-marks.png) | A separate one-call test held a modified PDF for a comment, a stroke and a sticky note containing 至急. |

The first [recorded Luna run](../evidence/evidence-run-2026-12-11T08-27-47-129Z.md) and the screenshot run reached the same decisions. Both missed a handwritten note on 08 and interpreted another as a bank-account change. The screenshot run also flagged uncertainty. On 09 the reader supplied a different wrong registration number and missed its own uncertainty. The second look disagreed, and the total discrepancy remained.
