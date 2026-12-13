# AGENTS.md

Guidance for any coding agent working on this repository. Read it before changing anything.

## Purpose

InvoiceOps is a local web app that reads Japanese supplier invoices (PDF, JPEG, PNG) with an LLM,
checks them, lets a person review each one beside the original, and registers it in the accounting
system through its API (`accounting_api.py`, a mock supplied by the brief). Keep the boundary: the
model only transcribes what is printed; code converts and checks; a person confirms every
registration. Nothing is corrected automatically.

## Sources of truth, in order

1. `TAKE_HOME.md` (the brief) and the user's instructions in the conversation.
2. `docs/phase-1-scope.md` (the agreed scope; the scope wins over code that disagrees).
3. Decision entries in `docs/build-record.md` (`| D27 |` and so on).
4. The code and its tests.
5. `README.md` and the other docs.

`SUBMISSION.md` is the candidate's own draft, possibly stale: never a source of truth.

## Commands

Needs Node 22.18 or newer (`package.json` engines; tested on 24.13) and Python 3.9 or newer for the
accounting API. Nothing is compiled: Node runs the TypeScript directly with type stripping.

- `npm start`: install dependencies if needed, start the bundled accounting API on 127.0.0.1:8080
  (unless one already answers at `ACCOUNTING_API_URL`), then the app on port 3100. Works without a
  model key; uploads then fail with "model key not configured".
- `npm run reset`: delete the app's data folder (database and stored files). Stop the app first. It
  also clears the day's model-call count.
- `npm test`: unit and end-to-end tests with the test stub; no key needed. Needs `python3`.
- `npm run test:browser`: the screens in headless Chrome (`CHROME_PATH` if it is elsewhere). No
  Chrome: say so in your report; never skip it silently.
- `npm run typecheck`, `npm run lint`, `npm run format:check`: TypeScript, Biome lint, Biome format.
  `npm run format` rewrites files.
- `npm run evidence`: **makes paid model calls.** Only through the `paid-model-run` skill.
- `node --disable-warning=ExperimentalWarning test/support/serve-with-stub.ts`: the screens with
  the stub on port 3200, for clicking through without a key (needs an accounting API).

## Where things are

- `src/`: the app (pipeline, checks, review, registration, store); `src/extraction/`: the model.
- `public/`: the screens; `scripts/`: start, reset, the accounting API wrapper.
- `test/`: tests (stub in `test/support/`); `test/browser/`: Chrome tests.
- `tools/`: the evidence run; `test-inputs/`: invoices unlike the 12 samples.
- `docs/`: build record, security, scope, evidence, architecture.

Every file, the write-path patterns, how to add a check or a route, a test index by domain and
every setting: `docs/architecture.md`.

## Rules that must never break

Each with its reason and where it is enforced or tested.

- **`accounting_api.py` stays byte-identical to the brief.** It is the system under integration.
  Tested: `test/release.test.ts`. Serve it differently instead (`scripts/serve_accounting_api.py`).
- **No sample file name, invoice number, supplier name or registration number in running code**
  (`src/`, `public/`, `scripts/`, `tools/`). The app must work on invoices it has never seen.
  Tested: `test/release.test.ts`.
- **The model only transcribes; code converts and checks.** Rules in code can be read and tested.
  Prompt: `src/extraction/prompt.ts`; conversion: `src/normalise.ts`.
- **Amounts are never corrected automatically.** A changed amount could hide a real error. Checks
  hold, a person decides (`src/checks.ts`); the second look never picks the reading that makes the
  sums work (`src/readings.ts`, `test/qa-fixes.test.ts`).
- **Handwriting, marks added to a PDF, unclear fields and text addressed to an AI always go to a
  person**, cleared only with a written reason. Marks are detected in `src/pdf.ts`; the holds are
  in `src/checks.ts`. Tests: `test/pdf-marks.test.ts`, `test/prompt-injection.test.ts`.
- **A reviewer's supplier choice must be backed by the printed registration number, or failing
  that the printed name or a listed alias.** `SUPPLIER_CHOICE_CONTRADICTED` in `src/checks.ts`;
  `test/leadqa-fixes.test.ts`.
- **Registration only after a person confirms, re-checked on the saved version just before
  sending.** Confirmation: `public/app.js`; re-check: `src/registration.ts`; tests:
  `test/registration.test.ts`, `test/browser/screens.browser.ts`.
- **"registered" and "registration unknown" are final; nothing is resent after a timeout.**
  `FINAL_STATUSES` guard in `src/db.ts`; `test/review-findings.test.ts`, `test/registration.test.ts`.
- **A successful registration and the document's status are written in one transaction.**
  `Store.completeRegistration` in `src/db.ts`; `test/crash-recovery.test.ts`.
- **The request guards apply to every route:** Host allow-list, same-origin Origin, the
  `X-InvoiceOps-Request` header on state-changing requests, JSON as `application/json`.
  `checkRequest` runs before routing in `src/app.ts`; `test/security.test.ts`.
- **Everything shown on the screens is escaped** with `esc()` in `public/app.js`; no inline scripts,
  styles or native dialogs. Tested: `test/prompt-injection.test.ts`, `test/security.test.ts`.
- **No secret is ever printed, logged or stored.** Provider errors become fixed sentences
  (`src/extraction/openai.ts`); `src/redact.ts` removes key-like text. Tested:
  `test/security.test.ts`; the release test only scans delivered files for keys.

## Standing rules

- No commits, pushes, merges or deploys unless the user asks.
- Never read, print, copy, log or edit `.env` or the model key. The public demo key
  `demo-key-1234` from `TAKE_HOME.md` §4 may be used for accounting API calls only.
- Paid model calls only with the user's explicit approval and a stated budget of calls.
- A change to `src/extraction/prompt.ts` or `src/extraction/schema.ts` needs the user's approval
  and a paid validation budget: it changes what the model does.
- Tests use the stub (`test/support/stub-extractor.ts`), never the real model. Stub results are not
  model results; never present them as such.
- Protected: `TAKE_HOME.md`, `invoices/`, `accounting_api.py`, `SUBMISSION.md`, `.env`,
  `test/fixtures/reference_values.json`, `docs/phase-1-scope.md` (the user's copy), and the
  existing reports in `docs/evidence/` (add dated corrections only, never rewrite). Never edit local
  agent settings folders such as .claude (not part of the repository).
- Do not tune fixtures, reference values or checks to the 12 samples; a rule change needs a test
  input unlike them (`test-inputs/`).
- A new or upgraded runtime dependency (any version change under `dependencies` in `package.json`)
  or a native module needs the user's approval first, then a decision entry.
  Runtime dependencies today: `openai` and `pdfjs-dist`.
- TypeScript is limited to erasable syntax (no enums, namespaces or parameter properties), because
  Node's type stripping runs it; `tsconfig.json` sets `erasableSyntaxOnly`.
- Ports 3100 and 8080 may be in use by someone else: tests use free ports; never start, stop or
  reset an app you did not start. Stop your own processes by PID or port, not by name pattern.
- Check library and API behaviour against the types in `node_modules` or the official docs, not
  memory.

## Work by size

- **Trivial** (docs, comments, typos): `npm run lint`, `npm run format:check`, `npm test`.
- **Standard** (any behaviour change): a test per change, all five checks, the `verify-change` skill.
- **Safety-critical** (checks, conversion (`src/normalise.ts`, `src/convert.ts`), supplier,
  duplicates, readings, review, registration, `src/db.ts`, the guards in `src/app.ts`, the prompt
  or schema): the `safety-rule-change` skill first.

## Skills: read the SKILL.md before you start the work that triggers it

| Trigger | Skill | Mandatory |
|---|---|---|
| Before reporting any standard or safety-critical change done | `.agents/skills/verify-change/SKILL.md` | yes |
| Any model call: evidence run, upload with a real key, prompt check | `.agents/skills/paid-model-run/SKILL.md` | yes |
| Planning or editing a safety-critical path (see "Work by size") | `.agents/skills/safety-rule-change/SKILL.md` | yes |
| A task whose output is a findings report: review, audit, QA, sign-off | `.agents/skills/independent-review/SKILL.md` | for those tasks |
| Running a command or a one-off check, with no code change | no skill; the standing rules still apply | no |

Codex and Cursor discover `.agents/skills/` themselves; Claude Code does not, so read the file.

## Definition of done

- Tests for each behaviour change; for a safety change, shown to fail without it.
- All five checks pass in the worktree and in a clean copy (`verify-change`).
- `test/samples.test.ts` still passes: the 12 samples end 7 ready, 1 duplicate, 4 held.
- README, `docs/security.md` and `docs/architecture.md` updated where behaviour changed.
- A decision is drafted in `docs/build-record.md` as "proposed" (the user decides); a mistake is
  recorded with how it was caught. Routine changes need no entry.
- The report says what was verified, what was not, stub or live, model calls used, and any
  existing assertion changed and why.

## Never

- Commit, push, merge, deploy, or install CI, hooks or agent settings.
- Read or print `.env` or a model key; make an unapproved model call; retry a failed model call in
  a loop.
- Edit a protected file, or rewrite an existing evidence report or decision entry.
- Change an existing test's assertion without saying so and why.
- Add a route outside `route()`, a status write around the guard, or a native dialog.

## Pointers

- `README.md`: start, configuration, what is checked, limits, "Not production-ready yet".
- `docs/architecture.md`: files, patterns, test index, settings.
- `docs/security.md`: threats, prompt injection, security tests, residual risks.
- `docs/build-record.md`: every decision and mistake (index at the top).
