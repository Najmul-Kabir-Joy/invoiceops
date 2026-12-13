# InvoiceOps: Phase 1 scope

**Date:** 2026-12-11 (Asia/Dhaka)
**Status:** Approved and built on 2026-12-11, independently reviewed and fixed over four rounds, then run live on the 12 samples with `gpt-6-luna` and, for comparison, `gpt-6.2-sol`. Not yet done: the final `SUBMISSION.md` (a first draft exists) and the demo.
**Replaces:** an earlier, broader two-phase plan, removed from the repository on 2026-12-11.

## 1. What Phase 1 is

A local web app where accounting staff upload invoices, receive checked drafts, resolve flagged issues beside the original document, and confirm registration into the existing accounting system.

Four rules hold throughout:

- **A person confirms every registration.** Nothing is posted unattended.
- **Nothing is corrected automatically.** When the document and the arithmetic disagree, both values are shown.
- **It works on any invoice,** not only the 12 samples. Nothing in the running code refers to a sample file, invoice number or supplier.
- **The accounting API is used exactly as supplied.**

**Budget:** 12 hours of your own time. The brief expects 8, so the real figure is logged from the start and reported as spent, with agent run time stated separately. Scope is re-cut after the first milestone if the pace is slower than planned.

## 2. Coverage of the brief

Every request in `TAKE_HOME.md`, and the Phase 1 item that answers it. Item numbers refer to section 3.

| What the brief asks | Brief section | Answered by |
|---|---|---|
| Stop typing invoices in by hand | 1 | Items 2, 7 |
| Cut month-end overtime | 1 | Item 6 (fix only what is flagged), item 7 (confirm several at once) |
| Never pay the same invoice twice | 1 | Item 4 |
| "Something working" on the two months of samples | 1 | Item 9 (real run on all 12), item 10 (demo) |
| Any supplier layout; PDFs, copier scans, handwriting | 1 | Items 1, 2, 3 |
| Keep the current accounting system, through its API | 1, 3 | Items 7, 8 |
| Questions you could not ask, each with an assumption | 1 | Section 6 of this document |
| Required 1: read invoices into structured data | 5 | Item 2 |
| Required 2: a check you can explain | 5 | Item 3 |
| Required 3: register through the accounting API | 5 | Item 7 |
| Required 4: one documented start command | 5 | Items 8, 10 |
| Optional: review and correction screen | 5 | Item 6 |
| Optional: handling of low-confidence extractions | 5 | Items 2, 3, 5 |
| Optional: cost estimate and limits at scale | 5 | Item 9 |
| Match printed suppliers to the partner master | 3 | Item 4 |
| API behaviour unchanged | 3, 8 | Item 8 |
| ISO dates, whole yen, tax codes, listed supplier, at least one line | 4 | Items 2, 3 |
| All seven API error codes handled | 4 | Item 7 |
| Tax per tax code, rounded down | 4 | Item 3 |
| Python or TypeScript | 6 | TypeScript app; the supplied mock stays Python |
| Your own LLM key, with the choice explained | 6 | Open decision 1; item 8 |
| AI use expected, but not raw AI output | 6 | Item 10 (build record); every worker change is reviewed |
| 8 hours expected; say what was cut and why | 6 | 12 hours, reported; section 5 |
| Deadline one week from receipt | 6 | Open decision 2 |
| Source code as a repository or zip | 7 | Item 10 |
| `SUBMISSION.md`, eight sections, headings unchanged | 7 | Item 10; section 7 |
| Demo of three minutes or less, or screenshots | 7 | Item 10 |
| Five evaluation points: goal, automation line, verifying AI, API constraints, production risk | 2 | Section 1 rules; items 3, 4, 7, 9 |

## 3. Deliverables

### 1. Intake

- Upload one or many files in the app: PDF, JPG or PNG.
- Each file is stored unchanged with a fingerprint (a hash of its bytes), page count and timestamps.
- Files are processed independently. An unreadable, unsupported, password-protected or oversized file gets a status and a reason, and the others continue.
- A list shows supplier, invoice number, total, status and a short reason, with a count per status.
- Statuses: processing, ready, held, duplicate, registered, registration unknown, failed.

**Done when:** all 12 samples and one deliberately broken file each end with a recorded outcome, and uploading the same file twice does not create a second invoice.

### 2. Extraction

- Reads PDFs with a text layer, scan-only PDFs and images, all pages. The route is chosen from the file's content, never its name.
- Whether a PDF's embedded text is the document's own is decided from the file alone, before the model reads it, by how much text and how many amounts each page carries. A scan with a copier-stamped header is treated as a scan.
- Fields: supplier name, registration number, invoice number, issue date, due date, currency, subtotal, tax per rate, total, and for each line the description, quantity, unit, unit price, tax rate and amount.
- Handwriting is recorded separately from print, with its apparent meaning.
- The model also reports whether the document is an invoice, and which fields it could not read clearly.
- Conversion to the accounting format is done by code, with the printed value kept beside the converted one:
  - Japanese-era and slash dates become `YYYY-MM-DD`; an era date outside its era is rejected.
  - Amounts become whole yen; △, ▲ and minus signs become negative. An amount with misplaced separators is held, not guessed.
  - A tax rate becomes a tax code from the API's own list.
  - A blank quantity or unit price stays empty.
  - A missing unit becomes 式, marked "filled by rule".
- Model output that does not fit the expected structure is rejected as a processing failure, not guessed at.
- The first extraction is stored untouched. Second looks and edits are stored as later versions.

**Done when:** invoice 02 has 26 lines across two pages, 11 has converted era dates, 12 has −30,000, 05 keeps empty quantities, 01–03 keep their units, and Japanese text is intact in whatever is shown to the model and to the reviewer.

### 3. Checks

Each check produces a code, a plain explanation, and the printed and calculated values side by side.

1. Required fields are present and well-formed, with at least one line and currency JPY.
2. Dates are real, including dates typed by the reviewer, and the due date is not before the issue date.
3. Quantity × unit price equals the line amount, where both are printed.
4. The sum of the lines equals the printed subtotal.
5. The taxable amount per rate equals the printed base per rate, where printed.
6. Tax per tax code, rounded down as the accounting system does, equals the printed tax. A tax row with no rate, no amount or a repeated rate is held.
7. Subtotal plus tax equals the printed total, and the headline amount agrees.
8. For a PDF with its own text, the invoice number, dates, registration number and amounts must appear in that text.
9. Any handwriting sends the invoice to a person.
10. Any field the model could not read clearly sends the invoice to a person.
11. A document that is not an invoice, another currency, a fractional quantity or price, or a tax rate with no matching tax code is held.
12. A PDF carrying marks added in a PDF program (comments, drawings, sticky notes, stamps, form fields) is held, and each mark is listed for the reviewer with its page and any text. Web and email links are ignored. This is checked from the file, whichever model is used, because a computer-made PDF reaches the model as text only: a line drawn through the due date never reaches it.

A model confidence score on its own never makes an invoice ready. "Ready" means the accounting API will accept the invoice as it stands, and a test checks this against the unchanged API.

**Why these checks:** they repeat the accounting system's own recalculation before anything is sent, so a misread digit is caught early, and "the AI misread it" is separated from "the supplier's document is wrong".

**Done when:** invoice 09 shows 134,088 + 13,408 = 147,496 against the printed 147,497 and is held.

### 4. Supplier and duplicates

- The partner master and tax codes are fetched from the accounting API at run time.
- A supplier is matched by registration number, then exact name, then alias, after normalising character width and spacing.
- A name that matches with a different registration number goes to a person. So does a registration number that matches when the printed name is neither that partner's name nor a listed alias. The abbreviations ㈱ and (株) count as 株式会社, and ㈲ and (有) as 有限会社; company type before or after the name, and branch suffixes, do not.
- No match is held as "supplier not in accounting"; the nearest name is never chosen.
- The reviewer can confirm a supplier from the master only where the printed registration number, or failing that the printed name or a listed alias, supports it; the choice is recorded. An invoice from a supplier not in accounting stays held until the supplier is added there, whatever the reviewer selects.
- Duplicate guard, run before any write:
  - the same file fingerprint;
  - the same supplier and normalised invoice number (width, case, spaces, hyphen variants);
  - the same supplier, total and issue date, in this app or in accounting, shown as a warning for a person;
  - the accounting system's own list: "already registered" if amounts and dates agree, "conflict" if they differ.

**Done when:** invoices 01 and 07 produce one registration whichever is processed first, 10 is held, and with the brief's curl example registered first, 01 shows a conflict.

### 5. Second look at doubtful values

- Triggered when an arithmetic check (3–7) or the text check (8) fails. At most one per file.
- The model is asked what the document shows in that area, not to make the sums work.
- Both readings are kept and all checks are rerun. Anything unresolved goes to a person.
- It cannot change the outcome for handwriting, an unclear field or a missing supplier.

**Done when:** shown on a real misread if one occurs in the sample run; otherwise on a deliberately altered extraction, labelled as a test in the demo and the submission.

### 6. Review screen

- The original document sits beside the extracted fields. PDFs use the browser's own viewer; scanned images are fitted to the panel, with a link to the full size.
- Issues are listed in plain language with printed and calculated values.
- The reviewer can edit any field, add or remove a line, and pick the supplier. Saving reruns every check.
- A short written reason is required for every change except a line's description or unit, and to clear a handwriting, unclear-field or PDF-marks hold. That covers amounts, dates, the currency, the invoice number, the registration number and the supplier. It is stored with the record.
- A hold raised because a value is missing from a PDF's own text can also be cleared by a person, with a written reason, when the reading is right and the PDF's text is what differs.
- A plain list of versions and registration attempts shows the payload sent and the response.
- While an issue is open, registration is unavailable and the reason is shown.

**Done when:** invoice 08 can be resolved by choosing the printed or the handwritten date with a reason, and 04 by recording that the note changes nothing.

### 7. Registration

- A person confirms on an in-page step that lists each invoice, for one invoice or a selection of ready ones.
- Actions on one invoice never overlap, and an invoice that is registered, or whose registration is unknown, can never return to another status.
- Immediately before sending, the checks and the duplicate guard are rerun on the saved version.
- The payload sent, the response and the accounting ID are stored with the source file.
- The response is compared with what was sent: totals, dates and line count.
- Each API error has a plain message and a next step: `UNAUTHORIZED` (a setup problem, which stops the batch), `PARTNER_NOT_FOUND`, `UNKNOWN_TAX_CODE`, `DUE_DATE_BEFORE_ISSUE_DATE`, `DUPLICATE_INVOICE`, `AMOUNT_MISMATCH`, `VALIDATION_ERROR`.
- One failure does not affect the other invoices in a selection.
- No response or a timeout is marked "registration unknown" and is never retried automatically. A double click cannot send twice.

**Done when:** the seven ready samples return real accounting IDs, and repeating the action creates no second record.

### 8. Storage and start-up

- Documents, extractions, edits and results are kept in SQLite and a local folder, and survive a restart.
- Keys come from an environment file. An example file is in the repository; no secret is committed.
- `accounting_api.py` is the brief's code block, byte for byte. A test compares it with `TAKE_HOME.md`.
- One command starts everything. If an accounting API already answers at the configured address, the app uses it; otherwise it starts the bundled one. The address and key default to the brief's values.
- Without a model key the app still starts and says what is missing.
- The app never deletes accounting records and never re-sends earlier registrations on its own.

**Done when:** a clean copy starts with the one command, tested with port 8080 free, with port 8080 already serving the API, and with no model key.

### 9. Evidence

- Reference values for the 12 samples, checked by you, kept as test data only.
- A field-by-field comparison of the real extraction with that reference, including the misses.
- An outcome per file: invoice, result, how it was handled.
- Measured per invoice: processing time, tokens in and out, second looks. Cost per invoice and at 1,000 a month is worked out from these, with the price source stated and measured figures kept apart from estimates.
- The report of the real run is saved in the repository.
- Tests on arithmetic and tax rounding, date conversion, discount sign, duplicate key, supplier matching and malformed model output.
- Release checks:
  - the brief's curl example run first produces a conflict on invoice 01;
  - one invoice from outside the 12 goes through end to end;
  - the running code contains no sample file names, invoice numbers or supplier names;
  - the bundled accounting API is unchanged.

### 10. Submission

- Source delivered as a zip or by invitation to the repository, which is private. A clean unpack is tested, and it contains no secrets.
- README: prerequisites (Node, Python 3.9 or newer), the one command, key setup, how to reset, the note that restarting the mock clears its records, and file limits.
- `SUBMISSION.md`: headings unchanged, guidance text removed, about three to four pages, header filled in with real hours.
- A demo of three minutes or less, or screenshots, from a real run. Any replay or simulated failure is labelled.
- A build record kept from the start:
  - each worker brief;
  - each mistake found in agent or model output, and how it was caught;
  - each alternative rejected, and why;
  - the hours log.

## 4. Expected results on the 12 samples

These come from reading the files by hand. They are not measured results.

| File | What it contains | Expected outcome |
|---|---|---|
| `invoice_01.pdf` | Text PDF, 3 lines, one lump-sum line | Ready |
| `invoice_02.pdf` | Text PDF, 2 pages, 26 lines | Ready |
| `invoice_03.pdf` | Text PDF, mixed 8% and 10% tax | Ready |
| `invoice_04.jpg` | Scan, slash dates, handwritten "received 1/20" note | Held for handwriting; ready once the reviewer records that the note changes nothing |
| `invoice_05.jpg` | Scan, lump-sum lines with no quantity or price | Ready |
| `invoice_06.jpg` | Scan, supplier printed under an alias | Ready |
| `invoice_07.jpg` | Skewed low-resolution scan of invoice 01 | Duplicate; no second registration |
| `invoice_08.jpg` | Scan, handwritten due-date change to 3/15 | Held for handwriting; the reviewer chooses the date and records why |
| `invoice_09.pdf` | Scan-only PDF; printed total 147,497, calculated 147,496 | Held because the amounts disagree |
| `invoice_10.jpg` | Scan, supplier not in the partner master | Held because the supplier is not in accounting |
| `invoice_11.jpg` | Scan, Japanese-era dates | Ready |
| `invoice_12.jpg` | Scan, discount line of −30,000 | Ready |

Seven ready, one duplicate, four held. Either 01 or 07 may be the registered copy, depending on which is processed first.

## 5. Not in Phase 1

- Recovery of jobs interrupted by a restart; an interrupted file is rerun.
- Automatic reconciliation of a lost response; Phase 1 marks it unknown and stops.
- Unattended posting.
- Search, filters, highlighting of source regions.
- Intake from email or a folder; HEIC, TIFF and Office files.
- Logins, roles and several reviewers at once.
- A full Japanese interface.
- Splitting several invoices out of one file.
- More than one model provider, or an OCR fallback.
- An accessibility audit and load testing.

Suggested order for "another 8 hours":

1. **Lost-response reconciliation and restart recovery.** It closes the remaining route to a double registration.
2. **A larger checked set of invoices, then unattended posting for routine ones.** This removes most of the confirmation work, but needs evidence first.
3. **Intake from email or a shared folder.** It removes the manual collection of files.

## 6. Assumptions for section 2 of the submission

| What you wanted to ask | Assumption | Why |
|---|---|---|
| Who may approve an entry into accounting? | One reviewer confirms every registration. | The client asked to see it working first; unattended posting has to be earned with evidence. |
| Does a handwritten note override the printed invoice? | Never automatically; any handwriting goes to a person. | Reading a note does not establish who wrote it or with what authority. |
| May a one-yen difference be corrected? | No. Both figures are shown and the invoice is held. | A document that agrees with itself is not thereby correct; the supplier may need to reissue it. |
| What if a supplier rounds tax differently from the accounting system? | Held, with both figures shown. | The accounting system accepts only its own rounding. |
| What if the supplier is not in accounting? | Held until someone adds the supplier there. | The API cannot add one, and choosing a similar name risks paying the wrong company. |
| Same invoice number, different amounts? | Held as a conflict. | It may be a corrected reissue or a mistake; only a person can tell. |
| What unit should be entered when none is printed? | 式, marked "filled by rule". | The API requires a unit, and it carries no financial meaning. |
| Is there one invoice per file? | Yes, of any page count. | True of all 12 samples. |
| May invoices be sent to a cloud AI service? | Yes for this trial; a decision for the client in production. | Invoices hold supplier and bank details. |
| How many invoices arrive each month? | Up to about 1,000. | The figure the submission template uses. |
| Which language should the screen use? | English labels, with Japanese invoice content unchanged. | Keeps the demo readable for evaluators. |
| Are other currencies or fractional quantities needed? | Held; the API accepts only whole yen and whole numbers. | Forcing them in would lose information. |

## 7. Where each submission section gets its content

| `SUBMISSION.md` section | Content comes from |
|---|---|
| Header | Name, date, logged hours with agent run time stated separately, how to run |
| 1. Understanding the request | Written by you; section 1 here is a starting point |
| 2. What you would have asked the client | Section 6 |
| 3. Scoping decisions | Sections 3 and 5 |
| 4. Design and technology choices | The flow in section 3; the model choice and rejected alternatives from the build record |
| 5. How you used AI, and how you checked it | The build record; the reference comparison from item 9 |
| 6. Integrating with the accounting system | Outcome per file from item 9; error handling from item 7 |
| 7. Cost, limits, and risk in production | Measurements from item 9, plus the written answer below |
| 8. What you would do with another 8 hours | The three items in section 5 |

**"How you would find out if something was registered incorrectly":** each registration keeps the source file, the payload sent and the response together, the response is compared with the payload at once, and the app's records can be compared with the accounting system's list at any time. The limits to state are that the list holds totals and a line count only, and that the API cannot amend or delete a single record, so prevention matters more than detection.

**"Where this breaks first":** written after the evidence run, from what actually failed or slowed. Candidates to test against the measurements are the model provider's rate limit, long invoices such as the 26-line sample, low-resolution scans and handwriting, one reviewer confirming every invoice at 1,000 a month, and PDFs whose embedded text came from OCR, where the PDF-text check is not independent of the model.

**Known limits to state in the submission:**

- On scans and images, nothing independent checks the invoice number, registration number or dates. The protections are the model's unclear-field flag, the supplier and duplicate checks, and the person who confirms.
- A PDF whose own text is very short and has no comma-grouped amounts is read as a scan, so it gets a scan's checks and not the PDF-text check.
- Where a PDF's text came from OCR, the PDF-text check is not independent of the model.
- Marks merged permanently into a computer-made page, for example by printing an annotated PDF to a new PDF, can be neither seen by the model nor detected by the app.
- A quantity printed with three decimals, such as `2.000`, is held for a person, because a comma misread as a dot is a likely error.
- A reviewer who gives a reason can still register a duplicate under an edited invoice number. The app records the reason; it cannot judge it.

## 8. Build order

1. **Model trial, then one invoice end to end:** upload, extraction, checks, confirmation, accounting ID. The pace is measured here and the scope re-cut if needed.
2. **All sample types:** every check, supplier matching and the duplicate guard.
3. **Review screen and second look.**
4. **Start-up hardening, the evidence run, tests and release checks.**
5. **Submission:** README, `SUBMISSION.md` and the demo.

## 9. Material already collected

Found on 2026-12-10 while analysing the samples.

- **Two real cases of an AI tool reading the samples wrongly:**
  - A PDF reader returned invoices 01–03 without the unit column. Decoding the PDF text directly showed the units are there.
  - A page renderer produced images of invoices 01–03 with no Japanese characters, because those PDFs name a Japanese font without embedding it.
- **Facts confirmed by running hand-read values through the supplied API's own validation code:**
  - It accepts 9 of the 12 as printed.
  - It rejects 07 as a duplicate, 09 for an amount mismatch (it accepts 147,496), and 10 for an unknown supplier.
  - It accepts 08 with either due date.
  - Its duplicate match is on exact text, so a trailing space or full-width digits pass as a new invoice.
- **The brief's own curl example** uses invoice number `YM-2026-0107` with different amounts from the real invoice 01.
- **A third case of AI output being wrong, from the build itself (2026-12-11):**
  - The coding agent's first build passed its own 69 tests. A separate reviewing agent, told to attack it, then reproduced 11 defects against the unchanged accounting API, including two ways to register the same invoice twice.
  - One of the fixes introduced a regression: a text PDF misread in most of its key values was classed as a scan and skipped the check meant to catch it. This traced to the orchestrator's own instruction, and the re-review caught it.
  - The build ended at 96 tests after four fix rounds. The findings are in `InvoiceOps_Adversarial_Review.md`, and each mistake is listed in the repository's `docs/build-record.md`.

## 10. Open decisions

1. **Annotations on digital PDFs.** Decided on 2026-12-11: a PDF carrying marks added in a PDF program is held for a person (check 12). Tested first on three models: a typed comment reached all three as text, while a line through the due date and a sticky note reached none of them; the same model saw the line when given a picture of the page.
2. **Submission details, settled when submitting:** the deadline, the hours spent, name and date, how the reference values are described, and how the code is delivered (a zip or an invitation, since the repository is private).
3. **The invoice from outside the 12.** One generated in a different layout was read correctly by both models. A real one would be a better test.
4. **Moving the code into the user's own checkout,** still uncommitted. Until then it lives only in the builder's working folder.
