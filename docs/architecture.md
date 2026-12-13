# Architecture

How the code is laid out and the patterns new code must follow. The rules themselves, with their
reasons, are in `AGENTS.md`; the history of each decision is in `docs/build-record.md`.

## Files

- `src/main.ts`: entry point; loads the settings and always uses the real model adapter.
- `src/config.ts`: settings from the environment (`loadConfig`, `ConfigError`); see "Settings".
- `src/app.ts`: HTTP server, `checkRequest`, routes in `route()`, security headers, restart recovery.
- `src/pipeline.ts`: `Pipeline`: intake (`accept`), queue, reading, `evaluate`, second look; queue cap
  (`QueueFullError`) and daily model-call ceiling.
- `src/pdf.ts`: PDF text, page count and marks added in a viewer (`readPdf`); text or scan
  (`classifyTextLayer`).
- `src/extraction/extractor.ts`: the provider-neutral `Extractor` interface and `ExtractionError`.
- `src/extraction/openai.ts`: the OpenAI adapter; provider errors become fixed sentences.
- `src/extraction/prompt.ts`: the extraction and second-look instructions.
- `src/extraction/schema.ts`: the output schema and `validate`.
- `src/normalise.ts`: printed text to numbers and dates (`parseAmount`, `parsePercent`, `parseDate`).
- `src/convert.ts`: a model reading to a `Draft` (`toDraft`).
- `src/checks.ts`: every check and hold (`runChecks`), with `clearWith` for holds a person can clear.
- `src/supplier.ts`: partner matching (`matchSupplier`).
- `src/duplicates.ts`: duplicate keys and guards against this app and the accounting list.
- `src/readings.ts`: which reading the draft keeps when the second look disagrees (`chooseReading`).
- `src/review.ts`: a person's edits and acknowledgements (`saveReview`, `ReviewError`).
- `src/payload.ts`: the accounting API payload (`buildPayload`).
- `src/accounting.ts`: the accounting API client (`AccountingClient`).
- `src/registration.ts`: sending to accounting (`Registrar`).
- `src/db.ts`: the SQLite store (`Store`), statuses and `FINAL_STATUSES`.
- `src/redact.ts`: removes key-like text before anything is stored or logged (`redact`).
- `public/app.js`, `public/index.html`, `public/style.css`: the screens; plain JavaScript, no build.
- `scripts/start.mjs` (`npm start`), `scripts/reset.mjs` (`npm run reset`),
  `scripts/serve_accounting_api.py` (serves the unchanged API's Handler on 127.0.0.1).
- `tools/evidence-run.ts`, `tools/evidence-compare.ts`, `tools/evidence-legacy-recount.ts`: the
  paid evidence run, its comparison, and the recount of the 2026-12-11 runs.
- `test/support/harness.ts` (test app and accounting API on free ports),
  `test/support/stub-extractor.ts` (the stub), `test/support/serve-with-stub.ts` (screens with the
  stub); `test/fixtures/` holds the stub's readings and the hand-read
  `test/fixtures/reference_values.json`.

## Flow, upload to registration

```
upload ─▶ Pipeline.accept ─▶ queue ─▶ prepare (type, PDF text, marks)
        ─▶ extract (one model call, counted) ─▶ evaluate: toDraft ─▶ runChecks + duplicates
        ─▶ [second look if an arithmetic or text check failed] ─▶ ready | held | duplicate | failed
review  ─▶ saveReview (reason required) ─▶ new version ─▶ evaluate again
register (person confirms) ─▶ Registrar: claim ready→processing ─▶ evaluate on the saved version
        ─▶ startRegistration ─▶ POST ─▶ completeRegistration ─▶ registered | registration_unknown | held
```

Statuses (`src/db.ts`): processing, ready, held, duplicate, registered, registration_unknown, failed.
`FINAL_STATUSES` are registered and registration_unknown: nothing moves a document out of them, and
nothing is resent after a timeout. On start, `recoverAfterRestart` in `src/app.ts` first restores
documents with a successful attempt to registered, then marks pending attempts unknown, and only
then re-queues documents still processing.

## Write-path rules (new code must follow them)

- **One operation per document at a time.** Reading, `evaluate` with persist, a review save and a
  registration run under `Pipeline.withLock`.
- **Final statuses are guarded in the database.** `Store.updateDocument` adds
  `status NOT IN ('registered', 'registration_unknown')` whenever it sets a status; never write a
  status with raw SQL around it.
- **Leaving ready is a claim.** `Store.claim` moves ready → processing only if still ready, which
  makes a double click harmless.
- **Across files, reserve the invoice.** `Store.registrationBlock` compares immutable attempt
  payloads by partner and normalized number. `Store.startRegistration` repeats that check under
  `BEGIN IMMEDIATE` and inserts pending only if clear. A block skips the send. The transaction
  ends before HTTP. Pending, unknown and registered attempts survive an empty remote list.
  Rejected attempts do not reserve the identity. This uses the existing journal without migration.
- **A multi-row outcome is one transaction.** An attempt's outcome and the document's status are
  written together by `Store.completeRegistration`; follow the same pattern for any outcome that
  touches two tables.
- **Stored text passes through `redact`.** `Store.updateDocument`, `Store.addVersion` and
  `Store.finishRegistration` clean the text they write (the uploaded file name is stored as given).

## Database changes

Additive and idempotent only. The pattern is in the `Store` constructor in `src/db.ts`: read
`PRAGMA table_info(documents)` and run `ALTER TABLE documents ADD COLUMN …` only if the column is
missing; new tables use `CREATE TABLE IF NOT EXISTS`. Add a test that opens a database of the old
shape; none of the three existing column migrations has one yet.

## Adding a check or hold

1. Add it to `runChecks` in `src/checks.ts` with `hold(code, message, { clearWith })` if a person may
   clear it with a reason, or with no `clearWith` if nothing but a correction or the accounting
   system may (as with `SUPPLIER_CHOICE_CONTRADICTED`).
2. A new `clearWith` value also needs the type in `src/checks.ts`, `src/convert.ts` (acknowledgements),
   `src/review.ts` and a label in `public/app.js`.
3. Plain message naming the value checked; never correct the value.
4. Document it in the README, "What is checked"; test it, with an input unlike the 12 samples.

## Adding a route

Add it inside `route()` in `src/app.ts`. `checkRequest` already runs before `route()` for every
request (Host, Origin, the `X-InvoiceOps-Request` header on state-changing requests); never serve
anything around it. Read bodies with `readJson` (it requires `application/json`), refuse with
`RequestError`, and map known errors (`ReviewError`, `QueueFullError`) to plain 4xx messages. Add a
case to `test/security.test.ts`.

## Screens

The header in `public/index.html` keeps its Connections button and dropdown outside the list and
review renders. In `public/app.js`, `showSetup` reads `/api/status` on navigation. It keeps replay,
test and problem notices visible and puts the full model label and accounting URL in the dropdown.
Escape returns focus to the button. Clicking or focusing elsewhere dismisses the dropdown.
The [navbar verifier](evidence/2026-12-14-navbar/README.md) checks the screen files separately
from the historical replay's pinned copies.

Escape every value with `esc()` in `public/app.js`. No inline scripts, styles or event handlers
(the CSP in `src/app.ts` blocks them). No native `alert`, `confirm` or `prompt`: use the in-page
confirmation. A render that awaits the server takes a ticket (`startRender`) and draws only if it
is still current. Every control needs an accessible name. Browser tests: `npm run test:browser`.

## Tests by domain

The test files are named after review rounds; this is where each domain is tested.

| Domain | Files |
|---|---|
| Conversion, checks, supplier, duplicate keys | `test/units.test.ts`, `test/review-findings.test.ts` |
| The 12 samples (7 ready, 1 duplicate, 4 held), ordering, outside layout, the brief's curl example registered first (invoice 01 becomes a conflict) | `test/samples.test.ts` |
| One invoice end to end | `test/end-to-end.test.ts` |
| Review screen, second look | `test/review.test.ts`, `test/qa-fixes.test.ts`, `test/lead-review.test.ts` |
| Supplier choice, JPY amounts, fractions; a full-width currency code | `test/leadqa-fixes.test.ts`, `test/harness-followups.test.ts` |
| Copy equivalence, peer refresh, inferred units and image counts | `test/accounting-review.test.ts` |
| Receipt differences in batch results and unit approvals | `test/harness-followups.test.ts`, `test/browser/screens.browser.ts` |
| Pages read, tax rounding mutation | `test/principal-review.test.ts`, `test/units.test.ts` |
| PDF marks | `test/pdf-marks.test.ts` |
| Prompt injection, escaping | `test/prompt-injection.test.ts`, `test/lead-review.test.ts` |
| Registration outcomes; a success reply that differs from what was sent | `test/registration.test.ts`, `test/harness-followups.test.ts` |
| Crash and restart | `test/crash-recovery.test.ts` |
| Request guards, secrets, queue cap, call ceiling, headers, file modes | `test/security.test.ts` |
| Settings, provider request, retries | `test/lead-review.test.ts` |
| Start-up wrapper (bind errors, quiet stop) | `test/startup.test.ts` |
| Release checks that need no running app (`accounting_api.py` byte-identical, no sample identifiers, stub unreachable, no secrets) and this harness | `test/release.test.ts` |
| Screens in Chrome | `test/browser/screens.browser.ts` |

## Settings

Read by `loadConfig` in `src/config.ts` unless stated. Numeric settings must be whole numbers of 1
or more, or start-up stops with `ConfigError`.

| Setting | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | none | Model key (`src/config.ts`); never read or print it. |
| `OPENAI_MODEL` | gpt-6-luna | Model (`src/config.ts`). |
| `OPENAI_REASONING_EFFORT` | medium | Empty or "none" leaves the field out (`src/config.ts`). |
| `ACCOUNTING_API_URL` | http://localhost:8080 | Accounting API (`src/config.ts`, `scripts/start.mjs`). |
| `ACCOUNTING_API_KEY` | demo-key-1234 | The brief's public demo key (`src/config.ts`). |
| `APP_PORT` | 3100 | App port (`src/config.ts`). |
| `WORKERS` | 2 | Files read by the model at the same time (`src/config.ts`). |
| `MAX_QUEUED_FILES` | 50 | Files waiting at once; beyond it 429 (`src/config.ts`). |
| `MODEL_CALLS_PER_DAY` | 500 | Model calls per local calendar day (`src/config.ts`). |
| `ACCOUNTING_TIMEOUT_MS` | 10000 | Wait for the accounting API before "unknown" (`src/config.ts`). |
| `DATA_DIR` | data | Database and stored files (`src/config.ts`, `scripts/reset.mjs`). |
| `STUB_PORT` | 3200 | Port of the stub server (`test/support/serve-with-stub.ts`). |
| `CHROME_PATH` | usual install paths | Chrome for the browser tests (`test/browser/screens.browser.ts`). |

## Known inconsistencies (documented, not fixed)

- `DATA_DIR` is resolved against the current directory by `src/config.ts` but against the
  repository root by `scripts/reset.mjs`. `npm start` runs the app from the root, so they agree in
  normal use; a relative `DATA_DIR` used from another directory would not.
- `scripts/*.mjs` and `public/app.js` are plain JavaScript outside `tsconfig.json`'s `include`, so
  `npm run typecheck` does not check them; Biome lints and formats them.

## Review consistency and recovery, 2026-12-13

The server returns an opaque `revision` on every list and detail row and inside the editable draft.
It covers the file fingerprint, version number, status, supplier, invoice number, total and displayed
issues. `Store.approval` reads both dates and the latest version together. The list retains
a checked ID only at the same revision. Changing the selection closes its dialog.
A recheck can change the evidence without creating a draft version. The revision is an
optimistic concurrency check. Local access still requires trust.

- `POST /api/documents/:id/review` echoes the draft revision. Under the per-document lock,
  stale input returns 409. `Store.saveReviewVersion` inserts the immutable draft and updates
  the summary to processing in one transaction. Restart rechecks this version. The transaction
  holds no network calls. An interrupted accounting POST still follows the separate pending-attempt
  recovery path.
- `POST /api/register` accepts `ids` and a `revisions` object keyed by document ID. Each ready item
  needs its displayed revision. A missing or stale value skips only that item. A changed supplier
  code, number or total at preflight also requires fresh confirmation. An authorization failure on
  a prerequisite read or the write stops the remaining batch. The browser supplies revisions
  from its confirmation. The evidence client supplies its pre-authorized ready set.
- `accountingFields` compares normalized currency, dates, amounts, sorted tax groups and
  every field on ordered lines. The local similarity decision hashes both sets of fields
  and both identities. Accounting returns only a summary, including line count.
- A save carries the previous issues across the version change. Refresh both old and new
  direct peers before publishing the incoming status so the list keeps polling. A busy
  peer drains its pending check under its own lock, including after a rejected operation.
  Peer checks never recurse. Final statuses and fresh registration checks still apply.
- `needsUnitReview` and `pageCountMismatch` apply to the invoice and matching copies.
  A unit reason follows the unchanged saved line through its origin. A page decision
  covers the first reading and the intake count. Neither requires a migration.
- A successful receipt comparison feeds both the saved issue and the escaped batch message.
  A discrepancy leaves the successful registration final.
- Supplier evidence includes the immutable first draft. Changing the registration number on
  a scan requires independent name or alias support. Text PDFs are checked against the stored
  text. For amounts and dates, the retained printed string can differ from the edited value.
  `alignRows` maps each retained origin once for printed values, diffs, conversion problems
  and prior reviewer edits. New rows have null origins. Removed rows have no paths. Structural
  edits require a reason and invalidate affected PDF row acknowledgements. Printed and typed
  magnitudes use the same numeric rules. Both PDF checks use complete signed amount tokens.
- Second-look locations contain fixed labels and row positions. The application accepts one
  answer per requested field. Missing, extra and duplicated paths preserve the first hold.
  The OpenAI adapter requires a completed response and one completed final JSON answer.
  The prompt and schema files have not changed. Saved historical runs do not validate these changes.
- `test/approval.test.ts` covers competing copies, the final reservation, reopened storage,
  row origins and retained problems, number ambiguity, headline conflicts and signed PDF text.
  The Chrome suite tests changes before selection refresh and after opening confirmation.
- `test/remediation.test.ts` covers stale writes, transaction rollback, supplier evidence, duplicate
  identity, numbers, masked identifiers, reread coverage, ambiguous dates and rates, PDF limits,
  SDK envelopes, preflight authorization, measurement and reset. `test/browser/screens.browser.ts`
  exercises form retention, errors, tax rows, polling, previous attempts and supplier refresh.
  `test/support/harness.ts` provides `confirmSelection` for fresh approvals. Stale tests use the
  previously captured revision directly.

This is a single-process pilot. Another client can still post between the list read and the
accounting write. The API enforces its own exact duplicate key. The local lock cannot provide a
distributed transaction. The historical build record and agreed scope describe earlier choices.
Where behavior changed, see the dated proposals at the end of the build record.
