# gpt-6-luna and gpt-6.2-sol on the 12 samples

**Correction (2026-12-13).** The "hand-read" reference values used below
(`test/fixtures/reference_values.json`), and the judgements of what each handwritten note means,
were made by AI agents and not checked by a person. Agreement with them shows that two AI readings
agree, not that a reading is correct.

**Corrected 2026-12-12 (lead review L6).** The first version of this table gave "470 of 472" and
"472 of 472" fields matching. The evidence script then counted the number of handwriting notes as
one field per invoice without comparing their text, so gpt-6.2-sol's "472 of 472" hid its misreading
of 08's red note. The counts below were recounted with no new model calls: printed fields and
handwriting separately, and the meaning judged by hand. They were **not** recomputed from a stored
reading, as this note first said (corrected 2026-12-12, principal review M2): the runs' JSON keeps
no first reading or handwriting entries. Printed fields come from the JSON's stored field
comparison, without its "handwriting notes" count; handwriting from the model's transcriptions
quoted in each invoice's HANDWRITING hold message (the `reason` text in the JSON and the reports).
`tools/evidence-legacy-recount.ts` reproduces the counts; later runs store the whole first reading.

One evidence run per model on 2026-12-11, each started from empty app data and an empty accounting
API, with the same prompt, schema, `reasoning.effort: medium`, `detail: "high"` and checks. Ready
invoices were registered by the evidence script (`--register`); no hold was resolved by hand.
Costs are computed from the tokens the API reported and the listed Standard prices, not billed
amounts. Sources: `evidence-run-2026-12-11T08-27-47-129Z.md` (luna) and
`evidence-run-2026-12-11T08-40-06-791Z.md` (sol).

| | gpt-6-luna | gpt-6.2-sol |
|---|---|---|
| Outcomes against scope section 4 (7 ready, 07 duplicate, 04 and 08 held for handwriting, 09 held for the total, 10 held for the supplier) | All 12 as expected; 7 registered (ACC-0001 to ACC-0007) | 10 of 12 as expected. 01 and 02 held for an unclear field (the model wrote that no page image was provided, so it could not check for handwriting); 5 registered (03, 05, 06, 11, 12). 07 still a duplicate of 01. |
| Printed fields of the first reading matching the reference | 459 of 460 | 460 of 460 |
| Handwriting notes transcribed (text compared after unifying width and removing spaces) | 1 of 3 (04's stamp; 08: 至急 missed, the red note read as 「5 に変更」) | 2 of 3 (04's stamp and 08's 至急; the red note read as 「→ 3715 に変更」) |
| Handwriting meaning read wrong | 08: the red due-date change (→ 3/15) taken as a bank-account change | 08: the same, taken as "change the bank account number to 3715" |
| Misses (reference / model) | Printed: 09 registration number T4040004000404 / T40400400400404. Handwriting: 08's 至急 missed; 08's red 「→ 3/15 に変更」 / 「5 に変更」, meaning "bank account number ends in 5" | Printed: none. Handwriting: 08's red 「→ 3/15 に変更」 / 「→ 3715 に変更」, meaning "change the bank account number to 3715" |
| How each miss was caught | 08: held because any handwriting holds; the wrong meaning is caught only by the person reading the document. 09: the model's own unclear flag, the "T + 13 digits" check, and the second look, which read the correct number (two readings differ: held) | 08: held for handwriting and for an unclear field (the model marked the red note unclear); the wrong meaning again only by the person |
| Second looks | 1 (09; changed the registration number to the correct value) | 1 (09; read the same values) |
| Processing time per invoice (measured) | 3.0 to 15.2 s, mean 6.6 s | 4.4 to 15.6 s, mean 7.7 s |
| Tokens, 12 invoices (measured) | 43,968 in, 10,177 out | 45,385 in, 5,734 out |
| Price used (per million tokens, Standard) | $0.1 in, $0.5 out | $2 in, $10 out |
| Computed cost per invoice | about $0.0008 | about $0.0123 |
| Computed cost at 1,000 invoices a month (estimate from the mean) | about $0.79 | about $12.34 |
| Outside-layout invoice (`test-inputs/outside-layout-01.png`) | every field correct; ready | every field correct; ready |

**Did gpt-6.2-sol read what gpt-6-luna got wrong?** On 09, yes: it read the registration number
correctly. On 08, partly: it found both handwritten notes, including 至急, but transcribed the red
one as "→ 3715 に変更" and took it as a bank-account change, not the due-date change to 3/15. Both
models were held there by the handwriting rule.

**Observed on both models, cause not verified.** For the text PDFs 01 to 03 the input tokens
(1,806 to 3,117) are close to a text-only request, while a one-page image used about 3,900 and the
scan-only PDF about 3,800 per call. This suggests the API passed these text PDFs to the model as
text without page images, which is also what gpt-6.2-sol said for 01 and 02. If so, handwriting on
a text PDF would not be seen by the model. Not changed in this run.

What this shows and does not show: it is one run per model on 12 samples, with the same prompt
and settings, so it shows how each model behaved once on these files, not their accuracy in
general. gpt-6.2-sol read one more printed field and one more handwriting note correctly but held two correct invoices that gpt-6-luna let
through, cost about 15 times as much per invoice and was slightly slower. Neither model read the
meaning of 08's red note correctly, so in both cases the person reviewing the original is what
stops a wrong due date. A second run of gpt-6-luna for the demo screenshots gave the same outcomes
with different small misreads (see `docs/demo/README.md`), so single-run differences between the
models should not be over-read.
