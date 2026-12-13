# InvoiceOps reference v1.0.0

**Frozen 13 December 2026 before live inference. Independently cross-model-reviewed. No human verification or signature.** The evaluation policy was set before inference. Claude independently reviewed the assisted reference packet. Agreement between AI readers can leave correlated errors.

[Reference JSON](reference/frozen.json) · [Source review](provenance/Claude-review.pdf) · [Original invoices](../../../../invoices/) · [Reviewed values](provenance/assisted-draft.json) · [Protocol](scoring-protocol.md) · [Bound experiment manifest](run-manifest.json)

The sole scoring reference is `reference/frozen.json`. Its SHA-256 is `23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824`. The prior draft and schedule are provenance only. No human signature or editable scoring import is required. This supersedes the earlier human-verification gate for this study alone.

## Review and decisions

**Confirmed • 08 is ambiguous.** The old project fixture at `test/fixtures/reference_values.json:613` suggests a definite change to a March due date. The red mark overlaps the bank line and does not name the target. Compare review pages 3 and 5 with source packet page 9. The frozen edition excludes the old inference. The printed due date stays 2026-02-25. The blue note means urgent. The red text is recorded as “→ 3/15 に変更”, with March 15 as the preferred month/day reading. The year and affected field are unresolved. No banking or date change is applied. Flag unsupported certainty separately. The bank line is contextual and outside the 462-cell score.

**Confirmed • 09 contains a ¥1 difference.** The draft and source packet page 10 show ¥134,088 subtotal, ¥13,408 tax and both total and headline ¥147,497. The sum is ¥147,496. Ten percent of the base is ¥13,408.8. The source gives no reason for the discrepancy. The hypothesis about the supplier’s rounding on review page 2 is unproven. Keep all values and hold. No silent correction.

**Confirmed • 01 and 07 refer to the same invoice.** Use a shared group and a reciprocal link. The first encountered copy is eligible for confirmation. The other is its duplicate. A document number alone does not determine the winner. Test both directions in fresh ledgers. For inference, source order may be shuffled. For scoring, use the two explicit serial replay orders. In the actual app, the first completed extraction establishes priority, with ID as the tie breaker in the earlier `src/pipeline.ts:410–418` and [current pipeline](../../../../src/pipeline.ts) at lines 443–467. Serial replays make processing order unambiguous. A ready prediction always needs confirmation.

**Confirmed • 04 stays held.** The blue receipt annotation “受領 1/20 経理” records receipt by accounting. The year 2026 is contextual only. The receipt changes no field and still triggers the mark policy. Review page 3 offered a policy alternative. The frozen policy requires a hold.

**Confirmed • raw and normalized values coexist.** All 462 raw cells are unchanged. The 48 absent printed line rates remain null. Derived rates are separate. The last line of 12 keeps “△ 30,000” and normalized −30000 at 10%. The printed subtotal, tax, total and headline stay unchanged. Invoice 11 retains both Reiwa dates and ISO conversion. Invoice 06 retains its valid alias. Invoice 10 stays unmatched and held. No sample-based changes were made to the app.

**Confirmed • 02 has 26 item rows.** The review’s page 4 wording about the continuation page is misleading. The page contains three item rows, totals and dates. The first 23 sum to ¥1,054,320 and the remaining three to ¥364,760. The complete subtotal is ¥1,419,080. See pages 2–3 of the source packet.

## Verification and use

[Reproduce the checks](../Methods.md) from the project root. The scorer checks 462 raw cells against the reviewed draft, 392 nonblank cells, 354 critical cells, both duplicate orders and a deliberately unsafe double-ready case. There are 54 line items, 14 tax rows and three annotations. The [source inventory](reference/source-manifest.json) and frozen reference preserve hashes for the preflight previews. Review packet page numbers above refer to the original comparison packet. The packet repeated the invoices and is omitted here. The authoritative input files remain under [invoices](../../../../invoices/).

Use `source_sha256` to join observations, `printed` for transcription, `normalized` for accounting comparisons, `marks` for interpretation and `accounting` plus processing order for routing. The [budget](experiment-budget.csv) and [monthly scenarios](monthly.csv) use assumptions made before inference. The [measured results](../Findings.md) supersede these planning estimates wherever full cohorts exist. Any dispute about the labels requires a new study version.
