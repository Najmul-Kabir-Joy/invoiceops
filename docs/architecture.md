# Architecture

InvoiceOps runs on one computer. Node.js executes TypeScript directly and stores drafts in SQLite. A browser displays the original alongside each draft. The model transcribes the document, application code checks the reading and a person decides whether to register it.

## Demo and live startup

`npm run demo` starts [the demo launcher](../test/support/demo.ts). It installs missing dependencies before importing the [test harness](../test/support/harness.ts) and [fixed reader](../test/support/stub-extractor.ts). The reader matches file bytes by SHA-256. Unknown files fail locally. Each session gets a temporary SQLite store and a new Python process serving the supplied accounting handler. Both servers bind to free ports on 127.0.0.1. Ctrl+C closes the servers and removes the temporary store.

`npm start` uses the live reader and the settings below. The two modes share the review and registration code. [Demo isolation test](../test/demo.test.ts)

## From upload to receipt

1. **Accept a file.** `scripts/start.mjs` starts the app and, if needed, the supplied mock through `scripts/serve_accounting_api.py`. The entry point in `src/main.ts` loads `src/config.ts` and selects the real reader. The HTTP server in `src/app.ts` checks requests before routing. The interface uses `public/index.html`, `public/app.js` and `public/style.css`.
2. **Extract a reading.** `src/pipeline.ts` queues files and limits concurrent work. `src/pdf.ts` examines pages, text and annotations. The reader contract is in `src/extraction/extractor.ts`. The OpenAI adapter in `src/extraction/openai.ts` uses the instructions in `src/extraction/prompt.ts` and validates the response against `src/extraction/schema.ts`. `src/redact.ts` masks credential-like strings. Original uploads remain intact.
3. **Build a draft.** `src/normalise.ts` parses printed dates, rates and amounts. `src/convert.ts` constructs editable fields. `src/checks.ts` compares line arithmetic, tax by code, totals, dates, page counts and available PDF text. Some mismatches trigger one more reading. `src/readings.ts` uses independent evidence to choose between conflicting readings. The disagreement remains visible for review.
4. **Match the supplier and look for copies.** `src/supplier.ts` checks the printed details against accounting’s partner list. `src/duplicates.ts` compares candidates with local drafts and the accounting ledger. For equivalent new copies, the earliest completed extraction takes priority, with document ID breaking ties. Conflicting copies need investigation. A pending or final registration takes precedence.
5. **Review and save.** `src/review.ts` validates edits, records the reviewer’s reasons and reruns checks. Ordinary description and unit edits can be saved without a reason. Accepting or correcting a suggested unit on a priced or quantified line requires one. A prior acceptance applies only to the unchanged line.
6. **Confirm and send.** `src/registration.ts` checks each selected revision and rechecks eligibility before dispatch. A changed draft requires a fresh decision. `src/payload.ts` builds the request and `src/accounting.ts` calls the API. The receipt confirms summary fields only. The batch result and saved history report discrepancies.

## What happens if a request is interrupted?

`Pipeline.withLock` in `src/pipeline.ts` serializes work on each document in the running app. The SQLite store in `src/db.ts` also guards writes across requests.

| Operation | Guarantee within one database |
| --- | --- |
| `Store.saveReviewVersion` and `Store.approval` | Keep the saved change history and identify the revision presented for approval. |
| `Store.claim` and `Store.startRegistration` | Claim an eligible document, then reserve its partner and normalized invoice number in the same transaction that inserts the pending attempt. |
| `Store.completeRegistration` | Save the result and resulting document status together. A known rejection allows a fresh decision. |
| `Store.updateDocument` and `FINAL_STATUSES` | Protect registered and registration-unknown documents from later status changes. |

Recovery restores successful registrations, treats unresolved attempts as **registration unknown** and requeues interrupted processing. A lost reply requires reconciliation with accounting. Other installations cannot see these reservations. See [decisions and lessons](build-record.md) and [data handling](security.md).

## Settings

Start with [the example configuration](../.env.example). Numeric settings must be positive integers. The app port must be at most 65535. The one-command demo ignores the live settings and uses one worker.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | Unset | Required for live readings. |
| `OPENAI_MODEL` | gpt-6-luna | Reader used for both passes. |
| `OPENAI_REASONING_EFFORT` | medium | Empty or `none` omits this request field. |
| `ACCOUNTING_API_URL` | http://localhost:8080 | Accounting service used for lookups and registration. |
| `ACCOUNTING_API_KEY` | Public demo value from the brief | Credential for the supplied mock. |
| `APP_PORT` | 3100 | Local app port. |
| `WORKERS` | 2 | Concurrent file processing. |
| `MAX_QUEUED_FILES` | 50 | Running and waiting files combined. |
| `MODEL_CALLS_PER_DAY` | 500 | Logical calls per local calendar day, including second looks. SDK retries can add network requests. |
| `ACCOUNTING_TIMEOUT_MS` | 10000 | Accounting request timeout in milliseconds. |
| `DATA_DIR` | data | Dedicated directory for the local database and uploads. |
| `STUB_PORT` | 3200 | Manual test server only (`test/support/serve-with-stub.ts`). The demo picks its own port. |
| `CHROME_PATH` | Auto-detect | Chrome executable for browser tests. |

## Where to verify the behavior

- [Sample outcomes](../test/samples.test.ts) and [accounting checks](../test/accounting-review.test.ts) use fixed readings. AI agents prepared the [early reference](../test/fixtures/reference_values.json) without human verification. The December 13 study uses a separate [frozen reference](evidence/2026-12-13/study/reference/frozen.json). The [test harness](../test/support/harness.ts) starts isolated services on free ports.
- [Registration](../test/registration.test.ts), [recovery](../test/crash-recovery.test.ts) and [Chrome](../test/browser/screens.browser.ts) cover the path from selection to receipt.
- [Release checks](../test/release.test.ts) verify supplied files, test isolation and documentation references. The [evidence guide](evidence/README.md) explains how to replay recorded model output separately.
