# InvoiceOps

A local web app that reads Japanese supplier invoices with an LLM, checks them, lets a person
review them beside the original, and registers them in the accounting system through its API.
In the review UI, a person confirms each selection. The separate evidence tool can post a
pre-authorized batch with `--register`. The app never adjusts amounts to make them balance.

**Quick evaluation.** Run `npm start` from the repository root or the extracted ZIP. Open <http://localhost:3100>.
The [demo](docs/demo/README.md) shows the current confirmation screen with fixed readings and an earlier live run. For a repeatable check
without model charges, run `npm test` after installation. It exercises the real bundled
accounting API with fixed readings. The tests in `test/approval.test.ts`, `test/accounting-review.test.ts`
and `test/remediation.test.ts` check what reached the ledger after edits, competing confirmations and corrected reissues.

## Experimental evidence

[Submission](SUBMISSION.md) · [Current comparison](docs/evidence/2026-12-14/README.md) · [Replay dashboard (open locally)](docs/evidence/2026-12-14/Results.html) · [Live study](docs/evidence/2026-12-13/Findings.md) · [Reference review](docs/evidence/2026-12-13/study/Reference-review.md)

**Live study, December 13.** On an earlier build, GPT-6 Luna read all 12 original files with one conditional reread.
Seven were ready, four held and one a duplicate. The files represent 11 distinct invoices.
AI agents prepared and reviewed the reference. No person verified it. The study made no accounting posts.
Gemini and Qwen trials were incomplete.

**Offline replay, December 14.** Compared with `caecf94`, the checks at `1f74867` held two more
Gemini PDF readings for missing units in both intake orders. Of 612 paired decisions, 608 stayed
the same. Unsafe ready proposals fell from ten to six. No payload changed. These are repeated
comparisons on the same 12 files. The replay used saved first readings without new model calls,
conditional rereads or registration. Luna kept all 12 original-file decisions. On the first matched image pass,
Luna alone made six files ready, with no incorrect proposals among them. Adding Terra to all 12 files
or to seven selected files changed no decisions. A second reader could only block readiness.

**Pilot decision.** Keep Luna and review each original. Test Terra next on unseen originals.
On matched images Terra and Sol agreed with all 462 normalized reference cells across three passes.
Sol preserved four more literal strings per pass and one more note detail across the three passes.
At the observed mix, Sol's first-pass fees project to about $6.15 more per 1,000 invoices than Terra's.
Reviewer time and corrections remain unmeasured.

**Historical material.** The [December 11 scope](docs/phase-1-scope.md) and [build record](docs/build-record.md)
preserve the original plan and decisions as they evolved. The [current workflow](#using-it) and
[implementation notes](docs/architecture.md#review-consistency-and-recovery-2026-12-13) describe the delivered behavior.
The December 13 study supersedes the [December 11 Luna and Sol comparison](docs/evidence/model-comparison.md)
for model selection. The earlier runs included mock registrations and used a different 460-field measure.
Use the [December 13 reference review](docs/evidence/2026-12-13/study/Reference-review.md) for the unresolved amendment on 08.

**Reproduce both versions.** From the extracted project root, install the locked dependencies once.
The [navbar delivery verifier](docs/evidence/2026-12-14-navbar/README.md) checks all 30 source files,
then restores the three original screen files in a temporary folder for the published replay.
The Python step runs offline without Git history, credentials or a running app.

```sh
npm ci
python3 -B docs/evidence/2026-12-14-navbar/regenerate.py
```

The [December 14 instructions](docs/evidence/2026-12-14/README.md) require the original screens at
`1f74867`. The [December 13 instructions](docs/evidence/2026-12-13/Methods.md) apply only to the
[matching December 13 source](docs/evidence/2026-12-14/README.md#reproduce-the-historical-delivery). Seven files
changed afterwards. Running that older script directly on this version will correctly fail its integrity check.

See the [historical dashboard](docs/evidence/2026-12-13/Results.html), [cost and token totals](docs/evidence/2026-12-13/tables/coverage.csv), [monthly estimates](docs/evidence/2026-12-13/tables/monthly-from-live.csv) and [review workload](docs/evidence/2026-12-13/tables/review-burden.csv).

## Prerequisites

- **Node.js 22.18 or newer** (tested on 24.13). The app runs TypeScript directly with Node's
  built-in type stripping and uses Node's built-in SQLite; nothing is compiled.
- **Python 3.9 or newer** for the bundled accounting API (`accounting_api.py`) and evidence replay.
- An **OpenAI API key** for reading invoices. Without one the app starts and works, but a valid
  uploaded file ends as "failed: model key not configured".

## Start

```bash
cp .env.example .env      # optional for a first look; needed to set OPENAI_API_KEY
npm start
```

Copying `.env.example` is optional for a first start with no key: `npm start` runs without a `.env`,
and the app opens and works, but each valid uploaded file ends as "failed: model key not configured".

Open <http://localhost:3100>.

`npm start` is the one start command. From a clean checkout it:

1. installs dependencies (`npm ci`) if they are missing or out of date;
2. uses the accounting API if one already answers at `ACCOUNTING_API_URL`
   (default `http://localhost:8080`), otherwise starts the bundled `accounting_api.py` on
   127.0.0.1:8080 (this computer only; see "Security and delivery");
3. starts the app, and says plainly if the model key is missing;
4. warns if `.env` can be read by other users on this computer, and says how to fix it.

To run the accounting API by hand instead, `python3 accounting_api.py` still works. Note that
started this way it listens on **every network interface** (port 8080), so other computers on the
same network can reach it; `npm start` serves the same module on 127.0.0.1 only. Stopping it
with Ctrl+C prints Python's KeyboardInterrupt traceback, because `accounting_api.py` must stay
byte-identical to the brief; this is expected, not a crash. `npm start` stops it quietly.

Ctrl+C stops the app and the accounting API if `npm start` started it. An accounting API that was
already running is left alone.

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Model key. |
| `OPENAI_MODEL` | `gpt-6-luna` | Choose a model that accepts PDF and image input and structured outputs. See the [December 13 comparison](docs/evidence/2026-12-13/Findings.md). |
| `OPENAI_REASONING_EFFORT` | `medium` | Sent to the model as `reasoning.effort` (for example `low`, `medium`, `high`). Leave it empty or set `none` to leave the setting out, which a model without reasoning needs: set this when you switch `OPENAI_MODEL` to such a model, or it rejects every request. |
| `ACCOUNTING_API_URL` | `http://localhost:8080` | Accounting API address (from the brief). |
| `ACCOUNTING_API_KEY` | `demo-key-1234` | Accounting API key (from the brief). |
| `DATA_DIR` | `data` | Dedicated folder for this instance. Stop the app before reset. Keep other files elsewhere. |
| `APP_PORT` | `3100` | Port of this app's screen. |
| `MAX_QUEUED_FILES` | `50` | Most files that may wait to be read at once. A further upload or "read again" is refused (HTTP 429) until some are read. |
| `MODEL_CALLS_PER_DAY` | `500` | Most model calls per calendar day of this computer's local time zone, first readings and second looks together, counted from the database (a restart does not reset it). When reached, a file is not sent to the model: it ends as failed with a message naming this setting, and can be read again the next day or after raising the value and restarting. `/api/status` shows the calls left today. |
| `WORKERS` | `2` | How many files are read by the model at the same time. |
| `ACCOUNTING_TIMEOUT_MS` | `10000` | How long to wait for the accounting API before a registration is recorded as "unknown". |

Numeric settings (`APP_PORT`, `WORKERS`, `MAX_QUEUED_FILES`, `MODEL_CALLS_PER_DAY`,
`ACCOUNTING_TIMEOUT_MS`) must be whole numbers of 1 or more; anything else stops start-up with a
message naming the setting.

**The daily ceiling follows this computer's clock.** `MODEL_CALLS_PER_DAY` counts calls by the
computer's local date, so the count starts again at local midnight. On a server, set the time zone
the team works in (for example `TZ=Asia/Tokyo`); on a server left in UTC the count would restart at
09:00 in Japan.

**Retries.** A model call that fails with a connection error, a timeout of the HTTP request (408), a
conflict (409), rate limiting (429) or a server error (5xx) is retried twice by the OpenAI SDK, with
a short increasing wait (about 0.5 s, then 1 s, or as long as the provider asks). Each attempt may
take up to 5 minutes. If it still fails, the file ends as "failed" with a plain reason and can be
read again ("Read again" on its page). The daily ceiling counts the call once, retries included.

`.env` is git-ignored. Never commit a key.

## Using it

Open **Connections** in the header to see the model, accounting API address and connection status.
Press Escape or click outside to close the dropdown. Setup problems stay visible. **Offline replay** identifies recorded
readings when using a replay adapter. The test server displays **TEST STUB** for hand-written data.

1. **Upload** PDFs, JPEGs or PNGs on the list screen. Each file is stored unchanged with its
   SHA-256 fingerprint; the same file uploaded twice is recognised and not added again.
2. Each file is read by the model and checked. The list shows supplier, invoice number, total,
   status and the reason, with a count per status: processing, ready, held, duplicate,
   registered, registration unknown, failed.
3. **Review** every invoice you intend to register. Ready means the checks passed and a person
   still needs to approve it. Compare supplier, number, dates, line items, tax, total and marks
   against the original, including the margins of scans. Open the row or its file name (by keyboard: Tab to the file
   name, then Enter; every field has a name a screen reader announces): the original is shown (PDFs in the browser's own viewer, images fitted to the panel with a full-size link)
   beside the extracted fields and the issues (printed and calculated values side by side).
   Edit fields, add or remove lines and tax rows, pick the supplier from the accounting system's partner list
   (one the invoice's registration number, or failing that its printed name, supports),
   or clear a hold that only a person can clear (handwriting, marks added to a PDF, unclear
   fields, a possible duplicate, two readings that differ, PDF text that differs from a correct
   reading). Record a reason when clearing a hold or changing any field except an ordinary
   description or unit. A correction to a flagged unit also requires a reason.
   Saving keeps every earlier version and runs every check again. A registered invoice, or
   one whose registration is unknown, can no longer be edited or re-checked.
4. **Register** one invoice from its review screen, or select ready invoices on the list and
   press "Register selected". A confirmation step on the page lists each invoice (supplier,
   invoice number, issue date, due date and total). When the list refreshes, only unchanged
   versions stay selected. Review changed rows and select them again. Changing the selection
   closes an open confirmation. Only Confirm sends the selection. Each invoice is checked again against the accounting system's
   own list, immediately before sending. Changes disable registration and recheck until
   saved or undone. Stale approvals are skipped. A stale save leaves the form intact for
   comparison with a fresh copy. A read or write authorization failure stops the selection.
   Review each batch result. If a successful receipt differs, the result names the accounting
   ID and shows each value sent and returned. Check the record with accounting. Do not resend.
   The accounting system's reply and the invoice's new status are saved together, in one database
   transaction: after a crash or restart, an invoice the accounting system confirmed is shown as
   registered, and one whose sending was interrupted is "registration unknown" and is never sent
   again. Check with accounting using supplier, invoice number, dates, total and the attempt
   history. An empty list after a restart does not prove the original request failed.

A review save accepts full-width digits and properly grouped thousands. A malformed nonblank
number is rejected and stays in the form. A dot followed by three digits is ambiguous even
when typed. Establish the intended value, enter it unambiguously and explain the change.
Only leave quantity or price blank when absent. Removing an unrelated row keeps an unreadable
price on its own line. Check line and tax text warnings again after changing the row layout.

**Exception decisions.** Correct transcription against the original with a reason. A receipt
stamp may change nothing. Record that decision. Establish who authorized a handwritten date
before applying it. Refer a genuine one-yen discrepancy or a conflicting reissue to accounting
for supplier clarification. Keep uncertain items held. Resolve missing suppliers in the master.
Confirm with accounting that the visible default unit 式 is acceptable for this pilot.
For a false non-invoice classification, refer the source for manual review outside the app.
Uploading identical bytes returns the existing record. An earlier failed output on a successful
retry is labelled as history.

## What is checked

- Required fields are present; dates are real `YYYY-MM-DD` dates (including dates a reviewer
  typed) and the due date is not before the issue date; Japanese-era dates must fall inside
  their era.
- Quantity × unit price = amount; the lines add up to the subtotal; the taxable base per rate;
  tax per tax code, rounded down as the accounting system does; one tax row per rate, each with
  a rate and an amount, and the rows' total equal to the accounting system's calculation;
  subtotal + tax = total; the headline amount equals the total.
- Amounts must be written with correctly grouped thousands; `1.000` (a dot and three digits) is
  held as unreadable rather than guessed.
- For text PDFs the initial reading is checked for occurrences of invoice and registration
  numbers, printed dates and selected amounts. Amounts must match as complete signed values.
  A credit cannot support a charge, and a decimal prefix cannot support an integer. A clear
  invoice-number label can contradict an unrelated product code. These checks do not prove
  field identity. Edited values are shown as reviewer changes and generally skip occurrence
  checks, except for the supplier registration number. Text classification is decided from the file
  page by page: it is a text PDF when at least one page by itself has three amounts written with
  thousands commas (counted with spaces removed) or 200 visible characters. A copier's header on
  each page of a scan has neither, so that PDF is treated as a scan. The decision and its reason
  are shown on the review screen. If the reading is right and the PDF's text is what differs
  (letter-spaced digits, OCR errors), a person can clear the hold with a written reason; the
  acknowledgement names the values it covers, and any other value that goes missing is held again.
- The reported page count must equal the PDF page count or one for an image. Check the entire
  original for missing or extra entries and record a reason for any mismatch. A matching count
  alone cannot establish that the reader saw every line.
- When no unit is read, the app shows 式. On a lump sum with both quantity and unit price
  blank, those fields stay blank and the default is informational. If either field has a
  value, including zero, check the unit on the original. Enter the correct unit or explicitly
  confirm 式 for the flagged lines with a reason. Editing a reviewed line reopens the check.
- Marks added to a PDF in a viewer (typed comments, drawings, sticky notes, stamps, highlights,
  form fields and the like) are read from the file at intake, independently of the model, and the
  invoice is held for a person; web links and pop-ups are ignored. Each mark is listed on the
  review screen with its page, kind and any text, such as a sticky note's hidden contents. Some historical readings missed
  marks. Their presence is checked directly without assuming how the provider renders a page.
- Reported handwriting, unclear fields, not-an-invoice, other currencies, fractions and unknown tax rates
  are held for a person. A tax rate is read from "10%", full-width "１０％", "税率10%", or with a
  word: "10 percent", "10 per cent", "10 pct", "10パーセント". A bare "10" or a rate in words
  ("ten percent") is not guessed: it is held as unreadable. Amounts may carry ¥, 円 or the code JPY before
  or after the number ("JPY 3,850", "3,850 JPY"); any other currency code is held.
- **Second look.** When an arithmetic or PDF-text check fails, the model is asked once more what
  the document shows, without being told the first reading or the sums. If a value is read
  differently, both readings are kept and the invoice is held (READINGS_DIFFER) for a person. The
  draft keeps the reading that independent evidence supports: for the registration number, the one
  that matches the partner-master entry whose name or alias is the printed supplier name; for a PDF
  with its own text, the one found in that text. With no such evidence, or evidence pointing both
  ways, the draft keeps the first reading. It never picks the reading that makes the sums add up,
  which could hide a real error on the document. The issue shows both readings, which one is in the
  draft and why. A second reading must answer every requested field exactly once.
  A missing, repeated or extra answer leaves the first hold in place. Unclear replies do
  not count as agreement. Agreement alone cannot identify who made an error.
- Suppliers are matched by registration number, exact name or listed alias, never the nearest
  name, after folding character width, spaces and the abbreviated legal forms ㈱/(株) → 株式会社 and
  ㈲/(有) → 有限会社. The position of the legal form is kept and branch suffixes are not removed, so
  山田製作所株式会社 or 株式会社山田製作所 本社 does not match 株式会社山田製作所. A registration number that belongs to a partner is held if the printed name is neither
  that partner's name nor a listed alias; a reviewer clears it by choosing that partner with a
  reason.
- **A reviewer's supplier choice must agree with the invoice.** With a well-formed registration
  number, the chosen partner must have that number; with none, the printed name must be the
  partner's name or a listed alias. Otherwise the invoice is held (SUPPLIER_CHOICE_CONTRADICTED),
  and no acknowledgement clears it: an invoice from a supplier that is not in accounting stays held
  until the supplier is added there. An alias helps when the number is absent. It cannot
  override a conflicting valid registration number. A misread registration
  number can be corrected with a written reason; on a PDF with its own text it is still checked
  against that text. On scans, changing to a different registration number needs support
  from the original name or alias. Editing both fields cannot manufacture that support.
- The same bytes return the existing file. For a supplier and normalized invoice number,
  an existing local send takes precedence over read order. A pending or uncertain attempt
  blocks another copy. A successful attempt still counts after the mock loses its list.
  A known rejection permits a new decision after correction and fresh checks. This guarantee
  covers one retained local database. Other accounting clients can race the final request.
  For unsent copies, the first completed reading takes precedence only when the currency,
  dates, totals, tax groups and ordered lines agree. The comparison includes descriptions,
  quantities, units, unit prices, amounts and tax rates. A conflicting headline or unresolved
  evidence on either copy also blocks posting. Compare both originals and consult accounting
  about genuine reissues. The accounting list exposes dates, amounts and line count but no
  individual lines. A matching summary cannot establish that line details agree.
  Different numbers with the same supplier, total and issue date require a recorded decision
  for each affected invoice. Both local rows refresh when the match appears or disappears.
  A new match or a change to the local details being compared requires a fresh decision.
- A masked invoice identifier or line is held for manual review. A valid business identifier
  that resembles a credential can trigger this protection. A placeholder cannot be posted.
- Dates must be real and year zero is invalid. Only a recognized Japanese weekday suffix is
  ignored. Ambiguous, signed or unsupported tax rates are held. A printed but unreadable
  line rate remains blank for correction. Only a missing rate can inherit the sole invoice
  rate. Unsafe numeric integers are rejected before the value could silently round.

See `src/checks.ts` and `src/duplicates.ts`; each rule carries a comment explaining why.

**Known limit.** When a PDF's text was added by OCR (a "searchable" scan) rather than written
by the document's author, the PDF-text check is not independent of the model: the same text is
given to the model, so an OCR error in the invoice number, a date or the registration number can
be copied by the model and then "confirmed" by the check. The arithmetic checks do not cover
those fields. This cannot be tested without a model key.

## Limits

- PDF, JPEG or PNG uploads are classified by content. The HTTP body ceiling is 50 MiB.
  Processing is limited to 20 MiB per file and 20 PDF pages. Page count is checked before
  traversing pages. Signature-only images fail locally. The app does not fully decode images locally. Damaged or encrypted PDFs may fail before a model call. An
  empty file is recorded as "the file is empty"; a file named .pdf, .jpg, .jpeg or .png whose
  content is none of these is recorded as such (damaged or renamed), and any other file as an
  unsupported type. The type always comes from the content, not the name: a valid PDF
  uploaded with a .jpg name is accepted and read as a PDF.
- One invoice per file.
- Amounts must be whole yen; other currencies and fractional quantities are held.
- Marks merged permanently into a computer-made page, for example by printing an annotated PDF to
  a new PDF, lose their annotation metadata. A model may miss the visible changes.
- A PDF whose own text is very short and has no comma-grouped amounts on any page is read as a
  scan: it gets the same checks as a scan, not the PDF-text check.
- On scans and images nothing independent checks the invoice number, the registration number or
  the dates. The protections there are the model's own unclear-field flag, the supplier and
  duplicate checks, and the person who confirms the registration.
- A number printed with a dot and exactly three decimals (`2.000`) is held as unreadable, for
  amounts and quantities alike: a comma misread as a dot is a likely error, and a quantity with
  no unit price has no arithmetic check. Invoices that print quantities to three decimals are
  therefore held for a person.

## Not production-ready yet

This is a working demonstration for one person on one computer. Before live use (details in
`docs/build-record.md`, "Principal review"):
- **Identity and roles:** no login, reviewer attribution or second approver.
- **"Registration unknown":** held safely, never resent, but there is no reconciliation workflow.
- **Data:** no retention, deletion or backup rules; whole invoices go to a cloud model, which needs the client's approval and data-processing terms.
- **Accounting system:** the bundled mock keeps records in memory; a real, persistent system and a divergence check are needed.
- **Second look:** re-reads every number on the invoice, not only the failed area, so its cost is not bounded by the problem.
- **One process:** queues and the daily call budget live in one process; several workers would need durable jobs and transactional budget reservations.
- **Scans:** a consistent false reading or withheld handwriting can pass every check; only the person comparing with the original catches it (`docs/security.md`).

## Security and delivery

- The app answers only on this computer: requests must be addressed to `127.0.0.1`, `localhost`
  or `[::1]` on the app's port (others get 421), which stops DNS-rebinding pages.
- Browser requests have origin checks. Every request other than GET or HEAD must carry
  the header `X-InvoiceOps-Request: 1` and, if the browser sends an Origin, come from the app's own
  address; JSON requests must be `application/json`. A page on another site therefore cannot
  upload, review or register (a plain form or a `no-cors` fetch cannot set that header).
- Pages are sent with a Content-Security-Policy that allows only the app's own scripts, styles,
  images and frames, plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
- The app limits queued work and logical calls. At most `MAX_QUEUED_FILES` files wait at once (uploads and "read again"),
  and at most `MODEL_CALLS_PER_DAY` logical calls are reserved per local day. SDK retries and token costs vary.
- Model errors are stored and shown as fixed sentences (with the HTTP status and the provider's
  short error code at most), never the provider's text; anything that looks like a key, and any
  piece of 8 or more characters of the configured key (also when broken by spaces or line breaks),
  is removed before text is stored or logged. A key containing a space or a line break is reported as
  malformed, without showing it.
- `data/` is created readable by your user only (0700), and the database and stored files 0600.
- The model is asked to flag text addressed to an AI. A reported unclear field holds the invoice. Detection can fail. Threats, tests and remaining risks:
  `docs/security.md`.

**Delivery.** Share the reviewed Git revision or a source ZIP of that revision. For a ZIP, include only the intended
source, samples, documents, demo, tests, lockfile and hidden project files including
`.env.example`, `.gitignore` and `.agents/skills/`. Exclude local settings, `.env`, data,
version-control metadata and installed dependencies. A Git archive includes only committed
content. Check that the intended revision actually contains the app before sharing a link.
Extract the exact archive in an empty folder, open `SUBMISSION.md` and the screenshots,
and verify startup and all five checks there.

## Reset

```bash
npm run reset
```

Stop the app first. Reset refuses unexpected directory entries, links and open SQLite
side files. It removes only recognized InvoiceOps files in a dedicated directory. This clears local data (`data/`: the SQLite database and the
stored files). It does **not** touch the accounting system: this app never deletes accounting
records. The bundled accounting API keeps its records in memory only, so **restarting it clears
them** (or call `DELETE /invoices` yourself). If you reset one but not the other, the app's
"registered" records and the accounting system's list will no longer match.

A reset also deletes the record of today's model calls, so the daily ceiling
(`MODEL_CALLS_PER_DAY`) starts again from zero after it: the ceiling protects against runaway use
of a running app, not against someone who resets it on purpose.

## Tests

```bash
npm test          # unit and end-to-end tests; no model key needed
npm run typecheck # TypeScript type check (dev dependency)
npm run lint      # lint rules and import order (Biome)
npm run format    # format every file (Biome); npm run format:check only reports
npm run test:browser  # the screens in headless Chrome: keyboard access, accessible names, unsaved edits
```

`npm run test:browser` needs Google Chrome (set `CHROME_PATH` if it is not in the usual place); it
starts the app with the test stub on a free port and a throwaway browser profile.

Biome's settings are in `biome.jsonc`; the two rules switched off for tests and the evidence tool
carry their reason there.

End-to-end tests run the unchanged `accounting_api.py` on a free port and use a **test stub** in
place of the model: hand-written readings under `test/fixtures/model-output/`. Stub results test
the app's logic only; they are not model results. The stub is wired in only from test code; the
app always uses the real model adapter. `node --disable-warning=ExperimentalWarning test/support/serve-with-stub.ts`
serves the screens with the stub (port 3200) for clicking through without a key; its header
says "TEST STUB".

Release checks in `test/release.test.ts`: `accounting_api.py` is byte-for-byte the code block in
`TAKE_HOME.md` section 8; the running code contains no sample file name, invoice number, supplier
name or registration number; no secrets. In `test/samples.test.ts`, because it needs the app
running: with the brief's curl example registered first, invoice 01 is held as a conflict.

## Evidence run (needs a model key)

This is a paid operation. Use a fresh, dedicated instance and a stated call budget. With the app running, the command is

```bash
npm run evidence -- --folder invoices --reference test/fixtures/reference_values.json \
  --price-in <USD per M input tokens> --price-out <USD per M output tokens> --price-source "<where and when>"
```

It uploads every file, waits for the outcomes, and writes `docs/evidence/evidence-run-*.md` and
`.json`: outcome per file, measured processing time, tokens in/out, second looks, a
comparison of selected converted fields with AI-generated references. These references lack
human verification. The current evaluator also checks tax row count and distinguishes a
defaulted unit from a transcribed unit. It lists critical checks separately, including missed
expected holds, page count, supplier, total and headline consistency. Historical scores use
the earlier evaluator. `--register` authorizes all ready rows up front without the screen
confirmation. Use it only on a dedicated mock with explicit permission to register.
Prices per million tokens are on the model's page in OpenAI's documentation
(<https://developers.openai.com/api/docs/models>); state the page and the date in
`--price-source`. OpenAI counts reasoning tokens as output tokens, so they are included in the
output figure.
It refuses to run without a real model. `test-inputs/outside-layout-01.png` is a generated invoice
in a layout unlike the samples, for the "one invoice from outside the 12" check.

## Layout

Where each part of the code lives, the patterns new code must follow, a test index by domain and
every setting: `docs/architecture.md`. Guidance for coding agents: `AGENTS.md`.

To use another model provider, write one file like `src/extraction/openai.ts` implementing
the `Extractor` interface in `src/extraction/extractor.ts`, and create it in `src/main.ts`.
