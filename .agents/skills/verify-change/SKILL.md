---
name: verify-change
description: Use before reporting any standard or safety-critical change in this repository as done. Proves it on a clean copy of what would be delivered and produces the required report. Mandatory.
---

# verify-change

Rules and commands are in `AGENTS.md`; this is the procedure.

1. Run the five checks in your worktree: `npm test`, `npm run test:browser`, `npm run typecheck`,
   `npm run lint`, `npm run format:check`. No Chrome: report the browser tests as not run.
2. For a safety change, show that each new test fails with the change reverted (in a scratch copy
   or by restoring the line afterwards), and do the same for any existing defence the change
   touches. A test that passes without the defence proves nothing.
3. Clean copy (the delivery): export `git ls-files -co --exclude-standard`, leaving out `.env`,
   `data/` and any listed file that no longer exists, into a new folder under `/tmp`. Match `.env`
   exactly (a pattern like `^.env` also drops `.env.example`). Run `npm ci` and the five checks there,
   then delete the folder.
4. Confirm `test/samples.test.ts` passed: the 12 samples still end 7 ready, 1 duplicate, 4 held.
5. Search the docs for statements the change touches: `README.md`, `docs/security.md`,
   `docs/architecture.md`, and any test count you quote.
6. Stop every process you started, by PID or port.

## Report

- **Changed:** files, with a line each.
- **Verified:** each command and its result, worktree and clean copy.
- **Not verified:** what and why (for example, not run live, no Chrome, not on Windows).
- **Stub or live:** stub results are not model results.
- **Model calls used:** normally 0.
- **Assertions changed:** each existing assertion you changed, and why the old one was wrong.

Every result you claim has a command that produced it. Never write "should pass".
