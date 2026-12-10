# InvoiceOps: Two-Phase Product Plan

**Prepared for:** Md. Najmul Kabir  
**Date:** 2026-12-09 (Asia/Dhaka)  
**Status:** Proposed product scope for implementation planning  
**Working product name:** InvoiceOps  
**Source:** The supplied `TAKE_HOME.md`, embedded accounting API, and 12 sample invoices. See [Sources](#sources).

This plan replaces the earlier broad feature list as the proposed release boundary. Phase 1 is a complete submission with evidence of working behavior. Phase 2 improves an already usable product. The priorities follow customer value and evaluation relevance; the assignment's development time budget is not used to define this split.

This is a plan, not a report of completed implementation. Expected invoice outcomes, quality gates, and future metrics below must be verified during development. A strong submission can demonstrate suitability for the role; a hiring outcome cannot be guaranteed.

## 1. Product decision

### Customer outcome

Accounting staff can add a batch of Japanese invoices, receive verified drafts, resolve specific issues with the original document visible, and register eligible invoices in their existing accounting system. Every file receives an understandable outcome.

### Phase 1 promise

**Add invoices, understand what needs attention, and register verified records with a clear history of what happened.**

### Product boundary

- One company, one local evaluation workspace, and one active reviewer are the Phase 1 operating assumptions.
- Intake, extraction, normalization, checks, and bounded reinspection run automatically.
- Registration requires an explicit human action, individually or for selected eligible invoices. This action sends the data without requiring manual entry into the accounting system.
- A reviewer can correct any unregistered field, defer an unresolved invoice, attach an explanation, and rerun checks.
- Verification findings explain what to do next. Missing supplier records, unresolved monetary inconsistencies, and duplicate conflicts cannot be waived simply by clicking an approval button.
- The original documents and initial extraction remain available after corrections.
- The existing accounting API remains unchanged.
- Basic visual polish, accessibility, clear errors, durable local records, and submission evidence belong in Phase 1.
- Unattended posting, granular automation policies, advanced integrations, and wider team operations belong in Phase 2.

## 2. What the employer explicitly requires

The following traceability table distinguishes assignment requirements from features selected for this product. References point to sections in the supplied brief. [S1]

| ID | Source requirement | Phase 1 evidence |
|---|---|---|
| R01 | Read invoices into structured data, section 5 | Live extraction of the supplied text PDFs, JPGs, image-only PDF, and all pages of the multipage invoice. |
| R02 | At least one explainable verification check, section 5 | Deterministic schema, identity, date, arithmetic, tax, and duplicate checks, with documented limits. |
| R03 | Register invoices through the accounting API, section 5 | Real successful POST responses and accounting references for eligible invoices. |
| R04 | One documented command to start the solution, section 5 | A command that starts the application, its worker, and the supplied mock after documented prerequisites/configuration. |
| R05 | Match printed suppliers to the partner master, section 3 | Matching using registration numbers, canonical names, and supplied aliases; ambiguous results require review. |
| R06 | Preserve the supplied API's behavior, sections 3 and 8 | Original mock source retained; no edits to partner master, validation, tax, duplicate behavior, or endpoint behavior to make samples pass. |
| R07 | Provide model access and explain the choice, section 6 | Documented provider/model configuration, own credentials or local model setup, and a justified model choice. |
| R08 | Supply source code, section 7 | Reproducible repository or ZIP without secrets. |
| R09 | Complete the prescribed submission document, section 7 | `SUBMISSION.md` with unchanged `##` headings, actual metadata, assumptions, design, AI verification, and per-invoice outcomes. |
| R10 | Show the application running, section 7 | Screenshots or a video no longer than three minutes, using actual execution evidence. |
| R11 | Explain automation boundaries and operational risks, section 2 and template | Human-confirmed posting policy, exception behavior, retained evidence, limitations, and cost/latency analysis. |
| R12 | Record client questions as assumptions with reasons, section 1 and template | A question/assumption/rationale table; unresolved client decisions are not silently treated as facts. |

The review interface and uncertainty handling are optional differentiators in section 5. This plan deliberately includes them in Phase 1. Cost analysis is also described as optional there, but the required submission template explicitly asks for it; Phase 1 includes the analysis without building an analytics platform.

## 3. Phase 1: Submission MVP

### F01. Batch intake and a single invoice workspace

**User need:** Add the supplied invoices without entering data manually or managing several screens.

**Included:**

- Single and multiple uploads of PDF and JPG/JPEG files; all formats in the supplied dataset are covered.
- Original document storage, file fingerprint, page count where available, and upload/processing timestamps.
- Per-file progress and failure isolation. One unreadable document must not stop other documents.
- A compact batch summary: total, processing, ready, needs attention, registered, duplicates.
- An invoice list with supplier, invoice number, total, current status, and a short reason.
- Basic search and status filtering.
- Selecting a row opens the review workbench; original files remain downloadable.

**Acceptance:** All 12 supplied files have a recorded outcome. A deliberate unsupported/corrupt test file produces an actionable error without interrupting valid files. Re-uploading an exact file links to its existing processing history or flags the duplicate without producing another registration.

**Phase 2 additions:** Email/folder connectors, camera intake, wider input-format coverage, saved views, larger-batch management, advanced filters, and scheduled processing.

### F02. Japanese invoice extraction and normalization

**User need:** Obtain a useful draft regardless of supplier layout or whether the document contains selectable text.

**Included:**

- Text-PDF reading and page rendering for image-only or visually ambiguous material.
- Multimodal extraction from scans, including all pages of the multipage sample.
- Invoice identity, supplier name and registration number, dates, currency, lines, tax classifications, subtotal, tax, and total.
- Separate recording of handwritten annotations and their apparent meaning.
- Normalization into API-compatible integers, dates, and tax codes while preserving source values.
- Legitimate blank quantity/unit-price fields retained as null.
- Discounts represented with the correct sign.
- Original extraction retained separately from later edits and the final submitted payload.

**Acceptance:** No filename-specific extraction rules or hard-coded sample outputs. Japanese era dates, negative discounts, and missing optional fields are handled. Invoice 02 includes both pages and all 26 lines. Uncertain critical fields are flagged instead of invented.

**Phase 2 additions:** Multiple extraction providers, automatic OCR/model fallback, supplier-specific extraction improvements, broader documents, and measured optimization for large batches.

### F03. Deterministic verification

**User need:** Know why the draft is eligible for registration or what must be resolved.

**Included deterministic checks and supporting review findings:**

1. Mandatory fields, correct types, supported currency, and at least one complete line.
2. Real dates in the required format and due date not earlier than issue date.
3. Supplier identity supported by the master and the document.
4. Quantity multiplied by unit price compared with the printed/extracted line amount when both values exist; any difference is explained rather than silently corrected.
5. Sum of line amounts compared with the printed/extracted subtotal.
6. Tax grouped by tax code, calculated on each group subtotal, rounded down, and compared with the source tax.
7. Subtotal plus tax compared with the source total.
8. Deterministic page-count/completeness checks where possible, supplemented by extraction/review findings about potentially missing lines, critical-field ambiguity, and conflicts between printed and handwritten evidence. These concerns are not all deterministically detectable.
9. Duplicate and conflict checks before a registration attempt.

**Acceptance:** Each finding has a code for engineering use and a clear human explanation. The API's acceptance is not treated as proof of faithful extraction. A model confidence percentage alone never makes an invoice eligible. Monetary discrepancies remain visible; recomputed values are shown alongside source values.

**Phase 2 additions:** Configurable business policies, purchase-order checks, additional anomaly detection, and calibrated uncertainty measures backed by a larger labeled dataset.

### F04. Supplier and duplicate resolution

**User need:** Avoid registering an invoice against the wrong supplier or registering the same business invoice twice.

**Included:**

- Fetch the supplier master and supported tax codes from the accounting API.
- Use registration numbers, exact canonical names, and master aliases as identity evidence.
- Surface conflicting identity evidence even when one identifier matches.
- Allow a reviewer to select a valid supplier when the extraction/match was wrong, with the correction retained.
- Mark an absent supplier as blocked with an explanation; the mock provides no supplier-creation endpoint.
- Check exact-file fingerprints and the API business key of partner code plus invoice number.
- Distinguish a repeated copy from materially conflicting documents using the same business key.
- Retain all submitted documents even when they map to the same underlying business invoice.

**Acceptance:** Samples 01 and 07 cannot produce two registrations through this application. The outcome is independent of which copy is processed first. Invoice 10 cannot pass by inventing a partner or choosing an unrelated master entry. A conflicting duplicate remains visible for review.

**Phase 2 additions:** Fuzzy duplicate suggestions, dedicated comparison views, reviewed alias maintenance, and integration with a real upstream supplier-onboarding process.

### F05. Review workbench with source evidence

**User need:** Resolve the smallest possible set of issues without retyping an entire invoice.

**Included:**

- Original document on one side; editable invoice details, lines, checks, and actions on the other.
- Page navigation and ordinary zoom; long line-item tables remain usable.
- Page references and source snippets when supported by extraction. References must point to existing pages. No invented bounding boxes or highlights.
- Plain-language issue cards next to relevant fields, including source versus calculated amounts.
- Editing any unregistered field, adding/removing incorrectly extracted lines, supplier selection, saving a draft, and deferring unresolved work.
- `Save and recheck`, `Register invoice`, and `Register selected ready invoices` actions.
- Automatic invalidation of stale validation/approval after edits; register only the current validated version.
- A small history panel with extraction, corrections, checks, and accounting outcome.

**Acceptance:** A corrected field is retained and revalidated. A hard unresolved finding keeps registration unavailable and explains why. A source-document discrepancy cannot be hidden by a one-click 'fix total' action. An authorized correction must have a recorded basis; for the supplied inconsistent invoice, holding it pending clarification is an acceptable outcome.

**Phase 2 additions:** Verified bounding-box highlights, keyboard-first review, richer document comparison, bulk corrections, translated explanation text, and full interface localization.

### F06. Bounded AI reinspection

**User need:** Let the system investigate a potentially misread value before sending repetitive work to a person.

**Included:**

- After an extraction concern, the workflow may re-examine the relevant page or field with the source document available.
- Default logical budget: one initial extraction and at most one targeted reinspection per processing run. Transport retries have a separate explicit small cap and are logged; they do not create an unbounded workflow.
- The reinspection instruction asks what the document says, not what number would satisfy the accounting calculation.
- Preserve the initial result, revised result, reason for reinspection, and validation before/after.
- Revalidate proposed changes deterministically. Escalate unresolved conflicts.
- Registration remains controlled by the application and a human action; the model has no direct accounting write capability.

**Acceptance:** A reproducible controlled extraction-fault fixture shows the bounded recovery path or escalation, clearly labeled as a test. Live results are reported separately. No invented AI error is claimed as an observed model failure. Reinspection cannot resolve an absent master supplier or a genuine source arithmetic error by fabricating values.

**Phase 2 additions:** Multiple recovery strategies, alternative model/OCR routing, supplier-specific assistance, and evidence-based optimization of recovery cost.

### F07. Reliable registration with human confirmation

**User need:** Send verified information into the existing system and know whether it was accepted.

**Included:**

- Individual registration and selected-ready batch registration, each explicitly confirmed by the reviewer.
- Fresh validation, revision checking, supplier/master checks, and duplicate checks immediately before writing.
- A durable attempt record before POST, containing the exact approved payload and invoice revision.
- Serialized outbound registration in the single-worker MVP; local prevention of simultaneous submissions for the same business key.
- Successful records display the real accounting ID and response.
- Actionable handling of authentication, schema, supplier, tax, date, amount, and duplicate responses.
- A failed invoice does not erase or conceal successful records in the batch.
- A timed-out or interrupted POST is marked `Registration unconfirmed`; compare the saved attempted business key and all available summary fields against accounting records before considering another attempt. Record a matching read-back as summary-level confirmation, not proof of the full line payload. A key-only match, conflicting summary, or insufficient evidence stays unresolved.
- If the response cannot be reconciled safely, preserve the uncertain state for human investigation. Do not automatically retry an ambiguous write.

**Acceptance:** A repeated click or app-managed retry does not produce a second record for the same invoice in tested scenarios. An ambiguous POST is never mislabeled as definitely failed. Read-back comparisons acknowledge that the API stores only summary fields and a line count. No claim of globally guaranteed exactly-once delivery is made: the mock has no transactional idempotency contract and external writers are outside this app's control.

**Phase 2 additions:** Opt-in unattended registration, supplier/value-based approval policies, wider connector capabilities, more advanced reconciliation, and multi-worker coordination against a suitable accounting backend.

### F08. Durable local records and a practical interface

**User need:** Resume work without losing a document or forgetting a decision.

**Included:**

- Local durable storage of files, current invoice revision, extraction runs, checks, review changes, and registration attempts.
- Resume or explicitly recover interrupted processing; reconcile in-flight registration before another write.
- Clear distinction between processing failure, review need, supplier block, duplicate, and uncertain registration.
- Basic accessible controls: labels, keyboard focus, readable contrast, clear loading/empty/error states, and statuses understandable without color alone.
- A light desktop-first interface with correct Japanese rendering and JPY formatting.
- Japanese source text preserved; reviewer-facing explanations can be English for the hiring demo, with locale-ready strings. Full localization is deferred.
- Credentials kept server-side and out of source control; uploaded content treated as data and rendered safely.
- Document/type/size limits are documented and cover the supplied set.

**Acceptance:** Refreshing or restarting the application preserves source files and saved review work. The README explicitly explains that restarting the separate mock clears its accounting records. A suspected mock reset does not trigger automatic replay of previously posted invoices. Deployment is local evaluation, not a claim of internet-facing or multi-user readiness.

**Phase 2 additions:** Full Japanese/English interface localization, persistent production services, authentication and permissions, assignment/approval roles, backup/retention workflows, deployment monitoring, and richer visual refinement.

### F09. Evaluation and evidence

**User need:** Understand what worked, what failed, and why the results deserve trust.

**Included:**

- A manually reviewed reference for the supplied invoices, with ambiguous fields explicitly marked.
- Compare actual extraction against that reference, not against the application's own output.
- A per-file outcome report: extracted data, checks, review/hold reason, posted/not-posted status, and actual accounting reference where present.
- Actual run measurements for latency and model usage when available.
- Cost estimates using disclosed model/pricing assumptions; per-invoice averages use the real sample mix and include any reinspections.
- Monthly projection at 1,000 invoices with assumptions about pages, retries, review labor, and infrastructure. Measured and estimated quantities remain distinct.
- Meaningful failure tests: repeated document, duplicate business key, conflicting duplicate, wrong totals, absent supplier, malformed model response, dropped accounting response, and persisted state after app restart.

**Acceptance:** Report real sample results without claiming statistical generalization from 12 invoices. No fabricated accuracy, automation rate, time savings, model failures, or token costs. All runtime logic uses document contents and API data, not expected filename outcomes. Evaluation fixtures are isolated from the live extraction path.

**Phase 2 additions:** A larger labeled dataset, unseen-layout evaluation, calibrated automatic-posting thresholds, regression dashboards, load testing, and measured reviewer-effort studies.

### F10. Submission package

**Included in the Phase 1 release:**

1. Source repository or ZIP, with clear configuration examples and no secrets.
2. README documenting prerequisites, one startup command, model access, demo steps, reset behavior, and known limits.
3. The completed required `SUBMISSION.md`, preserving its exact headings and reporting actual work and outcomes truthfully.
4. Evaluation summary and sample outcome matrix, with measured values and estimates labeled.
5. Screenshots or a video at most three minutes long showing actual product behavior.
6. A concise architecture diagram and explanation of AI responsibilities, deterministic checks, and human decisions.

**Acceptance:** A clean-checkout run works with the documented prerequisites and model credential. The demo shows actual API registration as well as meaningful held/duplicate outcomes. A cached replay, edited wait, controlled test fixture, or simulated failure is labeled when used. Submission evidence is complete before Phase 2 begins.

## 4. Primary user journeys and visible states

### Journey A: Routine invoice

Add file -> extraction and checks -> ready -> human confirms registration -> accounting ID and processing history are shown.

### Journey B: Ambiguous extraction

Add file -> checks identify ambiguity -> bounded reinspection if useful -> review source and proposed fields -> save a justified correction -> recheck -> register if eligible, or defer.

### Journey C: Duplicate or incompatible document

Add file -> identify duplicate/conflict, monetary discrepancy, or missing supplier -> preserve evidence -> show the reason and appropriate next step -> no accounting write until the issue is legitimately resolved.

### Journey D: Interrupted registration

Reviewer confirms -> attempt recorded -> response is lost -> mark unconfirmed -> reconcile against available accounting summaries -> show confirmed outcome only if supported, otherwise retain for investigation.

| Visible state | Meaning | Main action |
|---|---|---|
| Processing | Extraction or checks are running. | View progress. |
| Ready | Current data has passed the selected checks and awaits registration confirmation. | Register or inspect. |
| Needs attention | A field, source discrepancy, or policy question needs a person. | Review, correct with basis, recheck, or defer. |
| Supplier unavailable | Identity is not supported by the accounting master. | Inspect evidence; seek upstream resolution. |
| Duplicate | Existing source/business invoice found. | Inspect related record. |
| Duplicate conflict | Same key with materially different information. | Compare and resolve; registration blocked. |
| Registering | A confirmed write is in progress. | Wait; prevent repeated submission. |
| Registration unconfirmed | The application cannot yet establish whether a write succeeded. | Reconcile/investigate. |
| Registered | Successful accounting response or supported reconciliation is recorded. | View accounting reference and history. |
| Processing failed | Extraction/preparation failed with a definite error. | View reason, retry bounded processing, or defer. |

Internally, keep processing state, validation findings, review decisions, and accounting state distinct. A UI badge is a presentation of those facts, not the entire data model.

## 5. Architecture boundary

Use one TypeScript application with a backend-controlled processing worker, a durable local database, and local document storage. A small SQLite-backed evaluation deployment is sufficient for the proposed single-worker, single-reviewer boundary. The supplied Python accounting mock runs as a separate unchanged process. Choose the extraction model after an observed sample evaluation; do not lock the plan to an unverified model capability or price.

The logical components are intake, document preparation, extraction, normalization/validation, matching/duplicates, bounded reinspection, review, registration, and evidence logging. These can be modules in one codebase. They do not require separate microservices, separate autonomous agents, or an external queue service.

At minimum preserve:

- Documents and upload associations, including duplicate copies.
- Current and historical invoice revisions with line data.
- Extraction/reinspection attempts and source references.
- Validation findings and reviewer actions.
- Durable jobs and accounting submission attempts.

Prevent duplicate submissions at the registration-attempt/business-identity boundary. Do not impose a uniqueness rule on raw uploaded documents that would discard conflicting source evidence.

The accounting API requires integer JPY values, real ISO dates, a listed partner, supported per-line tax codes, nonempty descriptions/units, at least one line, and matching totals. Its tax rule groups amounts by tax code and rounds each group's tax down. It does not check quantity multiplied by unit price or compare the payload to the source document. It does not provide supplier creation, invoice updates, single-invoice deletion, payments, or a complete line-item read-back. These limits must remain visible in both design and claims. [S1]

## 6. Sample acceptance matrix

These are expected outcomes under the proposed policy, based on visual inspection of the supplied files. They are not measured application results. A bad extraction can require review even for a nominally routine sample. Either member of a duplicate pair may be the canonical registered copy depending on processing order. [S2]

| File | Observed scenario | Required behavior to demonstrate |
|---|---|---|
| invoice_01.pdf | Routine invoice; printed total JPY 334,400 | Extract all three lines, including the lump-sum charge; allow registration after validation and confirmation. |
| invoice_02.pdf | Two pages, 26 lines | Preserve all lines and one invoice identity across both pages. |
| invoice_03.pdf | Mixed 8% and 10% rates | Preserve line tax classifications and reconcile grouped tax. |
| invoice_04.jpg | Receipt annotation | Keep receipt annotation distinct from issue/due dates; review if its meaning is uncertain. |
| invoice_05.jpg | Blank optional quantity/unit price on lump sums | Preserve null values; avoid fabricated quantities/prices. |
| invoice_06.jpg | Supplier alias | Resolve the listed alias with consistent master identity evidence. |
| invoice_07.jpg | Same business invoice as 01 | Register the business invoice at most once through this app; retain both files. |
| invoice_08.jpg | Apparent handwritten date amendment | Show printed and handwritten evidence; require a human decision. Do not assume the annotation is authoritative. |
| invoice_09.pdf | Image-only PDF; printed total differs by JPY 1 | Show source subtotal 134,088 plus tax 13,408 equals 147,496, while printed total is 147,497; hold pending justified resolution. |
| invoice_10.jpg | Supplier absent from master | Hold; do not select an unrelated supplier or edit the supplied mock master. |
| invoice_11.jpg | Japanese era dates | Normalize with traceable source values and valid API dates. |
| invoice_12.jpg | Triangle-marked discount | Preserve the negative 30,000 adjustment and reconcile subtotal, tax, and total. |

Under correct extraction and the conservative policy, eight documents are potentially eligible, one is a duplicate, and three need attention before any justified exception resolution. This is an expected distribution, not an automatic-posting target or a measured success rate.

Reference-data correction: the Markdown API request example totals JPY 184,800. The actual first sample totals JPY 334,400 and has an additional line. The API example must not become sample ground truth. [S1][S2]

## 7. Phase 1 release gates

Phase 1 is ready to submit when the following evidence exists:

- [ ] Every assignment requirement R01-R12 is accounted for.
- [ ] All 12 inputs have an actual recorded outcome; incomplete processing is not hidden.
- [ ] Eligible records have been compared with the reviewed reference, and discrepancies are reported.
- [ ] The multipage, mixed-tax, alias, era-date, null-field, and discount cases are exercised.
- [ ] Duplicate copies and repeated registration attempts do not create extra app-managed registrations in tests.
- [ ] Handwritten changes, source amount discrepancies, and absent suppliers receive explicit review/hold outcomes.
- [ ] User edits invalidate stale checks; the submitted payload is exactly the validated, confirmed revision.
- [ ] A deliberate processing failure does not stop the remaining batch.
- [ ] A lost registration response produces reconciliation or an explicit unconfirmed state, not a blind POST retry.
- [ ] App restart preserves documents, review work, and attempt history; mock reset behavior is documented.
- [ ] The local startup path works from a clean checkout with declared prerequisites.
- [ ] Screens are readable, keyboard focus is usable, and error messages explain a next step.
- [ ] Model, latency, usage/cost assumptions, observed failures, and limitations are documented honestly.
- [ ] README, required submission document, source, and real demonstration evidence are complete.

Zero duplicate or incorrect registrations in the controlled sample evaluation is a release expectation, not a guarantee about all future documents or external writers. A failed safety case is a defect to fix, not a Phase 2 feature.

## 8. Phase 2: Additional capability and refinement

Phase 2 begins after the submission release is usable and evidenced. Prioritize observed friction before adding new surface area.

| Priority | Work | Reason to add it | Entry condition |
|---|---|---|---|
| 2.1 | Verified field-region highlighting, better page/line navigation, keyboard shortcuts, duplicate comparison | Reduces actual review effort. | Review sessions identify navigation or evidence-finding friction. |
| 2.2 | Refined typography, spacing, responsive behavior, richer empty states, full Japanese/English localization | Improves everyday usability and presentation. | Core flows and statuses are stable. |
| 2.3 | Opt-in unattended posting and trusted-supplier/value-based approval policies | Removes confirmation steps for a proven routine subset. | Larger evaluations and clear business approval policies support the automation boundary. |
| 2.4 | Bulk editing, saved filters, exports, assignment, comments, and approval roles | Supports a real accounting team's workload. | Roles and collaboration needs are known. |
| 2.5 | Alternative OCR/model fallback and supplier-specific improvements | Reduces repeated extraction/review failures. | Failure data identifies a measurable benefit. |
| 2.6 | Operational dashboards, trends, measured time savings, cost monitoring | Helps manage larger workloads. | Enough real usage exists for meaningful comparisons. |
| 2.7 | Email/Drive/folder intake, schedules, and reminders | Removes manual file collection. | Core ingestion and duplicate behavior remain reliable across channels. |
| 2.8 | Hosted deployment, authentication/permissions, production database/object storage, backups, monitoring, and load testing | Supports broader access and longer-running operations. | Hosting and user-access requirements are specified; the accounting backend's limits are addressed. |

Payment execution, full bookkeeping, tax filing, purchase-order matching, and a multi-company commercial platform require separate product decisions. They are not implied by beautification and are not necessary to finish this submission.

## 9. Development sequence inside the two phases

The following are implementation milestones, not additional product phases:

1. **Contracts and reference data:** Freeze schema, source fidelity rules, validation rules, state definitions, accounting adapter, and sample acceptance reference. Verify the supplied mock is unchanged.
2. **Working vertical slice:** Process one real invoice into a validated draft, confirm registration, and show the returned accounting reference with a retained payload.
3. **Full sample coverage:** Implement all supplied formats, multipage extraction, supplier/duplicate checks, and the known edge-case behaviors without filename rules.
4. **Review and bounded assistance:** Complete the workbench, corrections, revalidation, one targeted reinspection, and clear blocked/uncertain states.
5. **Reliability and evidence:** Exercise restart, duplicate, failed extraction, and uncertain-write cases; measure actual extraction results and usage.
6. **Submission release:** Complete the README, fixed-heading submission document, demo, and clean-checkout verification. Mark the release complete before taking Phase 2 work.

After contracts stabilize, frontend and processing/integration tasks can run in separate coding-agent sessions. One integration owner remains responsible for shared schemas, migrations, and end-to-end behavior. Parallelism is a workflow choice, not a promised schedule reduction.

## 10. Demonstration story

The demonstration should make the business outcome and evidence easy to inspect:

1. Show the batch and explain that staff receive verified drafts and specific exceptions.
2. Open a complex valid example and show source pages, extracted lines, and checks.
3. Confirm registration and show actual accounting references.
4. Show the cross-format duplicate being prevented.
5. Show a handwritten ambiguity, the one-yen discrepancy, and the absent supplier as deliberate review/hold outcomes.
6. Finish with the real evaluation summary and where limitations/cost assumptions are recorded.

Keep video evidence within the brief's three-minute limit or provide clear screenshots. A longer working session may be condensed, but any time compression, replay, or simulated failure must be described accurately. [S1]

## 11. Working assumptions and decisions to document

| Client question | Proposed Phase 1 assumption | Reason |
|---|---|---|
| Who authorizes accounting entry? | One local reviewer confirms each selected current invoice revision. | Makes the automation boundary explicit without adding a role-management product. |
| Can an apparent handwritten change override printed data? | A reviewer must establish and record its basis. | Reading handwriting does not establish its authority. |
| Can a small amount mismatch be corrected automatically? | No automatic financial repair; show both values and hold until justified resolution. | Internal consistency is different from source correctness. |
| How are absent suppliers handled? | Hold and seek upstream resolution; the supplied mock has no create-supplier operation. | Preserves the existing integration contract. |
| Does each file contain one invoice? | One business invoice per file, potentially multiple pages. | Matches the supplied set; multi-invoice document splitting is future scope. |
| Are fractional quantities or other currencies needed? | Flag incompatible values; implement the supplied API's integer/JPY contract. | Avoid losing information or changing the target system. |
| What language should the demo interface use? | Clear English explanations with Japanese document content preserved and locale-ready UI strings. | Keeps the hiring demo accessible while supporting source fidelity; full client localization follows. |
| What happens after the mock restarts? | Make record loss visible and reconcile deliberately; no automatic replay of historical posted entries. | The mock's in-memory accounting history is separate from the app's persistent history. |

## Sources

**[S1]** `TAKE_HOME.md` in the supplied archive: client request (section 1), evaluation priorities (section 2), dataset and supplier matching (section 3), API contract (section 4), required/optional features (section 5), permitted technology and AI use (section 6), submission/rubric/template (section 7 and following template), and embedded API implementation (section 8).

**[S2]** The 12 invoice files in `invoices/` in the same archive, visually inspected during this conversation. Sample observations support the planned acceptance cases; they are not an execution report.

[Original assignment archive](https://chatgpt.com/library?file_id=libfile_d29f146fdc00819181ef3b38b16d052c&account_id=a660ab56-4357-42d4-9d7a-32d3af643e86)
