# Connections dropdown · 14 December 2026

This presentation update keeps the [December 14 comparison](../2026-12-14/README.md)
at its published versions, `caecf94` and `1f74867`. The model readings, checks, accounting
logic and experimental results are unchanged. The dropdown has separate Chrome tests
in [screens.browser.ts](../../../test/browser/screens.browser.ts) using a test stub.

## Verify this delivery

From the extracted project root with Node.js 22.18+ and Python 3.9+, run

```sh
npm ci
python3 -B docs/evidence/2026-12-14-navbar/regenerate.py
```

Only dependency installation may need network access. The Python step works offline
without Git, a model key or a running app. To save the regenerated tables, append
`--export replay-output` and choose a directory that does not already exist.

The [verifier](regenerate.py) checks the 27 unchanged files against the
[published manifest](../2026-12-14/reproduction/implementation.json) and the three
updated files in `public/` against [their new hashes](screens.sha256). The original
December 14 command checks all 30 files against `1f74867`, so it rejects the new screens
when run directly on this checkout.

In a temporary directory the verifier pairs the unchanged files with the
[three archived screens](1f74867/public/) and checks each file against the original
manifest. It then runs the unchanged December 14 program, which reproduces the study,
both delivery replays and all 612 dashboard rows. Look for “All published and current
tables verified.” The comparison uses recorded responses and makes no registrations.
