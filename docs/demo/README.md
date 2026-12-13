# Demo screenshots

## Current demo · 2026-12-14 · test stub

Chrome uploaded the 12 supplied files using fixed readings. The test deliberately omitted the
8% tax row on invoice 03, then restored it in the review form with a reason. Seven invoices
were ready, four were held and one was a duplicate.

**Connections** shows the reader and the local accounting API. The **TEST STUB** label stays
visible when the dropdown closes.

![The invoice list with Connections open, showing fixed readings and a connected accounting API](13-connections-stub.png)

The confirmation lists both dates for each of the seven selected invoices. The mock ledger
was empty at this point. Confirming registered seven invoices with 43 lines totaling ¥3,278,815.

![Seven selected invoices with issue and due dates before any posting](12-confirmation-dates-stub.png)

## Earlier revision check · 2026-12-13 · test stub

[Stale confirmation in Chrome](11-stale-confirmation-stub.png) shows an intentionally
changed invoice number. One tab opened confirmation for the original number on sample 05.
Another tab saved `QA-CHANGED` with a reason. The first tab clicked Confirm. The server
skipped the request and returned the latest version for comparison. The Python mock still
had zero records. The operator should correct the number against the original before making
a fresh decision. The reading here was a test fixture.

## Historical live demonstration · December 11 · screenshots 01–10

These images show an earlier build. Screenshot 06 predates the issue and due dates in
[the current confirmation](12-confirmation-dates-stub.png). The separate
[December 13 study](../evidence/2026-12-13/Findings.md) made no registrations.

Taken on 2026-12-11 from a real run: the 12 sample invoices read by OpenAI's `gpt-6-luna`
(13 model calls: 12 readings and one second look), checked by the app, and registered in the
bundled accounting API, which was started empty. This was the second real run on this model; the
first is the evidence run in `docs/evidence/`. The files were sent to the app's upload endpoint,
the same one the page's upload control uses, because the browser tool used to take these
screenshots cannot operate the system's file picker. Everything after the upload was done on
the screens shown.

| # | File | What it shows |
|---|---|---|
| 1 | [01-list-after-processing.png](01-list-after-processing.png) | The list after reading: 7 ready, 4 held, 1 duplicate, with the reason for each. |
| 2 | [02-review-02-ready-26-lines.png](02-review-02-ready-26-lines.png) | Invoice 02 (a two-page text PDF with 26 lines) ready, the original in the browser's PDF viewer beside the extracted fields. |
| 3 | [03-review-08-handwriting.png](03-review-08-handwriting.png) | Invoice 08 held for handwriting. The whole page is visible, including the red note beside the due date. The hold shows the model's reading as a guess and tells the reviewer to read the note on the document. |
| 4 | [04-review-09-printed-vs-calculated.png](04-review-09-printed-vs-calculated.png) | Invoice 09 held: printed subtotal + printed tax = 147,496 against the printed total 147,497, shown as printed against calculated. |
| 5 | [05-review-10-supplier-not-in-accounting.png](05-review-10-supplier-not-in-accounting.png) | Invoice 10 held: the supplier is not in the accounting system's partner master. |
| 6 | [06-confirmation-step.png](06-confirmation-step.png) | The in-page confirmation listing the 7 selected invoices (supplier, number, total) with Confirm and Cancel. Nothing is sent before Confirm. |
| 7 | [07-list-after-registration.png](07-list-after-registration.png) | The list after confirming: 7 registered with accounting IDs ACC-0001 to ACC-0007; the held invoices and the duplicate untouched. |
| 8 | [08-duplicate-07.png](08-duplicate-07.png) | Invoice 07, a scan of invoice 01, marked duplicate of document #1 and never sent. |
| 9 | [09-accounting-api-list.png](09-accounting-api-list.png) | The accounting API's own list: the `curl` command and the API's reply, unchanged, shown on a plain local page (the browser cannot send the API's key header). The first three records fit on screen; the reply holds all 7. |
| 10 | [10-review-pdf-marks.png](10-review-pdf-marks.png) | Taken later on 2026-12-11, from one more real run on `gpt-6-luna` (1 call): `test-inputs/annotated-01.pdf`, invoice 01 with a typed comment, a drawing and a sticky note added in a viewer, held for the marks and listed near the top of the review screen, including the sticky note's hidden text 至急. The browser's PDF viewer shows the comment, the stroke and the note icon. |

## Historical differences between the two December 11 Luna runs

The outcomes per invoice are the same as in the evidence run. Two readings differed:

- **Invoice 08.** As in the first run, the model listed one handwritten note instead of two and
  described the red note as a change to the bank account number. This time it also marked that
  note as unclear, so 08 is held for an unclear field as well as for handwriting (screenshot 3).
- **Invoice 09.** The model misread the registration number again, differently: T4040040000404
  (a well-formed but wrong number) instead of T4040004000404, and did not mark it as unclear. The
  second look, triggered by the total check, read the correct number, so 09 is held for the total
  and for the two readings that differ. Even without that second look, a wrong number with the
  supplier's printed name would have been held as a supplier conflict.
