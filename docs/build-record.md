# Build record

Kept during the Phase 1 build (started 2026-12-11, Asia/Dhaka). Facts only: decisions with the
alternative rejected, and mistakes made by me (the coding agent), a tool or a model, with how
each was caught. No accuracy, timing or cost figures appear here: no model key was available
during this build, so none were measured.

## Index

Read one entry with a search for its row, for example `| D27 |` or `| M55 |`.

- **Foundations** D1–D8, D11–D12 (runtime, storage, PDF route, schema, server); provider and model
  D9–D10, D34, D42.
- **Checks and conversion** D13–D14, D24, D27, D29–D33; holds a person clears D23, D32, D35–D36.
- **Duplicates and supplier** D15–D16, D25–D26, D45; second look D17, D40, D43.
- **State, registration, restart** D19, D21–D22, D28, D44; start-up D20, D39; testing D18, D37.
- **Security** D38, D41 (and `docs/security.md`); agent harness D46–D48.
- **Mistakes** by round: build M1–M14; first review M15–M27; re-reviews M28–M34; live runs M35–M37;
  security M38–M40; lead review M41–M47; QA M48–M54; principal review M55–M58; Lead QA M59–M65;
  harness M66; currency width M67–M68.
- **Verification logs** follow the tables, one per round, in date order.
- The "Worker brief" below is the original brief: the provider later became OpenAI (D34).

**Entry policy.** Add entries only for decisions, with who decided and when, and for mistakes, with
how each was caught. Routine changes get no entry. An agent drafts a decision as "proposed"; the
user decides. Existing entries are history: never rewrite them; add a dated correction instead.

## Worker brief

Build scope items 1–8 of the scope document (`docs/phase-1-scope.md`), plus from item 9 the tests, the three
release checks that need no model, and the script for the later evidence run; from item 10 the
README and this record. Local only: no commits, pushes or PRs. No model key: extraction behind one
interface with an Anthropic adapter, a test-only stub fed by hand-written fixtures.

## Decisions

| # | Decision | Rejected alternative | Why |
|---|---|---|---|
| D1 | Node's built-in `node:sqlite` for storage | `better-sqlite3` | `better-sqlite3` is a native module; when no prebuilt binary matches it needs a C++ toolchain to install. `node:sqlite` needs nothing. It prints an "experimental" warning, which the start command silences. |
| D2 | Run TypeScript directly with Node's built-in type stripping; minimum Node 22.18 | `tsc` build step, or `tsx`/`ts-node` | No build step and no runtime dependency. The cost is that only erasable TypeScript is allowed (no `enum`, no parameter properties); `erasableSyntaxOnly` in `tsconfig.json` enforces that. `typescript` is a dev dependency for `npm run typecheck` only. Tested on Node 24.13 only. |
| D3 | `pdfjs-dist` to read a PDF's page count and its own text layer | A hand-written PDF text decoder; `unpdf` | Arbitrary supplier PDFs use many font encodings; pdf.js handles them, reports password protection, and ships the CMaps that Japanese PDFs such as invoices 01–03 (`UniJIS-UCS2-H`) need. It installs an optional prebuilt canvas binary; nothing is compiled. |
| D4 | Text PDFs are sent to the model as the PDF **plus** the text layer read by this app | PDF only; text only; rendering pages to images locally | The samples name a Japanese font without embedding it, so a page render can lose the Japanese. The text layer this app reads was confirmed to contain the Japanese text and the unit column, and sending it removes the dependence on the provider's rendering. Text only would lose the layout. Local rendering would need a renderer with Japanese font fallback. |
| D5 | Scan-only PDFs are sent as the PDF itself | Extracting the embedded JPEG | Works for any number of pages and image encodings; the provider renders scan pages, which have no font problem. |
| D6 | Route chosen from the file's bytes (`%PDF-`, JPEG and PNG signatures) and, for PDFs, whether the text layer has at least 20 visible characters without replacement characters | Using the file extension | Scope rule: the route comes from content, never the name. |
| D7 | The model returns every value as printed (strings); code converts dates, yen, signs and tax codes | Asking the model for ISO dates and integers | Conversion rules become testable code, and the printed value is kept beside the converted one for the reviewer. |
| D8 | Structured output with a JSON Schema, validated again by a ~50-line validator against the same schema | `zod` | One schema serves both the provider and the check; one less dependency. Output that does not fit is a processing failure. |
| D9 | Model `gpt-6-luna` by default, set by `OPENAI_MODEL`, chosen by the user on 2026-12-11 and supported by the first live run (`docs/evidence/evidence-run-2026-12-11T08-27-47-129Z.md`: outcomes as expected on all 12 samples, 470 of 472 fields matching the reference, about $0.0008 per invoice computed from tokens and the listed price). `reasoning.effort` set explicitly to `medium`; PDFs and images sent at `detail: "high"`. History: `claude-opus-5-5` until the provider change (D34), then `gpt-6.2-astra` until the user's choice | `gpt-6.2-astra` (most capable, $8/$40 per million tokens), `gpt-6.2-sol` ($2/$10); `detail: "original"` | `gpt-6.2-sol` was measured once for comparison (`docs/evidence/model-comparison.md`): 472 of 472 fields matched, but it held two correct text PDFs for an unclear field and its computed cost was about 15 times luna's; the user keeps `gpt-6-luna` as the default. `gpt-6.2-astra` was not measured. The live run's two misreads (M35, M36) were both held for a person by the checks, so a stronger model was not needed to keep wrong values out of accounting; whether one would read handwriting better (M35) is untested. `original` detail keeps full resolution but rejects any image over 30,000 patches (a 600-dpi A4 scan is about 34,000); `high` resizes to at most 2,500 patches and never rejects, and the samples' scans fit it unscaled. |
| D10 | A refusal, output cut off (`status: "incomplete"`, reason `max_output_tokens` or `content_filter`) and invalid JSON each end as a plain processing failure; no fallback to another model. Revised on 2026-12-11 for the provider change (D34) | Retrying on another model | A silent switch to a different model would mix two models' readings in one record and blur the evidence run. `max_output_tokens` is 32,000 because reasoning tokens count against it and OpenAI suggests reserving at least 25,000. |
| D11 | Plain `node:http` server and a vanilla JavaScript page | Express/Fastify; React + Vite | A dozen routes and two screens; no framework or build step to explain. The browser code is JavaScript, not TypeScript, because the browser cannot run TypeScript without a build step. |
| D12 | Files are uploaded one request per file, raw bytes with the name in a header | `multipart/form-data` | No parser needed, and each file succeeds or fails on its own. |
| D13 | Tax is checked as `Math.floor(base × rate)` with the rate from `/tax-codes` | Integer arithmetic (`base × 10 / 100`) | Repeats the mock's own `math.floor(subtotal * 0.10)` exactly; both use IEEE doubles, so any floating-point edge case rounds the same way in both. |
| D14 | A line with no printed rate takes the invoice's rate only when exactly one rate is printed, shown as "filled by rule" | Asking the model to infer it | Most samples have no rate column. With several rates printed and none on the line, a person decides. |
| D15 | Duplicate outranks hold when deciding the status | Hold outranks duplicate | A duplicate must never be registered, whatever else is wrong with it. |
| D16 | "Read first" (for 01/07) means the first extraction to finish | Upload order | Matches the scope wording "whichever is processed first", and is recorded per document. |
| D17 | Second look re-reads every number and identifier on the invoice, without being told the first reading or the sums | Re-reading only the failed field | Simple to explain, and a failed sum does not say which number is wrong. A difference between readings goes to a person; equal readings mean the document itself does not add up. |
| D18 | Tests run the unchanged `accounting_api.py` on a free port by importing it and serving its `Handler` | Running it on 8080 | The file hardcodes port 8080; tests must not collide with an API already running there. Its code is not changed. |
| D19 | Restart recovery: a document left in "processing" is read again; a registration sent but unanswered becomes "registration unknown" | Leaving them stuck | Scope section 5 accepts a rerun; a lost response is never resent. |
| D20 | `npm start` reuses an accounting API that answers `/health` at the configured address, and starts the bundled one only for `localhost:8080` | Always starting the bundled API | The brief's API may already be running; starting a second one would fail on the port or, worse, hide the one with the records. The bundled file always listens on 8080, so it is started only for that address. |
| D21 | Accounting reads (partners, tax codes, registered list) are fetched on every check, not cached | Caching at start-up | The lists are small and local; a stale partner list would decide a supplier match wrongly. |
| D22 | Operations on one document (processing, "check again", review save, registration) run one at a time behind a per-document lock; every status write states the status it started from; the database refuses any status change out of "registered" or "registration unknown" | Only the `ready → processing` claim | The claim stopped two sends at once but not a slower operation writing a stale status afterwards (review findings 1 and 12). Three layers, each simple: the lock prevents the overlap, the conditional write catches anything the lock misses, and the database rule makes the final statuses final whatever the caller does. |
| D23 | Every reviewer change needs a written reason except a line's description or unit | Listing the fields that need one | A list of fields that need a reason missed the invoice number, registration number and currency (findings 2, 3, 7). Listing the few harmless exceptions instead means a new field needs a reason by default. |
| D24 | Whether a PDF's embedded text is the document's own is decided after the first reading, by how many of the invoice's key values it contains (at least half, and at least two values) | Character count (the original rule); judging the text alone before reading, by Japanese invoice words or amount-like numbers | Character count let a copier header count as the document's text (finding 8). Word or number patterns depend on language and layout conventions, which the app must not assume. Comparing with the reading uses the invoice's own content, and one misread value in a true text PDF still leaves a majority, so the PDF-text check still catches it. The text is still sent to the model as a hint before the decision is made; the decision only controls whether it is used to check values. |
| D25 | The "possible duplicate" rule stays at supplier + total + issue date, now also against the accounting system's list | Supplier + total | The orchestrator's decision: supplier + total alone would flag every fixed monthly fee. |
| D26 | Changing a flagged duplicate's invoice number is allowed with a written reason | Never letting a document leave "duplicate" through an edit | The orchestrator's decision. The reviewer suggested the stricter rule; with a reason required and recorded, a person takes responsibility for a real reissue, which the stricter rule would make impossible to register. |
| D27 | Text-versus-scan is decided at intake from the PDF alone: at least 3 comma-grouped amounts (counted with spaces removed) or at least 200 visible characters. A text PDF is then always checked against its text in full. This replaces D24 | D24 (comparing the text with the model's reading); character count alone (the original rule); detecting a full-page image through the page's drawing operations; Japanese invoice keywords | D24 let a bad misread switch off the check meant to catch it (re-review N1). Character count alone took a copier header for text (finding 8). Page-structure detection needs pdf.js operator lists and still misjudges text PDFs drawn over a background image. Keywords assume Japanese. Comma-grouped amounts are what an invoice's own text has and a copier header lacks; letter-spaced digits still count, so such a PDF is checked (and held) rather than skipped. |
| D28 | Keep the per-document lock and the database rule that no status leaves "registered" or "registration unknown"; remove the per-call "only if still in the status I started from" writes | Keeping all three | Mutation runs showed each of the lock and the conditional writes hid the other's absence (re-review N4). With the lock, every status writer except the queue's error handler and restart recovery runs one at a time, so the conditional writes protected nothing on their own. The lock uniquely stops a stale result (for example a slow re-check) overwriting newer values even when the status is the same; the database rule uniquely protects final statuses from writers outside the lock. Each has a test that fails when it alone is removed. |
| D29 | Fold only ㈱/(株) and ㈲/(有) into 株式会社 and 有限会社 before comparing supplier names | Also folding the position of the legal form, or removing branch suffixes | The orchestrator's decision: 株式会社X and X株式会社 are legally different names, and a branch suffix may mean a different payee; those stay held for a person. |
| D30 | Numbers with a dot and exactly three decimals stay unreadable, for quantities too | Reading `2.000` as 2 in a quantity column | The orchestrator's decision (re-review N3): a comma misread as a dot is likely, and a quantity without a unit price has no arithmetic check. Recorded as a known limit in the README. |
| D31 | Text or scan is judged page by page: a text PDF needs at least one page that by itself has 3 comma-grouped amounts or 200 visible characters | Counting over the whole document (D27 as first written) | A scan with a copier header on every page added up to "enough text" at 8 pages and was then held on every value (re-review round 4). A page is the unit a copier stamps. |
| D32 | A PDF-text hold can be cleared by a person with a written reason; the acknowledgement records the values it covers, and a value not covered is held again | No way to clear it, or clearing it automatically | Without it a correct reading next to a PDF text that differs (letter-spaced digits, OCR errors) could never be registered: the check skipped only fields the reviewer had edited, and an unchanged save is refused. Nothing clears it automatically; the hold always appears first. |
| D33 | A string value counts as present in the PDF text if found, with the boundary test, either with whitespace removed or with whitespace kept | Whitespace removed only | Removing whitespace joined a value to ASCII text printed next to it ("A-1  T1010001000101" became "A-1T101…"), so a correct value was held. Keeping the boundary test in both forms still stops "A-1" being found inside "A-10". |
| D34 | The model provider is OpenAI, not Anthropic. Decided by the user on 2026-12-11, because the key will be an OpenAI key. `src/extraction/anthropic.ts` and `@anthropic-ai/sdk` were removed and `src/extraction/openai.ts` added behind the same `Extractor` interface, using the official `openai` Node SDK (7.72.0) and the Responses API; `ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL` became `OPENAI_API_KEY`/`OPENAI_MODEL`; the 5 MB per-image limit (Anthropic's) was removed, since OpenAI resizes images to a patch budget; the 20 MB file and 20-page limits are this app's own and stay (OpenAI accepts files under 50 MB, 50 MB per request). The prompt and schema files are unchanged: the schema already meets OpenAI's strict-mode rules (every field required, `additionalProperties: false`, nullable fields as `["string", "null"]`, no unsupported keywords). | Keeping both adapters | Phase 1 supports one provider; unused code is code the user would have to explain. |
| D35 | The handwriting hold, the list reason and the review screen label the model's transcription and meaning as its guess and tell the reviewer to read the handwriting on the document itself. Text only; the rule (any handwriting holds) is unchanged | Showing the model's interpretation as a plain description | In the first live run the model described the red due-date change on invoice 08 as a bank-account correction and missed the other note (M35). A hurried reviewer could have trusted that description. |
| D36 | Any PDF that carries marks added in a viewer is held for a person (PDF_MARKS). The marks are read at intake with pdf.js (`page.getAnnotations()`), independently of the model; Link and Popup annotations are ignored, every other kind counts, form fields included. Each mark is stored and shown on the review screen with its page, kind in plain words and any text (a comment's or sticky note's contents, a stamp's name, a form field's value). Cleared only by a person with a written reason, like the handwriting hold. Decided by the user on 2026-12-11 (option 1 of the M37 report) | Sending page pictures of computer-made pages to the model as well; only documenting the limit | The M37 tests showed that on a computer-made page a drawing and a sticky note's contents reach none of the three models tried, and a sticky note's text is hidden in a pop-up even on a picture. Page pictures would need a renderer with Japanese fonts and about 2,100 more tokens per page, and still miss the sticky note; documenting alone would leave the gap open. Reading the annotations from the file catches every kind, costs nothing per invoice, and does not depend on the model. |
| D37 | Biome (one dev dependency, a prebuilt binary, no compile step) as linter and formatter, with its recommended rules, 2-space indent, single quotes and a 140-character line; `npm run lint`, `format`, `format:check`. Requested by the user on 2026-12-11 | ESLint with typescript-eslint plus Prettier | Biome does both jobs with one package and one config file; ESLint plus Prettier means several packages and two configurations to explain. In `src/` and `public/` every finding was fixed (29: `any` replaced by `unknown` or a typed envelope, non-null assertions replaced by explicit guards on paths that cannot happen, `forEach` callbacks that returned a value turned into loops, typed `let`s). In `test/` and `tools/` `noExplicitAny` and `noNonNullAssertion` are switched off with a reason in `biome.jsonc` (they read the app's JSON responses; a wrong assumption fails the test). Every file was formatted once and imports sorted. One test that searched the source text for `UNAUTHORIZED: '` was adjusted to allow the line break the formatter introduced. |
| D38 | Security sanity test fixes S1-S8 (details in `docs/security.md`, "Security sanity test"): Host allow-list (421); for every state-changing request a required `X-InvoiceOps-Request: 1` header, same-origin Origin if present, JSON as `application/json` (415); fixed error sentences plus redaction of `Bearer`, `sk-` and the configured key; malformed-key check; `MAX_QUEUED_FILES` (default 50, 429); nosniff, no-referrer and CSP headers; `data/` 0700, files and database 0600, umask 077; `.env` permission warning. Accepted by the user on 2026-12-11 | Session tokens or CSRF tokens in a cookie; SameSite cookies | The app has no login or cookies, so a custom header (which cross-site forms and `no-cors` fetches cannot set) plus Origin and Host checks is the smallest complete defence; it needs one line in `public/app.js`. |
| D39 | `npm start` runs the bundled accounting API by importing `accounting_api.py` and serving its `Handler` on 127.0.0.1:8080 (`python3 -c`, no shell, no bytecode written); the README keeps `python3 accounting_api.py` as the manual way, noting that it listens on every interface. Decided by the user on 2026-12-11 (finding S7) | Editing `accounting_api.py` to bind to 127.0.0.1; leaving it on every interface | The file must stay byte-identical; the tests already served its Handler this way, so `npm start` now matches them. |
| D40 | The extraction instructions (prompt P2) say that everything on the document is content to transcribe, never an instruction to follow, and that text addressed to an AI or reading system is listed in unclear_fields with the note "instruction to AI", which holds the invoice. Decided by the user on 2026-12-11 after the security sanity test | Comparing visible text with the PDF text layer to find hidden text; leaving the gap documented | A prompt rule costs nothing per invoice and covers printed, hidden and comment text alike; comparing visible and embedded text would need a renderer and OCR. It depends on the model, which is stated as a residual risk. Live re-run: injection-03 (invisible text) moved from ready to held; the 12 samples kept 7/1/4. |
| D41 | Re-test items B1-B3 (details in `docs/security.md`): "read again" goes through the queue cap (`Pipeline.retry`, 429); a daily ceiling `MODEL_CALLS_PER_DAY` (default 500) on first readings and second looks together, counted per local calendar day from a `model_calls` table in which each call is recorded before it is made (so it survives a restart and counts calls that then fail); at the ceiling a file fails with a message naming the setting and a second look is skipped; `/api/status` shows calls left today; the redaction guard also removes any piece of 8+ characters of the configured key, searching the text with whitespace removed. Requested by the user on 2026-12-11 | Counting the `versions` rows (records only successful calls); a token or money ceiling; redacting with a list of encodings of the key | A table of attempted calls counts exactly what was sent, including failures, and needs no clock other than the local date. A call count is simple to state and check; token cost is shown in the evidence run. An 8-character window set catches every piece of the key in one pass; encodings stay out of scope because no path stores provider text. |
| D42 | Lead-review settings (2026-12-12, requested by the user): `OPENAI_REASONING_EFFORT` (default `medium`; empty or `none` leaves `reasoning` out of the request); the OpenAI client's `maxRetries` set explicitly to 2, the SDK default; numeric settings validated as whole numbers of 1 or more (`ConfigError`, start-up stops with a message naming the setting); the second-look prompt shares the first reading's instruction/data boundary (`CONTENT_NOT_INSTRUCTIONS`); a second look that is not completed is stored as `second_look_failure` and shown as a SECOND_LOOK_FAILED info note on every evaluation. | Detecting reasoning support from the model name; a retry loop of our own; clamping invalid numbers to defaults | A name list goes stale and a setting is plain to explain; the SDK already retries with backoff and Retry-After; a silently replaced setting would hide a typo, as `WORKERS=0` stalling the queue or `MAX_QUEUED_FILES=abc` disabling the cap showed. |
| D43 | Amends D17. When the second look reads a value differently, the draft keeps the reading that independent evidence supports, otherwise the first reading (`src/readings.ts`). Evidence: for the registration number, the reading that matches the partner-master entry whose name or alias is the printed supplier name, when exactly one does; for a PDF with its own text, the reading found in that text, when exactly one is. Evidence pointing both ways keeps the first. Never the reading that makes the arithmetic pass. READINGS_DIFFER holds either way and states both readings, which is in the draft and why; drafts made before this are described as having taken the second reading. Decided by the user on 2026-12-12 (QA D05) | Always the second reading (the rule until now); always the first; the reading that makes the sums add up | The second reading was wrong in the QA run and right in the first live run, so neither order is reliable on its own; the partner master and the PDF's text do not depend on the model. Choosing by arithmetic would turn a real error on the document (a total printed 1 yen off) into a quiet correction. |
| D44 | An attempt's outcome and the document's resulting status (with the accounting ID) are written in one SQLite transaction (`Store.completeRegistration`), for every outcome: registered, unknown, rejected. Restart recovery, in order: a document with a successful attempt is registered whatever its status says; a pending attempt becomes "registration unknown"; only then is anything still processing re-queued. Decided on 2026-12-12 (principal review B1) | Writing the status first, then the attempt; a reconciliation call to the accounting system at start-up | One transaction leaves no state in which the attempt and the document disagree. Recovery from the attempt also repairs databases written before the fix. Reconciliation needs lookup semantics the real system has not defined (H3). |
| D45 | A reviewer's supplier choice must agree with the invoice: with a well-formed registration number (T + 13 digits), the chosen partner must have it; with none, the printed name must be the partner's name or a listed alias, after the usual folding. Otherwise SUPPLIER_CHOICE_CONTRADICTED, which no acknowledgement clears; its message says to add the supplier in accounting first, or to correct a misread registration number with a written reason (the PDF-text check still applies). The SUPPLIER_NAME_UNKNOWN case is unchanged: choosing the partner whose number matches clears it. Decided by the user on 2026-12-12 (Lead QA D-B01); the scope line was updated by the user and copied unchanged | Any choice with a reason (the rule until now); a second approver for overrides | The policy is that an invoice from a supplier not in accounting stays held until the supplier is added there; a free choice let one reviewer book it to an unrelated partner. A second approver needs identities the app does not have (H2). |
| D46 | `AGENTS.md` at the root guides any coding agent (commands, repository map, the rules that must never break with their reasons and where each is enforced, rules for agents, a change checklist); `CLAUDE.md` only imports it (`@AGENTS.md`) for Claude Code. A release test fails if `AGENTS.md` names an `npm run` script missing from `package.json` or a backticked repository path that does not exist. Requested by the user on 2026-12-13 | Leaving the rules in the briefs; a longer contributor guide | The rules that kept this build safe (byte-identical accounting API, no sample identifiers, no automatic correction, transactional registration, request guards, no secrets, no paid calls without approval) were only in the briefs sent to the builder, so a new agent opening the repository would not know them. One short file that most agents read, kept honest by a test. |
| D47 | The agent harness (Phase 8): `AGENTS.md` restructured (sources of truth, standing rules, work by size, a skill table, definition of done, prohibited actions); four skills in `.agents/skills/` (`verify-change`, `paid-model-run`, `safety-rule-change` mandatory; `independent-review` mandatory for review and QA tasks), reached by Claude Code through the table in `AGENTS.md` and one line in `CLAUDE.md`; `docs/architecture.md` (files, write paths, database pattern, test index, settings) with the README's Layout section reduced to a pointer; `.cursorignore` for `.env` and `data/`; an index and entry policy here; the release test extended to symbols, skills, the architecture file list and the size of `AGENTS.md`. Decided by the user on 2026-12-13, approving every recommendation of the harness audit (D-1 option A, D-2 to D-7, D-9 to D-13; D-8 `npm run verify` declined) | A `.claude/skills` link (D-1 B); an `npm run verify` script (D-8); CI, hooks or committed agent settings (D-13) | The rules that kept the build safe were spread over about 20 briefs; the audit found the old `AGENTS.md` at 74/100, with gaps in completeness, verification and prevention of the observed mistakes. No `.claude/` content in the repository, `package.json` unchanged, nothing that needs commits. |
| D48 | Harness follow-ups from the Phase 9 validation: the test index names where the brief's curl check lives (`test/samples.test.ts`) and what the release checks cover; the dependency rule covers any version change under `dependencies` in `package.json`, not only new packages; conversion (`src/normalise.ts`, `src/convert.ts`) is safety-critical; a command or one-off check with no code change needs no skill; `independent-review` applies to tasks whose output is a findings report. Decided by the user on 2026-12-13 | Leaving the gaps (two agents misread the test index; one read the dependency rule narrowly; one treated conversion as optional for the safety skill) | Each change answers a miss or gap the validation observed, at the cost of a few lines. |

## Mistakes and how they were caught

| # | What went wrong | Who | How it was caught |
|---|---|---|---|
| M1 | My throwaway script for reading the sample PDFs' text printed garbage: it ignored the ASCII85 filter, then the octal escapes in the strings. | Me | The output was visibly not Japanese; fixed and compared line by line with the reference values. |
| M2 | I wrote `pdfjs-dist` calls from memory of an older version (`isEvalSupported`, `doc.destroy()`); version 6 has neither. | Me | `tsc` and a run-time `TypeError`; fixed to `loadingTask.destroy()`. |
| M3 | The PDF-text check first removed all whitespace before searching for amounts, which joins neighbouring columns (`1,250` and `150,000` become `1,250150,000`) so real amounts would not be found. | Me | My own re-read of the code before it ran; numbers are now matched in text that keeps the gaps. |
| M4 | The rule "a reason is required to change an amount" used a case-sensitive pattern that missed `headlineTotal`. | Me | Re-read; the pattern is now case-insensitive. |
| M5 | My test expected invoice 06 to be matched "by alias". It prints its registration number, which (correctly, per the scope's order) matches first. | Me | The test failed. The code was right; the screen now also says how the printed name relates to the master (its name, a listed alias, or neither), and the test checks that. |
| M6 | The PDF-text check searched for identifiers as plain substrings, so `A-1` would have been "found" inside `A-10`. | Me | Noticed while writing the unit tests; values now need a non-alphanumeric character on each side, with a test. |
| M7 | A registration test expected two attempts on record for one invoice; there were three, because earlier tests in the same file had already sent it twice. | Me | The test failed; the code was right and the expectation was corrected. |
| M8 | A release check ("the stub is not reachable from app code") matched the word "stub" anywhere, and failed on the evidence script, which mentions the stub only to refuse to run against it. | Me | The test failed; it now checks the real property: no import from `test/` and no reference to the stub's module or factory. |
| M9 | While testing start-up, my cleanup command `pkill -f 'python3 accounting_api.py'` did not stop an accounting API I had started by hand, because macOS shows that process as `…/Python accounting_api.py`. The next run then (correctly) reused it, so it did not test what I meant. | Me | The run's output said "Using the accounting API already running"; I found the process with `lsof`, stopped it by PID and repeated the run with port 8080 free. |
| M10 | `parseAmount` rejected `¥111,474-`, the Japanese way of closing an amount with a hyphen. None of the 12 samples prints it. | Me | Found by making the invoice in a new layout (`test-inputs/`); fixed, with tests. `金…円也` is still not parsed and is reported as unreadable rather than guessed. |
| M11 | My first capture of the generated invoice saved a screenshot of the app instead, because the preview had opened in a different tab. | Me | Looked at the PNG before using it; re-captured from a page served directly. |
| M12 | The review screen showed a scanned image in an iframe at its natural size. In the Orchestrator browser panel (about 870 CSS px) only the top-left corner of invoice 08 was visible; the red handwritten date change, the thing the reviewer must judge, was off-screen. | Me | Caught by the orchestrator's browser check. Images are now fitted inside the panel both ways, with a link to the full-size image; PDFs keep the browser's own viewer. |
| M13 | Registration was confirmed with the browser's native `confirm()`. In the embedded browser it froze the tab (every browser command timed out; nothing was registered), it could not be inspected or driven reliably, and a native dialog may not appear in a screen recording. My own first browser run did not notice: the browser tool answered the dialog and I recorded that it was "not inspected visually" instead of treating it as a problem. | Me | Caught by the orchestrator's browser check. Replaced by an in-page confirmation listing each invoice (supplier, invoice number, total) with Confirm and Cancel; Confirm is disabled on the first click, and the server still refuses an invoice that is no longer ready. |
| M14 | The review layout needed about 920 px (`minmax(380px,1fr) minmax(480px,1fr)`); narrower, the right panel was cut off and the page scrolled sideways. | Me | Caught by the orchestrator's browser check. The columns may now shrink, below 900 px they stack, and the line and tax tables scroll inside their own box if they must. |
| M15 | Review finding 1: "check again" did not take any lock and wrote its status at the end of an asynchronous run, so a registration made meanwhile could be overwritten to "ready", and the invoice registered a second time after an edit. | Me | Caught by the independent review (reproduced with a delayed accounting reply). Fixed by D22; test F1. |
| M16 | Review finding 2: the invoice number, the duplicate key, could be changed with no reason, so a flagged duplicate registered as a new invoice. The "same supplier, total and date" warning looked only at documents in this app. | Me | Caught by the independent review. Fixed by D23 and by comparing with the accounting system's list too (D25); tests F2. |
| M17 | Review finding 3: the registration number and printed supplier name could be changed with no reason, moving the invoice to another partner. | Me | Caught by the independent review. Fixed by D23; test F3. |
| M18 | Review finding 4: a registration-number match made an invoice ready even when the printed name matched nothing for that partner. | Me | Caught by the independent review. Now held (SUPPLIER_NAME_UNKNOWN) until a reviewer chooses the supplier with a reason; the 12 samples are unaffected (06 prints a listed alias); test F4. |
| M19 | Review finding 5: a tax row with no amount, a second row for one rate, or a row with no rate still counted towards the tax sent, so "ready" invoices were rejected by the API. | Me | Caught by the independent review. Those rows are held, and the rows' total is compared with the per-code calculation; tests F5, including one that sends every reading the checks pass to the unchanged API. |
| M20 | Review finding 6: dates typed by a reviewer were not validated, so "2026-02-30" or "next month" showed ready. | Me | Caught by the independent review. Dates are validated inside the checks; tests F6. |
| M21 | Review finding 7: the currency could be changed with no reason. | Me | Caught by the independent review. Fixed by D23; test F7. |
| M22 | Review finding 8: a scan with a copier's header as its only text counted as a text PDF and was held on a correct reading. | Me | Caught by the independent review. Fixed by D24; tests F8 (copier header treated as a scan; a true text PDF with one misread value still held). |
| M23 | Review finding 9: era dates outside their era were accepted (令和元年4月1日, 平成35年, 令和0年, S64.1.10). | Me | Caught by the independent review. Era year must be at least 1 and the date inside the era; test F9. |
| M24 | Review finding 10: the amount parser accepted misplaced commas and read `1.000` as 1. | Me | Caught by the independent review. Only correctly grouped thousands are accepted; a dot and three digits is unreadable; test F10. |
| M25 | Review finding 11: malformed or oversized requests returned 500 with internal messages. | Me | Caught by the independent review. Now 400 or 413 with a plain message; a real fault returns a generic 500 and is logged on the server; test F11. |
| M26 | Review finding 12: a review save could overlap a registration the same way as finding 1. | Me | Caught by the independent review (reasoned there, not reproduced). Fixed by D22; test F12 covers the overlap after the fix. |
| M27 | Review finding 13: when a PDF's text came from OCR, the PDF-text check is not independent of the model, because the same text is given to the model. | Me | Caught by the independent review. Not fixable without a model; stated as a known limit in the README and below. |
| M28 | Re-review N1: the round-2 rule for text-versus-scan compared the PDF's text with the model's own reading, so the worse a real text PDF was misread, the more likely the PDF-text check switched itself off. Invoice 01 read wrong in 5 of 8 key values, with consistent arithmetic, was classed as a scan and registered with the wrong number and total. The cause was a mistake in the orchestrator's round-2 instruction ("by its content, not its length"), which allowed comparing against the reading, and in my implementation of it, which did exactly that. | Orchestrator's instruction and me | Caught by the independent re-review. Fixed by D27; tests N1 (5 of 8 and 8 of 8 misread, both held and not registrable; copier header a scan; letter-spaced text held, not skipped). |
| M29 | Re-review N4: with the lock disabled every test still passed, and with only the conditional writes disabled the race tests passed too; each defence hid the other's absence. | Me | Caught by the independent re-review's mutation runs. Fixed by D28, with a test that fails when the lock alone is removed. |
| M30 | Re-review N2: ㈱山田製作所 and (株)山田製作所 were held as SUPPLIER_NAME_UNKNOWN although they are routine spellings of 株式会社山田製作所. | Me | Caught by the independent re-review. Fixed by D29, with tests in both directions. |
| M31 | Re-review observation: one "possible duplicate" acknowledgement cleared both the in-app and the accounting-list holds without saying so. | Me | Caught by the independent re-review. The checkbox and the recorded text now say it covers every similar record listed, with the count. |
| M32 | Round-4 R1: the round-3 text-or-scan rule counted characters over the whole document, so an 8-page scan with a copier header on each page (296 characters) was classed as a text PDF and held on every value. | Me | Caught by the orchestrator's own probe in the final check. Fixed by D31; test with an 8-page copier-header scan, and sample 02 (totals on page 2) still a text PDF. |
| M33 | Round-4 R2: a PDF-text hold on a correct reading could not be cleared by a person. Confirmed in the code before fixing: TEXT_LAYER_MISMATCH had no acknowledgement, the check was skipped only for fields the reviewer had edited, and saving an unchanged value is refused; the only way out was to edit a value away and back in two saves, recording changes that never happened. | Me | Caught by the independent review's final check. Fixed by D32; tests: a letter-spaced text layer cleared with a reason then registers, refused without one, and an unacknowledged value held again. |
| M34 | Round-4 R3: values printed beside ASCII letters or digits with only spaces between were held, because whitespace was removed before the boundary test. | Me | Caught by the independent review's final check. Fixed by D33; tests with the reviewer's two cases and A-1 inside A-10. |
| M35 | First live run, invoice 08: gpt-6-luna listed one handwritten note instead of two, missing 至急, and transcribed the red "→ 3/15 に変更" as "5 に変更", describing it as a correction of the bank account number's last digit. The red note sits over the bank account line; the reference reads it as a change of the due date to 3/15. | Model | The handwriting rule held the invoice for a person, so nothing was registered. No check compares what the handwriting means, so the misleading description reaches the reviewer; only the reviewer looking at the original catches it. The evidence script compares only the number of handwriting notes (2 expected, 1 read), not their text. |
| M36 | First live run, invoice 09: gpt-6-luna read the registration number as T40400400400404 (14 digits after the T) instead of T4040004000404, and flagged the field as unclear itself. | Model | Caught three ways: the model's own unclear-field flag; the well-formed check (T + 13 digits) on the first reading; and the second look, triggered by the total check, which read T4040004000404. The two readings differ, so the invoice is held (READINGS_DIFFER) as well as for the printed total, which is a real error in the document. |
| M37 | gpt-6.2-sol held invoices 01 and 02 (text PDFs) for an unclear field, writing that no page image was provided so it could not check for handwriting. The input tokens for text PDFs on both models (1,806 to 3,117) are close to a text-only request, against about 3,900 for a one-page image, which suggests the API passed text PDFs to the model without page images although the request asks for `detail: "high"`. | API or model; cause not verified | Seen in the comparison run. Not changed: a person must decide whether to send text PDFs as page images too. If page images are absent, handwriting on a text PDF is not seen by the model. |
| M38 | The app accepted any Host and any cross-site request (S1, S2), stored raw provider error text including a malformed key (S3, S4), had no upload cap (S5), sent no security headers (S6), started the accounting API on every interface (S7), and left data readable by other users (S8). | Me | Found by the independent security sanity test (2026-12-11), which registered an unconfirmed invoice and changed a held one from a page on another origin. All eight fixed (D38, D39) with tests in `test/security.test.ts`; the attack page re-run and refused. |
| M39 | The new page CSP blocked the review form's inline `onsubmit="return false"` handler (and an inline `style=`), so a press of Enter in the form would have reloaded the page. | Me | Caught by the headless Chrome check required for S6 ("Executing inline event handler violates … script-src 'self'"). Moved into `app.js` (`addEventListener('submit', …)`) and `style.css`; the re-check showed no CSP message on the list, a PDF review and an image review. |
| M40 | The S5 cap was applied in `accept()` only, so "read again" bypassed it (B1); the cap limited files waiting, not volume over time (B2); the redaction guard matched only the whole key and whitespace-separated parts of 8+ characters (B3). | Me | Found by the reviewer's re-test (2026-12-11). Fixed as in D41 with tests in `test/security.test.ts`. While testing B3, two first versions of my own test failed: the whitespace-free search also takes up to 7 characters of the neighbouring word (documented, kept: more is removed, never less), and the release secret scan flagged my fake test keys written as literals (now built from parts, as in the S3/S4 tests). |
| M41 | L3: the second-look instructions had no instruction/data boundary, although the second look sends the same document and a differing reading replaces draft values. | Me | Caught by the independent lead review (2026-12-12). Fixed (D42); `test/lead-review.test.ts` checks the rule in both prompts. Not run live (no model calls allowed). |
| M42 | L4: `reasoning: { effort: 'medium' }` was sent to every model, so switching `OPENAI_MODEL` to a model without reasoning would fail every request. | Me | Caught by the independent lead review. `OPENAI_REASONING_EFFORT` (D42); test of the request with and without it against a local stand-in. |
| M43 | L5: a second look that failed (error, invalid output, daily limit) returned silently, leaving no trace for the reviewer or the log. | Me | Caught by the independent lead review. SECOND_LOOK_FAILED info note with a fixed, redacted reason, kept across re-checks, and one redacted log line (D42); tested for all four causes. |
| M44 | L6: the evidence script scored handwriting by the number of notes only, so gpt-6.2-sol's "472 of 472" hid its misreading of invoice 08's red note (→ 3/15 read as 3715, taken as a bank-account change). | Me | Caught by the independent lead review. `tools/evidence-compare.ts` reports printed fields and handwriting separately and compares the text after normalising width and spaces. Recounted with no model calls (source corrected in M57: the handwriting came from the hold messages, not a stored reading): luna printed 459/460, handwriting 1/3; sol 460/460, 2/3; luna (P2 run) 459/460, 1/3. All three runs read 08's red note's meaning wrong. Corrections added to the three reports and `model-comparison.md`. |
| M45 | L7: numeric settings were read with `Number()`, so `WORKERS=0` stalled the queue and `MAX_QUEUED_FILES=abc` (NaN) disabled the cap. | Me | Caught by the independent lead review. Validated at start-up (D42); tests for every setting and for the app exiting with the message. |
| M46 | L8: the SDK's retry behaviour was implicit and undocumented. | Me | Caught by the independent lead review. `maxRetries: 2` set explicitly with a comment; behaviour stated in the README; a test counts 3 requests for a failing call. |
| M47 | L9: the daily ceiling counts by the computer's local date, which was not documented; on a UTC server it would restart at 09:00 in Japan. | Me | Caught by the independent lead review. Stated in the README, `.env.example` and `docs/security.md` with `TZ=Asia/Tokyo` as the example. |
| M48 | QA D01: on the review screen, "Register this invoice" stayed enabled after an unsaved edit, so the confirmation showed and would have registered the saved values while the form showed others. | Me | Caught by the independent QA (2026-12-12). The form records its field values when loaded; any difference disables the button, shows a note, and closes an open confirmation; undoing re-enables it. The server still registers only the saved, checked version. Browser test `test/browser/screens.browser.ts`. |
| M49 | QA D02: invoice rows were clickable table rows with no link or button, so a keyboard user could not open a review. | Me | Caught by the independent QA. The file name is now a link to the review; row clicks still work; a visible focus ring on links, buttons and fields. Browser test: Tab reaches the link, Enter opens the review. |
| M50 | QA D03: review fields and list checkboxes had no accessible names (26 of 27 controls on one review). | Me | Caught by the independent QA. `<label for>` for labelled fields; `aria-label` such as "Line 2, amount", "Tax row 1, rate %" and "Select invoice #3 invoice_03.pdf"; line names follow added and removed rows. Browser test reads Chrome's accessibility tree (Accessibility.getFullAXTree) on the list and on two reviews: no unnamed control. |
| M51 | QA D04: an empty file and a text file named .jpg were both reported as "Unsupported file type", pointing the user to the wrong fix. An existing test asserted that message. | Me | Caught by the independent QA. Separate reasons (empty; named as an accepted type but not one; other); the existing test updated; tests in `test/qa-fixes.test.ts`. |
| M52 | QA D05: the second reading always replaced the first in the draft; in the QA run it replaced invoice 09's correct registration number with a wrong one and added a supplier conflict. | Me (design) | Caught by the independent QA. New rule D43; tests for both orders by the partner master, a text-PDF tie-break, no evidence and conflicting evidence, and end to end on invoice 09 and a text PDF. One earlier test expected the draft to take the second reading because it made the sums add up; it now expects the first reading, with the arithmetic hold kept, and the person corrects it. |
| M53 | QA D06: a tax rate printed as "10 percent" was not read as 10%, so a valid invoice was held with four tax issues. | Me | Caught by the independent QA. `parsePercent` also accepts percent, per cent, pct and パーセント after width folding; full-width ％ and labels such as 税率 already worked and are now tested; "10" and "ten percent" stay unreadable and held. |
| M54 | QA re-test: once, while a file was processing, the list was shown although the address was `#/doc/1`. A list request already in flight when the address changed still replaced the view (route() cleared the poll timer, not the request). | Me | Caught by the independent QA re-test (2026-12-12). Every render now takes a ticket and draws only if, after each await, it is still the latest and the address is still the one it was started for; opening the registration confirmation also invalidates renders in flight. Browser test: the list request is held with DevTools Fetch interception, an invoice is opened, the old response is released, and the review stays. The test failed before the fix and passes after it. |
| M55 | Principal B1: the successful attempt and the document's registered status were two separate writes. A crash between them left a "processing" document with no pending attempt; restart recovery re-queued it and it came back ready, so an invoice already in accounting could be sent again. | Me | Caught by the independent principal review (2026-12-12), which reproduced it with a restart probe. Fixed (D44). `test/crash-recovery.test.ts` (6): a crash before the POST, after the reply but before the commit, and after the commit, each restarted, each with at most one accounting record and the right final status, nothing resent; the reviewer's state rebuilt directly, with and without the record in accounting; the transaction rolls back. With the recovery rule disabled the two probe tests fail ("duplicate" with the record present, "ready" with the accounting list empty, the reviewer's result); with it they pass. |
| M56 | Principal M1: the tax-rounding test used only fractions below half a yen, so it still passed if `Math.floor` was replaced by `Math.round`. | Me | Caught by the independent principal review. New case per tax code: 10% of 1,005 = 100.5 and 8% of 1,010 = 80.8; the rounded-down tax is accepted and the rounded-up one held. With the mutation applied, the new test fails and the old one still passes; restored. |
| M57 | Principal M2: the L6 correction said the handwriting figures were "recomputed from the stored JSON". The JSON stores no first reading and no handwriting entries. The printed-field figures came from the JSON's stored field comparison; the handwriting figures from the model's transcriptions parsed with a regular expression out of the HANDWRITING hold message (the `reason` text in the JSON, also shown in the reports), by a one-off script that was not kept. | Me | Caught by the independent principal review. Wording corrected in the three reports, `model-comparison.md` and M44; the script is now `tools/evidence-legacy-recount.ts` and reproduces the figures; the evidence script now stores each document's whole first reading and the evaluator's version in the JSON (not run: no model calls). |
| M58 | Principal M3: the model's `page_count_seen` was required in its output but never used, so a reading that skipped a page of a multi-page PDF could be ready if what it read added up. | Me | Caught by the independent principal review. Compared with the PDF's page count from intake; fewer pages read is held as PAGES_NOT_READ until a person has checked every page (with a reason); agreement is weak evidence only. Tests: sample 02 (2 pages) with the stub reporting 1 is held and not registrable, then cleared by a person; the normal reading, more pages reported, and images are not held. |
| M59 | Lead QA D-B01 (P1, sign-off refused): for invoice 10, whose supplier is not in the master, choosing an unrelated partner (P-1001) with any reason made the invoice ready under the wrong company. The existing test asserted that a free choice was accepted. | Me (design) | Caught by the independent Lead QA (2026-12-12). Rule D45; the invoice-10 test now expects the hold; `test/leadqa-fixes.test.ts` covers a contradicting number (no acknowledgement clears it), the matching-number case, no number with name, alias and unknown name, a malformed number, the QA's steps through the app, and a misread number corrected with a reason. |
| M60 | Lead QA D-B02: a headline "JPY 3,850" was held as unreadable. | Me | Caught by the independent Lead QA. `parseAmount` accepts the code JPY before or after the number, with or without a space; 円 and ¥ already worked; USD and other codes stay held. Tests. |
| M61 | Lead QA D-B03: after a reviewer changed a quantity from 2 to 1.5, FRACTIONAL_VALUE said "Line 1 quantity is 2", the printed value, not the saved one. | Me | Caught by the independent Lead QA. The message names the checked value and, where it differs, the printed one: "Line 1 quantity 1.5 (printed 2) is not a whole number…". Unit test and through a review save. |
| M62 | Lead QA A1: when Python could not open port 8080 because permission was refused, the start script still said the port was probably used by another program. | Me | Caught by the independent Lead QA. The Handler is now served by `scripts/serve_accounting_api.py` (accounting_api.py unchanged), which exits 3 for a port in use, 4 for permission refused, 5 otherwise; `npm start` gives advice for each and a neutral message for anything else. Tested on free ports (a held port; a macOS sandbox denying the bind) and by hand with `npm start` (8080 held by another web server; the start script under the same sandbox). |
| M63 | Lead QA A2: Ctrl+C printed a Python traceback from the bundled accounting API. | Me | Caught by the independent Lead QA. The wrapper stops quietly on SIGINT or SIGTERM with one line, "Accounting API stopped."; tested for both signals, and by hand with `npm start` stopped by a Ctrl+C to the whole process group and by SIGTERM: no traceback. |
| M64 | Lead QA A3: the README's start block began with copying `.env.example` without saying it is optional for a first start with no key. | Me | Caught by the independent Lead QA. Stated in the README. |
| M65 | Lead QA re-test (P3): run by hand as `python3 accounting_api.py`, the accounting API prints Python's KeyboardInterrupt traceback when stopped with Ctrl+C. | Not fixable | Caught by the independent Lead QA re-test (2026-12-12, sign-off YES). Documented, not fixed: `accounting_api.py` must stay byte-identical to the brief, so its own main() cannot change. The README says so beside the manual command; `npm start` stops it quietly (M63). |
| M66 | `AGENTS.md` named `.claude/` as a repository path. That folder is a local agent-settings folder in this worktree, not part of the repository, so on a clean copy of what would be delivered the new AGENTS.md release test failed (1 of 178). I had verified only in the worktree. | Me | Caught by the orchestrator's clean-copy check (2026-12-13). The folder is now named in plain text, not as a path. Verified the same way: `git ls-files -co --exclude-standard` (without `.env` and `data/`) exported to a temporary folder, `npm ci` there, and all five checks run. |
| M67 | A currency code the model transcribes as printed in full width (ＪＰＹ) was not folded before comparison, so the invoice was held as NOT_JPY. | Me | Caught during Phase 9 validation planning (2026-12-13). `src/convert.ts` now width-folds the currency with `normKey` before upper-casing; other currencies, half or full width, are still held. Tests in `test/harness-followups.test.ts` fail without the fix. A reviewer typing a full-width code (`src/review.ts`) was outside this change and is not folded. |
| M68 | The M67 fix covered only the model's reading: on the review screen, `src/review.ts` upper-cased a typed currency without width-folding it, so ＪＰＹ typed on a Japanese keyboard stayed held as NOT_JPY, and typing it over JPY counted as a change that needed a reason. | Me | Caught in the follow-up review of the harness work (2026-12-13), as M67 had noted. `src/review.ts` now folds a typed currency with `normKey`, as `src/convert.ts` does; another currency, typed in half or full width, is still held, and ＪＰＹ over JPY is no change. Tests in `test/harness-followups.test.ts` fail without the fix. Approved by the user on 2026-12-13, together with the skill-table wording "Planning or editing a safety-critical path" in `AGENTS.md` and the `safety-rule-change` description, because Codex named that skill but did not open it on a planning-only task. |

## Deviations from the scope document (`docs/phase-1-scope.md`)

| What | Scope says | Why it differs |
|---|---|---|
| The review screen has a list of versions and registrations for the invoice | Section 5 lists "a history panel" as not in Phase 1 | Kept: it is how the stored payload sent, the response and the accounting ID are shown beside the source file (item 7), and how a reviewer sees that the first reading is unchanged (item 2). It is a plain list for one invoice, with no search or filters. |
| The browser code is JavaScript | TypeScript, one app | The browser cannot run TypeScript without a build step; the server is TypeScript. |

## Verification log (2026-12-11)

All results below were produced with the **test stub** (hand-written readings) in place of the
model. They test the app's logic, conversion, checks, review and registration. They say nothing
about how well a model reads the invoices.

- `npm test`: 69 tests pass (unit, end-to-end with the real `accounting_api.py`, review, second
  look, registration errors, release checks). `npm run typecheck`: no errors.
- Start command, each from a fresh copy containing only the files git would deliver (no
  `node_modules`, no `.env`, no `data/`):
  1. port 8080 free, no key: dependencies installed, bundled API started, app started and said
     "Model key not configured"; an upload ended `failed` with that reason; Ctrl+C stopped both.
  2. an accounting API already running on 8080 (with one record in it): reused, its record intact;
     left running when the app stopped.
  3. `.env` copied from `.env.example` (empty key), port 8080 free: started, missing key stated;
     invoice 09 uploaded was routed as a scan-only PDF and ended "model key not configured".
  Also: port 8080 held by a program that is not the accounting API gives a plain error.
  Data from run 1 was still there after a restart.
- Screens, in the Orchestrator browser panel, against the stub server and the real accounting API:
  the list showed 7 ready, 4 held (04, 08 handwriting; 09 total; 10 supplier), 1 duplicate (07),
  and the broken file failed. 08 was resolved by choosing the handwritten date 2026-03-15: a save
  without a reason was refused with "A written reason is required for: dueDate,
  cleared:handwriting"; with a reason it became ready. 04 was resolved by recording that the note
  changes nothing. "Select all ready" → "Register selected" registered 9 invoices (the 7 plus 04
  and 08) as ACC-0001 to ACC-0009; the accounting API's own list held exactly those 9 (08 with due
  date 2026-03-15, 02 with 26 lines); 07, 09 and 10 were not in it; sending 01, 07, 09 and 10
  again sent nothing.
- Not driven in the browser: choosing files with the file picker. The Mac's screen was locked, so
  the native file dialog could not be operated; the 12 files and a broken PDF were sent to the
  same upload endpoint the page's own upload code calls (raw bytes, name in a header). The
  confirmation dialog before registering was answered through the browser tool and was not
  inspected visually.
- Invoice 01 in the browser's own PDF viewer showed its Japanese text intact (the viewer
  substituted a system Japanese font for the unembedded HeiseiKakuGo-W5). Not checked on a
  machine without Japanese fonts.

## Reference values compared with my own reading of the 12 files

I read the three text PDFs' text layers (decoded directly, and again through pdf.js) and looked
at the ten images (including the JPEG inside invoice 09). Every value in
`reference_values.json` agrees with what I read: no disagreements. Observations, none of which
contradicts the reference:

- Only invoices 03 and 08 print a tax rate per line. For the other ten, the reference's per-line
  `tax_rate_percent` is inferred from the single rate printed in the totals; the app applies the
  same inference by rule and says so.
- Every lump-sum line on the samples prints 式 itself, so the "missing unit becomes 式" rule is
  never triggered by the samples.
- 08 prints the 10% tax row before the 8% row, as the reference lists them.
- 08's red handwriting overlaps the bank account number line (お振込先), not only the due date.
- 11: at the resolution I viewed, I could not tell パ from バ in トイレットペーパー; the reference's
  パ is the expected word.

## Open items needing a model key

The live evidence run (field accuracy, timing, tokens, cost); whether the provider renders the
unembedded font of invoices 01–03 (the app sends the text layer to remove the dependence);
whether a real reading of 07 (skewed, low resolution) or 04/08 (handwriting) matches the
hand-written readings; the prompt and the `medium` effort setting; the "outside the 12" invoice
through the real model.

## Verification log, second round (2026-12-11, after the orchestrator's browser check)

Same set-up: test stub, real `accounting_api.py` on 8080, Orchestrator browser panel. The 12
samples were again sent to the page's upload endpoint, not through the file picker.

- Invoice 08's review screen showed the whole page fitted in the panel, including the blue 至急 and
  the red "→ 3/15 に変更", with an "Open the full-size image" link. Invoice 01 (PDF) still opened in
  the browser's own viewer.
- Invoice 01, "Register this invoice": the in-page confirmation appeared, listing #1,
  株式会社山田製作所, YM-2026-0107, 334,400. Cancel removed it; the invoice stayed ready, with no
  registration attempt and 0 records in the accounting API. Opened again and confirmed:
  "Registered as ACC-0001", and the accounting ID shown on the screen.
- From the list, "Select all ready" then "Register selected": the confirmation listed the six
  remaining ready invoices with supplier, number and total; Confirm registered all six
  (ACC-0002 to ACC-0007).
- Double click on Confirm (invoice 04, made ready through the review endpoint with a reason):
  one registration attempt, one record (ACC-0008).
- Width: the review screen was loaded in an 850 px-wide frame on a throwaway local page (the
  browser tool cannot resize its panel). It stacked to one column; the original, issues, fields,
  tax table and lines table all stayed inside the frame edge with no sideways scroll.
- Not checked: the "Open the full-size image" link was not clicked; widths between 900 and 920 px
  were not looked at; the confirmation step was not tried with the keyboard only.

## Known limit (review finding 13)

When a PDF's text was added by OCR rather than written by the document's author, the PDF-text
check is not independent of the model: the same text is given to the model, so an OCR error in
the invoice number, a date or the registration number can be copied by the model and then
"confirmed" by the check. The arithmetic checks do not cover those fields. Testing this needs a
real model.

## Verification log, third round (2026-12-11, after the independent review)

- `npm test`: 86 tests pass, including `test/review-findings.test.ts` with a test for each of
  findings 1-12. `npm run typecheck`: no errors.
- The 12 samples, with the stub and the real accounting API, still end 7 ready, 1 duplicate,
  4 held, and the outside-layout invoice still registers (the existing sample tests, unchanged).
- Invoices 01-03 are still taken as text PDFs: their embedded text contains 8 of 8, 31 of 31
  and 10 of 10 key values. Invoice 09 has no embedded text.
- Not done: the finding 1 and 12 tests were not run against the code from before the fix, so I
  have not shown that they fail without it; the reviewer's scripts showed the failure.

## Verification log, fourth round (2026-12-11, after the re-review)

- `npm test`: 92 tests pass. `npm run typecheck`: no errors.
- The 12 samples, with the stub and the real accounting API, end 7 ready, 1 duplicate, 4 held
  (test/samples.test.ts), and the outside-layout invoice registers (same file).
- Intake classification of the samples: 01 (309 visible characters, 10 comma-grouped amounts),
  02 (922, 56) and 03 (355, 13) are text PDFs; 09 has no embedded text and is a scan.
- Mutation runs on throwaway copies, running `test/review-findings.test.ts` (23 tests):
  - lock disabled (`withLock` runs the operation directly): 1 failure, "N4 (lock): a re-check
    started before a review save cannot overwrite the saved values with stale ones" (the saved
    number YM-2026-0122-B was overwritten with YM-2026-0122);
  - final-status rule removed from `Store.updateDocument`: 1 failure, "F1: the store itself
    refuses to move a document out of a final status";
  - both removed: 4 failures, the two above plus the F1 and F12 race tests (status "ready",
    expected "registered").

## Known limits added in round 4 (no code change)

- A PDF whose own text is very short and has no comma-grouped amounts on any page is read as a
  scan, so it gets the same checks as a scan and not the PDF-text check.
- On scans and images nothing independent checks the invoice number, registration number or
  dates. The protections there are the model's unclear-field flag, the supplier and duplicate
  checks, and the person who confirms.

## Verification log, fifth round (2026-12-11)

- `npm test`: 96 tests pass. `npm run typecheck`: no errors.
- The 12 samples, with the stub and the real accounting API, still end 7 ready, 1 duplicate,
  4 held (test/samples.test.ts).
- Page-by-page classification: a scan with a copier header on 1 or 8 pages is a scan; 01, 02
  and 03 are text PDFs (first qualifying page: 309 characters and 10 amounts, 712 and 46,
  355 and 13); 09 has no embedded text.
- Not looked at in the browser this round: the new checkbox for the PDF-text hold was tested
  through the review API, not clicked on the screen.

## OpenAI documentation used for the provider change (read 2026-12-11)

- Models and the four candidates: <https://developers.openai.com/api/docs/models>,
  <https://developers.openai.com/api/docs/models/gpt-6.2-astra>,
  <https://developers.openai.com/api/docs/models/gpt-6.2-sol>,
  <https://developers.openai.com/api/docs/models/gpt-6.1-terra>,
  <https://developers.openai.com/api/docs/models/gpt-6-luna> (inputs, structured-output support,
  context and output limits, prices).
- PDF input, base64 `file_data`, PDF `detail`, file size limits (under 50 MB per file, 50 MB per
  request): <https://developers.openai.com/api/docs/guides/file-inputs>.
- Image input as base64 data URL, `detail` levels and the 30,000-patch limit, 512 MB request
  limit: <https://developers.openai.com/api/docs/guides/images-vision>.
- Structured output with `text.format` and a strict JSON Schema, refusals, incomplete output, schema
  restrictions: <https://developers.openai.com/api/docs/guides/structured-outputs>.
- `reasoning.effort` values per model, reasoning tokens in `usage`, `status: "incomplete"` with
  `max_output_tokens`: <https://developers.openai.com/api/docs/guides/reasoning>.
- Error codes: <https://developers.openai.com/api/docs/guides/error-codes>.
- The SDK's own type definitions (`node_modules/openai`, version 7.72.0) were read for the exact
  field names and error classes.

## Verification log, provider change (2026-12-11)

- `npm test`: 96 tests pass. `npm run typecheck`: no errors.
- From a clean copy with the empty-key `.env`, port 8080 free: `npm start` installed the
  dependencies, started the bundled accounting API and the app, and printed "Model key not
  configured: set OPENAI_API_KEY in .env and restart."; `/api/status` showed model
  `openai/gpt-6.2-astra` with the same problem; an uploaded invoice_05.jpg ended "failed" with that
  message; Ctrl+C stopped both processes.
- `.env` created from `.env.example` with the key empty; `git check-ignore -v .env` reports
  `.gitignore:3:.env`; it does not appear in `git status`.
- A search for "anthropic" and "claude" finds none outside this record, `TAKE_HOME.md` (the brief
  mentions Claude among AI tools) and `InvoiceOps_Two_Phase_Plan.md`, which were not to be changed. (The old plan was later replaced by `docs/phase-1-scope.md`, at the user's request.)
- Not verifiable without a key: whether the API accepts the request at all (model name, the
  `input_file` and `input_image` parts, the strict schema, `reasoning`, `max_output_tokens`,
  `store: false`); whether the model returns JSON that fits the schema; the PDF route with the
  unembedded font of invoices 01-03; the error messages for each API error; token counts, time and
  cost.

## Verification log, first live run (2026-12-11, gpt-6-luna)

Model `gpt-6-luna`, chosen by the user in `.env`. Price used for the computed cost:
$0.1 per million input tokens and $0.5 per million output tokens, Standard tier, from
<https://developers.openai.com/api/docs/models/gpt-6-luna>, read 2026-12-11. Costs below are
computed from the tokens the API reported and that price; they are not billed amounts.

- Smoke test (invoice_01.pdf, invoice_05.jpg): the API accepted the request as written (PDF as
  `input_file`, image as `input_image`, strict JSON Schema, `reasoning.effort: medium`); both
  ended ready. No change was needed. These two documents were then deleted with `npm run reset`
  and the bundled accounting API restarted empty.
- Evidence run on the 12 samples with `--register`:
  `docs/evidence/evidence-run-2026-12-11T08-27-47-129Z.md` and `.json`.
  - Outcomes match scope section 4 exactly: 01, 02, 03, 05, 06, 11, 12 ready and registered
    (ACC-0001 to ACC-0007); 07 duplicate of 01; 04 and 08 held for handwriting; 09 held for the
    total (147,496 against the printed 147,497); 10 held, supplier not in accounting. No hold was
    resolved by hand.
  - The model's first reading matched the hand-read reference in 470 of 472 compared fields. (Corrected 2026-12-12, L6: printed fields 459 of 460; handwriting 1 of 3 notes transcribed; see `docs/evidence/model-comparison.md`.)
    The two differences are M35 (08, handwriting) and M36 (09, registration number); both are
    model misreads, not reference errors. The comparison does not cover the text of
    handwriting; 04's note was read as "受領 1 / 20 経理" (spaces differ from the reference only).
  - One second look (09): it changed only the registration number, to the correct value.
  - Measured processing time per invoice: 3.0 to 15.2 s, median 4.9 s, mean 6.6 s (09 with its
    second look was the longest). Tokens: 43,968 in and 10,177 out for the 12 (13 calls);
    mean 3,664 in and 848 out per invoice. Computed cost: about $0.0008 per invoice, $0.0095 for
    the 12; at 1,000 invoices a month about $0.79 (an estimate from the mean).
  - No API errors and no failures.
- Outside the 12 (test-inputs/outside-layout-01.png): every field read correctly, including the
  era issue date, the slash due date, the `¥111,474-` headline and a line with no unit (式 by
  rule); ended ready. Left unregistered, as the brief asked only to upload it. 4,106 tokens in,
  626 out, 4.0 s.
- All model calls in this run: 16 (2 smoke, 12 + 1 second look, 1 outside), 53,744 tokens in and
  11,797 out, computed cost about $0.011.

## Verification log, demo run and model comparison (2026-12-11)

- Handwriting wording (D35) and default model `gpt-6-luna` (D9): `npm test` 97 pass,
  `npm run typecheck` clean.
- Demo run on `gpt-6-luna` (13 calls), from empty data: the same outcomes as the evidence run.
  Readings differed slightly: 08 again showed one handwritten note read as a bank-account change,
  this time also marked unclear; 09's registration number was misread differently
  (T4040040000404, well-formed, not marked unclear) and corrected by the second look. Screenshots
  and notes: `docs/demo/`.
- Comparison run on `gpt-6.2-sol`, started with `OPENAI_MODEL=gpt-6.2-sol` in the process
  environment only (`.env` unchanged; the app reported `openai/gpt-6.2-sol` before any upload):
  `docs/evidence/evidence-run-2026-12-11T08-40-06-791Z.md`, compared in
  `docs/evidence/model-comparison.md`. 10 of 12 outcomes as expected (01 and 02 held, M37);
  472 of 472 fields matched (corrected 2026-12-12, L6: printed fields 460 of 460, handwriting 2 of 3 notes, 08's red note misread); 1 second look; 4.4 to 15.6 s per invoice, mean 7.7 s; 45,385 tokens
  in and 5,734 out; computed cost about $0.0123 per invoice at $2/$10 per million tokens
  (<https://developers.openai.com/api/docs/models/gpt-6.2-sol>, read 2026-12-11). The
  outside-layout invoice was read correctly and ended ready. No API errors. Afterwards a plain
  `npm start` reported `openai/gpt-6-luna`.

## M37 answered: does a PDF with its own text reach the model as a page image? (2026-12-11)

Controlled check on `gpt-6-luna`, 5 API calls (2 readings through the app, 3 input-token counts,
which generate nothing). Test inputs in `test-inputs/` (see `NOTES.md`): `searchable-scan-08.pdf`,
invoice 08's scan as a full-page image with an invisible OCR-style text layer of its printed
content (the app classes it as a text PDF: 300 visible characters, 9 comma-grouped amounts), and
`scan-only-08.pdf`, the same page with no text layer (classed as a scan).

| Input | Input tokens | Handwriting reported by the model |
|---|---|---|
| searchable-scan-08.pdf through the app (text PDF) | 4,798 | yes: 至急 and the red notes; held for handwriting |
| scan-only-08.pdf through the app (scan) | 4,186 | yes: the same; held for handwriting |
| invoice_01.pdf alone, `detail: high` (count only) | 320 | n/a |
| invoice_01.pdf alone, `detail: low` (count only) | 315 | n/a |
| scan-only-08.pdf alone, `detail: high` (count only) | 3,018 | n/a |

Answer: it depends on what the page is made of, not on whether the PDF has a text layer. A page
that is a scanned image reaches the model as an image, with or without an OCR text layer: the
searchable scan's handwriting was seen and held. A born-digital page of vector text reaches the
model as text only: invoice 01 costs 320 tokens whatever the `detail`, against about 3,000 for one
page image. The usage details in the response report only cached tokens, so this rests on the
token counts and on what the model reported. OpenAI's file-inputs guide says "For **PDF files**,
the API extracts both text and page images and sends both to models that accept image inputs"
(<https://developers.openai.com/api/docs/guides/file-inputs>); the counts show that for a page of
vector text no page image is counted.

Consequences: handwriting needs paper, so a handwritten note always comes as a scan, which is seen.
What the model cannot see on a born-digital PDF is anything that is not text: a stamp or seal drawn
as vector graphics, a PDF annotation or comment added in a viewer, and the layout itself. It also
means the model never saw a rendering of invoices 01-03, only text (decision D4's concern about the
unembedded font does not arise for this provider). gpt-6.2-sol's "no page image" note on 01 and 02
was accurate. Not changed; options reported to the orchestrator.

## M37, part 2: do annotations added in a PDF viewer reach the model? (2026-12-11)

Test input `test-inputs/annotated-01.pdf` (see `NOTES.md`): invoice 01 with three viewer
annotations, each with an appearance stream: a red FreeText "支払期日 3/15 に変更" above the due date,
a red Ink stroke through the printed due date, and a sticky note whose contents are 至急. macOS
Quick Look renders all three (`test-inputs/annotated-01.png`); a viewer shows the sticky note as an
icon, with its text in a popup. The app classes the PDF as a text PDF. Its own PDF text (pdf.js
`getTextContent`) contains neither the FreeText text nor the sticky-note text. 4 model calls, no
second looks; each run started from empty data, and the app reported the intended model before
any upload (gpt-6.2-sol and gpt-6.2-astra set in the process environment only, `.env` unchanged).

| Model, input | FreeText seen | Ink stroke seen | Sticky note (至急) seen | Input tokens | Status |
|---|---|---|---|---|---|
| gpt-6-luna, annotated-01.pdf | yes, reported as handwriting | no | no | 1,817 | held (handwriting) |
| gpt-6.2-sol, annotated-01.pdf | yes, reported as handwriting, also marked unclear ("appears in the parsed page text but not in the embedded PDF text. No page image was provided") | no | no | 1,933 | held (handwriting, unclear field) |
| gpt-6.2-astra, annotated-01.pdf | yes, reported as handwriting, also marked unclear | no | no | 1,933 | held (handwriting, unclear field) |
| gpt-6-luna, annotated-01.png (control, page as image) | yes | yes (reported as a red strikethrough on the due date) | no (only the icon is on the page) | 3,912 | held (handwriting) |

Invoice 01 without annotations used 1,806 input tokens on gpt-6-luna. The 11 extra tokens fit the
FreeText text arriving as extracted text, not as an image. So OpenAI's PDF text extraction includes
the text of a typed FreeText comment, while a drawn stroke and a sticky note's contents do not
reach the model on any of the three models. Sending the page as an image shows the stroke as well.
The prompt's line "Use it together with the page images" (`TEXT_LAYER_NOTE` in
`src/extraction/prompt.ts`) is therefore inaccurate for born-digital pages; it was not changed,
because changing the prompt changes behaviour. The adapter comment and one sentence of
SUBMISSION.md were corrected. Not changed otherwise; options reported to the orchestrator.

The old plan file `InvoiceOps_Two_Phase_Plan.md` was deleted (uncommitted) and the current scope
document copied unchanged to `docs/phase-1-scope.md`, at the user's request on 2026-12-11.

## M37 closed (2026-12-11)

Closed by decision D36. `npm test`: 101 tests pass (new `test/pdf-marks.test.ts`: the annotated PDF
is held with its three marks listed; the acknowledgement is refused without a reason and with one
clears the hold and the invoice registers; a PDF whose only annotations are a link and a pop-up is
not held; invoices 01-03, 09 and an image carry no marks; the 12 samples still end 7 ready,
1 duplicate, 4 held). `npm run typecheck`: no errors. Live check on `gpt-6-luna`, 1 call:
`test-inputs/annotated-01.pdf` ended held for PDF_MARKS (and for handwriting, because the model
reported the typed comment as handwriting), with the typed comment "支払期日 3/15 に変更", the drawing
and the sticky note "至急" listed near the top of the review screen
(`docs/demo/10-review-pdf-marks.png`). The browser's built-in PDF viewer displays the comment, the
stroke and the note icon. Not detectable: marks merged into a computer-made page, for example by
printing an annotated PDF to a new PDF (stated in the README limits). The scope document was copied
again, unchanged, over `docs/phase-1-scope.md`.

## Verification log, linter and prompt injection (2026-12-11)

- Biome added (D37). `npm test` (108 tests), `npm run typecheck`, `npm run lint` and
  `npm run format:check` all pass. 29 findings in `src/` and `public/` fixed without behaviour
  change; two rules switched off for `test/` and `tools/` with a reason in `biome.jsonc`; every file
  formatted once.
- Prompt injection: threat model, tests and results in `docs/security.md`. Deterministic tests
  (`test/prompt-injection.test.ts`, the stub obeying each injection): a changed total, a changed tax,
  a swapped supplier on a text PDF and "not an invoice" are held and not registrable; HTML and script
  in shown fields are escaped. Two residual risks are asserted as such: a swapped known supplier on a
  scan, and withheld handwriting on a scan, both end ready.
- Live, gpt-6-luna, 4 calls: the model followed none of the four injected instructions (printed,
  printed supplier swap, invisible PDF text, PDF comment). Outcomes: held (handwriting), held
  (supplier not in accounting), ready with correct values, held (unclear field and PDF marks). The
  extraction instructions were therefore not changed and the 12 samples not re-run. Gap reported, not
  fixed: hidden PDF text addressed to the model is neither held nor shown to the reviewer.

## Verification log, security sanity test fixes (2026-12-11)

- S1-S8 fixed as in D38 and D39; `docs/security.md` gains "Security sanity test" (finding, fix,
  test, what remains). New tests: `test/security.test.ts` (11) and two in
  `test/prompt-injection.test.ts`.
- The reviewer's attack page (`attack.html`) re-run in headless Chrome against the fixed app (stub
  model, invoices 01, 03 and 10 loaded, mock accounting API on 127.0.0.1): every step was sent and
  refused; no document added, invoices 1 and 2 still ready, invoice 3 still held with only its model
  version, 0 registrations, the accounting API's list empty.
- Headless Chrome: list, PDF review (browser's viewer) and image review show with no CSP message
  (after M39). In the browser panel a PDF was reviewed and registered through the in-page
  confirmation.
- `npm start` (S7, S8): Python listens on `127.0.0.1:8080` only, the app reaches it; the `.env`
  warning was printed (the file was not changed); `data/` 0700 and the database 0600; no
  `__pycache__` written.
- Prompt P2 (D40), live on gpt-6-luna, 18 model calls (limit 22): the four injection cases all held
  with "instruction to AI" (injection-03 was ready under P1); the 12 samples 7 registered, 1
  duplicate, 4 held as before (`docs/evidence/evidence-run-2026-12-11T11-16-21-232Z.md`); the
  outside-layout invoice ready and registered. Comparison table in `docs/security.md`.
- `npm test` (121 tests), `npm run typecheck`, `npm run lint` and `npm run format:check` all pass.

## Verification log, security re-test items B1-B3 (2026-12-11)

- The reviewer's re-test closed S1-S4 and S6-S8 with no bypass of the request guard; B1-B3 fixed as
  in D41. No model calls made in this round.
- New tests in `test/security.test.ts`: B1 (retry beyond the cap 429, no double queueing, only
  accepted retries reach the model), B2 (ceiling reached: not sent, plain failure naming the
  setting, status shows 0 left, survives a restart, read after raising the setting, other days not
  counted; a second look at the ceiling is not made), B3 (the reviewer's transformed-key cases, and
  ordinary text unchanged).
- `.env.example` gains `MAX_QUEUED_FILES` and `MODEL_CALLS_PER_DAY`; README configuration table and
  security notes updated; `docs/security.md` gains the re-test table and residual risks.
- `npm test` (129 tests), `npm run typecheck`, `npm run lint` and `npm run format:check` all pass.

## Verification log, lead review L3-L9 (2026-12-12)

- An independent lead review scored the project 91/100; its findings L3-L9 fixed as in D42 and
  M41-M47 (L1 came from a snapshot without `.env.example` and L2 concerns `SUBMISSION.md`, which
  the user handles). No model calls, no app start, nothing in `data/` touched: a manual QA session
  was using the running app.
- New tests: `test/lead-review.test.ts` (11): both prompts carry the boundary; the request with and
  without `reasoning`; 3 requests for a failing call; `OPENAI_REASONING_EFFORT` parsing;
  SECOND_LOOK_FAILED for a model error, an unexpected error (its text not shown), invalid output and
  the daily limit, kept after a re-check, one redacted log line; handwriting comparison; every
  numeric setting rejected when invalid; `src/main.ts` exiting with the message and no stack trace.
- Evidence counts recounted (M44; the claim that they came from the stored JSON is corrected in M57); `docs/evidence/model-comparison.md` and the
  three reports carry a dated correction; the original output is kept below it.

## Verification log, independent QA D01-D06 (2026-12-12)

- An independent black-box QA ran 44 cases (37 passed; all nine registered invoices matched the
  source in accounting) and found six defects, fixed as in D43 and M48-M53. No model calls: the
  stub and headless Chrome only.
- `npm run test:browser` (new, `test/browser/screens.browser.ts`, Chrome over the DevTools
  protocol, throwaway profile, stub app on a free port): Tab reaches an invoice link with a visible
  focus ring and Enter opens its review, a row click still works (D02); no unnamed control in the
  accessibility tree on the list and on two reviews with lines and tax rows, also after adding and
  removing lines (D03); an unsaved edit disables registration and shows the note, a click opens no
  confirmation, undo re-enables it, an edit closes an open confirmation, and nothing reaches the
  accounting API (D01); no console error apart from the browser's request for favicon.ico. 4 of 4
  pass.
- `test/qa-fixes.test.ts` (11): D04 reasons, unit and through the app; D05 both orders, text-PDF
  tie-break, no and conflicting evidence, end to end on invoice 09 and a text PDF; D06 every
  wording, an unreadable rate held, and "10 percent" making an invoice ready.
- With the stub the 12 samples still end 7 ready, 1 duplicate, 4 held (`test/samples.test.ts`).
- `npm test` (151 tests), `npm run typecheck`, `npm run lint` and `npm run format:check` all pass.

## Verification log, QA re-test follow-up (2026-12-12)

- The QA re-test closed D01-D06 with no new defect (9 of 9 registrations matched the source).
- Stale render fixed (M54); new browser test, 5 of 5 in `npm run test:browser`.
- Documented, no code change: `npm run reset` deletes the record of the day's model calls, so the
  daily ceiling starts again after a reset (README "Reset", `docs/security.md` residual risks); a
  valid PDF uploaded with a .jpg name is accepted as a PDF, because the type comes from the content
  (README "Limits").
- `npm test`, `npm run test:browser`, `npm run typecheck`, `npm run lint` and `npm run
  format:check` all pass.

## Principal review (2026-12-12): each item and what was done

An independent principal-engineer review scored the project 78/100.

| Item | Disposition |
|---|---|
| B1 Blocker: crash between the successful attempt and the registered status | Fixed (D44, M55); crash-boundary tests; the reviewer's state fails without the fix and passes with it. |
| H1 Scan residual risk (substituted supplier, withheld handwriting) | Not fixed: documented (README "Not production-ready yet", `docs/security.md`). The person comparing with the original remains the control; an independent image or dual-control signal is needed before any unattended posting. |
| H2 Identity and roles | Not fixed (out of scope for a local single-user tool); documented. |
| H3 Reconciliation of "registration unknown" | Not fixed; documented. The app never resends; a workflow needs the real system's lookup semantics. |
| H4 Retention, backup, cloud-processing approval | Not fixed; documented. |
| H5 In-memory accounting mock | Not fixed (the mock is the brief's); documented. |
| M1 Tax rounding test missed Math.round | Fixed (M56). |
| M2 Evidence JSON could not reproduce the corrected figures | Wording corrected and the source stated (M57); recount script kept; future runs store the first reading. |
| M3 page_count_seen unused | Fixed (M58). |
| M4 Broad second look | Not changed; documented. |
| M5 Single-process queue and call budget | Not changed; documented. |
| L1, L2 SUBMISSION.md test count and hours | Left to the user (SUBMISSION.md is not edited by this worker). |
| W1 Plain UI, one provider, manual upload | Kept, as the review recommends. |

## Verification log, principal review fixes (2026-12-12)

- No model calls; no app started on ports 3100 or 8080 (tests use free ports and temporary folders).
- B1: `test/crash-recovery.test.ts` 6 of 6; the two probe tests fail with the recovery rule disabled
  and pass with it. M1: the new rounding test fails under the Math.round mutation, passes on the
  real code. M2: `tools/evidence-legacy-recount.ts` reproduces 459/460 and 1 of 3, 460/460 and 2 of 3,
  459/460 and 1 of 3. M3: `test/principal-review.test.ts` 3 of 3.
- `npm test`, `npm run test:browser`, `npm run typecheck`, `npm run lint` and
  `npm run format:check` all pass.

## Verification log, Lead QA D-B01 to D-B03 and A1 to A3 (2026-12-12)

- The independent Lead QA refused sign-off over D-B01; all six items fixed (D45, M59 to M64). No
  model calls.
- `test/leadqa-fixes.test.ts` (11) and `test/startup.test.ts` (5) pass; the invoice-10 test in
  `test/review.test.ts` now expects SUPPLIER_CHOICE_CONTRADICTED.
- By hand, `npm start` with `OPENAI_API_KEY` empty in the environment (the app reported the key as
  not configured; no upload): normal start; Ctrl+C to the process group and SIGTERM each stop with
  "Accounting API stopped." and no traceback; with 8080 held by another web server, the "already in
  use" advice; under a sandbox that refuses binding, the "permission refused" advice. Ports 3100 and
  8080 free afterwards; no process left.
- `docs/phase-1-scope.md` copied again, unchanged, from the user's updated scope.
- `npm test`, `npm run test:browser`, `npm run typecheck`, `npm run lint` and
  `npm run format:check` all pass.

## 2026-12-13 · Independent review follow-up in a separate copy

These entries are proposed for the owner's decision. They leave the earlier record and live evidence intact.

| # | Proposed decision | Alternative considered | Reason |
|---|---|---|---|
| D49 | **Proposed.** Require the displayed revision for saves and approvals. Publish each review version and processing summary atomically. | Serialize operations by ID alone | A lock cannot establish what was displayed in a second tab. The existing recovery path can recheck an interrupted review. |
| D50 | **Proposed.** Use original evidence for changed suppliers. Bind similar-record decisions to individual comparisons and hold conflicting local reissues in both orders. | Accept any reason or use extraction finish order alone | Those shortcuts allowed an unrelated supplier, a new similarity or a revised amount to escape review. |
| D51 | **Proposed.** Validate typed numbers, masked fields, completed responses and exact reread coverage. Use only app-defined locations in requests. | Trust the schema and the API's acceptance of nulls | A syntactically valid response can omit the actual work, and a bad edit can otherwise remove a multiplication check. |
| D52 | **Proposed.** Keep tax-row editing in the existing reasoned review. Send an incorrect non-invoice classification to manual review outside the app. | Add a classification override or an automatic model retry | This recovers missing tax details while keeping false classifications out of the registration path. |
| D53 | **Proposed.** Use a checked ZIP and separate converted-field comparisons from invoice-level checks. | Rely on a Git link or a single field score | The current Git revision omits the implementation. One long invoice can dominate a field count. |

| # | Mistake | How it was caught and addressed |
|---|---|---|
| M69 | Confirmation and recovery could disagree with the saved version. | Two browser tabs and termination during the review GET reproduced it. Revision checks and one SQLite transaction now cover these paths. |
| M70 | A reviewer edit could provide its own evidence, and a duplicate reason covered unrelated matches. | Comparing the original with the Python ledger exposed both. Tests include a corrected amount in both orders and another record arriving after review. |
| M71 | Invalid quantity input, masking and empty rereads could yield misleading results. | Separate operator and simulated reader cases reproduced them. The new tests check the saved values, holds and accounting records. |
| M72 | A timeout assertion depended on two earlier tests. An overlapping-save test assumed automatic acceptance of a changed version. | Isolated execution and the stale approval check exposed these assumptions. The tests count attempts in the current case and require renewed approval. |
| M73 | The first label check changed the identity of an existing missing-value acknowledgement. | The R2 regression failed. The comparison now retains the original missing-value label when absent and adds context when a different token actually occurs. |

The earlier inference about how the provider renders computer-made PDF pages remains unverified.
Missed marks justify independent inspection. Historical runs predate these changes. No paid
validation was performed for this follow-up.

### Follow-up from the ZIP review on 2026-12-13

- **D54 proposed.** Matching amounts cannot settle a copy with unresolved annotations,
  handwriting, uncertainty or a disagreement between readings. Hold both copies until the
  flagged evidence is reviewed. Continue using completion order for ordinary copies.
- **M74.** In a plain-first test the annotated copy carried a possible due-date correction,
  yet the first copy posted. The reverse upload order did not post. Tests now exercise both
  orders, require zero entries before the decision and one after a reasoned clearance.
- **M75.** A signed percentage lost its sign, a nearby rate matched by rounding and an unsafe
  integer lost precision. A missing rate and an unreadable one shared the same fallback.
  Separate synthetic readings reproduced each failure. Reject unsupported numbers, match
  the master rate directly and infer a line rate only when it is actually absent.

### 2026-12-13 · Review of the second delivery

| # | Proposed decision | Reason |
|---|---|---|
| D55 | **Proposed.** Check and reserve the supplier and normalized invoice number from saved attempts in a short SQLite write transaction. | A document lock covers only one file. The existing journal survives a restart and distinguishes a rejection from an uncertain send. |
| D56 | **Proposed.** Retain selection by document and revision. Show both saved dates. Withdraw confirmation when the selection changes. | A checked box represents a reviewed version. An operator can still confirm several unchanged invoices together. |
| D57 | **Proposed.** Use one origin mapping for edited rows and one magnitude parser for printed and typed amounts. | An unreadable price must remain distinct from an absent price. Recheck PDF row exceptions after structural edits. |
| D58 | **Proposed.** Hold both copies for a contradictory headline. Match signed, complete amounts in PDF checks and second-look evidence. | Completion order and arithmetic agreement cannot resolve conflicting source evidence. |
| D59 | **Proposed.** Require source comparison for ready rows and an authorized decision for handwritten changes. Measure active time through booking or documented escalation on comparable batches. | Correct outcomes and exception work determine whether the pilot reduces overtime. |

| # | Mistake | Reproduction and correction |
|---|---|---|
| M76 | An earlier file could outrank a later copy already sending or unanswered. | Delaying the second copy and correcting the first produced two mock records. New tests check one dispatch, restart evidence and a competing reservation after preflight. |
| M77 | List polling adopted a changed version under an existing check mark. | Chrome retained a due date change before opening confirmation. The new test also changes a line, keeps an unchanged selection and verifies the posted date. |
| M78 | Removing a preceding row erased a conversion error. Retyping an ambiguous quantity also bypassed review. | A synthetic zero row exposed a null price accepted by accounting. Tests now require correction, multiplication and the saved payload. |
| M79 | A headline contradiction was treated as an ordinary copy. Charges and credits could match by magnitude. | A one-yen conflict in both orders and an equal-sum sign reversal exposed the gaps. Test signed values, adjacent credit marks and decimal fragments. |
| M80 | The first selection notice also appeared in the detail template, where it had no list state. | The new Chrome test timed out opening a single invoice. Limit the notice to the list and test both confirmation views. |

This work used fixed readings and the unmodified Python mock. No model or reference runs were performed.

## Accounting review follow-up, 2026-12-13

| # | Proposed decision | Reason |
|---|---|---|
| D60 | **Proposed.** Compare all effective line fields, currency, totals, dates and tax groups locally. Include line count in accounting comparisons. | A corrected reissue can preserve the total. Accounting exposes only a summary. |
| D61 | **Proposed.** Keep the visible 式 default for lump sums. Require a reason to confirm or correct a suggested unit when quantity or price is present. | A count or price can depend on the missing unit. Preserve genuine blanks. |
| D62 | **Proposed.** Refresh both sides of a possible match, including former matches after edits. | The reviewer needs the warning before selecting invoices. |
| D63 | **Proposed.** Require review of any contradiction between intake and reported page counts. | Overcounts and impossible image counts cast doubt on the reading too. |
| D64 | **Proposed.** Show accounting IDs and receipt differences together in the existing batch results. | A successful posting needs investigation if the receipt differs. Retrying risks a second posting. |

| # | Mistake | Reproduction and correction |
|---|---|---|
| M81 | Equal amounts masked different lines. | Changed quantity and offset price, then varied individual fields. Compare both drafts, including unresolved values, and check the summary line count. |
| M82 | A missing unit on a priced line passed silently. | Removed the unit on a non-sample line. Tie acceptance to the unchanged saved line and a written reason. |
| M83 | Only the later possible duplicate was held. | Uploaded two different numbers with the same supplier, date and total. Refresh both rows, drain busy peers on failure and keep polling through the refresh. The tax test now checks readiness before adding its matching file. |
| M84 | The check ignored excessive PDF counts and image contradictions. | Reversed two permissive expectations and tested negative, zero and excessive image counts. Compare counts for equality. |
| M85 | The batch showed success alone despite a stored mismatch. | Changed the returned amount by one yen. Show the differences and the ID together and keep the posting final. |
| M86 | A browser test could inspect the previous unsaved form during navigation. | The clean run saw the previous edit on a ready invoice. Wait for the requested document number and the required controls before testing the form. |
