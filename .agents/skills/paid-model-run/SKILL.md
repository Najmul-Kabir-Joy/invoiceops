---
name: paid-model-run
description: Use for any call to the real model in this repository - `npm run evidence`, an upload to an app with a real key, validating a prompt or schema change, or comparing models. Only with the user's written approval and a call budget. Mandatory.
---

# paid-model-run

Background: `README.md` ("Evidence run"), `tools/evidence-run.ts`, and the entries D9, D40, M35 to
M37 and M57 in `docs/build-record.md`.

1. Confirm the user's written approval and the budget of calls before anything else. No approval:
   stop and ask.
2. Start the app on ports you have checked are free; never touch someone else's 3100 or 8080.
3. Confirm the model the app reports (`/api/status`) before the first upload.
4. Set any model override (`OPENAI_MODEL`) in the process environment only, never in `.env`. Never
   read or print `.env` or the key.
5. No retry loops. Stop on a rejected key, an exhausted quota or an unavailable model, and report.
6. Do not tune the prompt, schema or checks between calls.
7. Count every call against the budget, including second looks.
8. Write outputs to `docs/evidence/` as new files; never overwrite an earlier run. Corrections to an
   old report are dated notes added to it.
9. State the price source and the date you read it; cost is computed from measured tokens.
10. For every derived figure, state exactly where it came from (the JSON field or command).

## Report

Calls used against the budget; the outcome per file; figures with their source; what was not run.
Re-adding the tokens and cost from the stored JSON must reproduce the report.
