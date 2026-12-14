# InvoiceOps

InvoiceOps turns Japanese supplier invoices into drafts for review. Accounting staff can compare each draft with the original, investigate mismatches and confirm a batch in the supplied accounting API. The pilot aims to reduce month-end typing and catch duplicate registrations. Staff time has yet to be measured.

Run `npm start` to [process invoices with your own OpenAI API key](#read-new-invoices-with-openai) or `npm run demo` to [try the samples without a key](#try-the-samples-without-a-key).

[Quick start](#quick-start) · [Read the submission](SUBMISSION.md) · [Experimental results](#experimental-results)

## Watch the demos

**Product walkthrough** · 2:59 · [Watch the original on Google Drive](https://drive.google.com/file/d/1milMtuN6oPkGUIxSy2Y57dS1mTKF3sP6/view?usp=sharing)

See how a reviewer corrects a misread invoice and registers a batch. Unmute for synthetic English narration. English captions are included.

https://github.com/user-attachments/assets/0109b653-5ea9-4c75-90bf-cc56a3f57755

*Recorded on `ad0b8d8` with saved model responses replayed offline and simulated failures.*

**Human-recorded demo** · 2:49 · [Watch the original on Google Drive](https://drive.google.com/file/d/1nR_t7cMLqm2FKQLiBTVERafojkiN2Aa-/view?usp=drive_link)

https://github.com/user-attachments/assets/bf390acc-2595-44db-810f-b85ea3547912

**Using the ZIP?** [Open the screenshot gallery](docs/demo/README.md) for an offline tour of the current interface. The videos are hosted separately and may require access.

## What is checked

| Example from the sample set | What the reviewer sees |
| --- | --- |
| [Invoice 09](invoices/invoice_09.pdf) is off by ¥1 | Subtotal plus tax is ¥147,496. The printed total is ¥147,497. InvoiceOps flags the difference and leaves both amounts intact. |
| [Invoice 07](invoices/invoice_07.jpg) repeats [invoice 01](invoices/invoice_01.pdf) | The JPEG and PDF have the same supplier, invoice number and accounting details. On an empty ledger, the first copy to finish extraction takes priority. InvoiceOps blocks the other copy. |
| [Invoice 08](invoices/invoice_08.jpg) has handwriting | The reviewer must inspect the original and record a reason to clear the hold. |
| [Invoice 10](invoices/invoice_10.jpg) has an unknown supplier | Registration waits until the supplier can be matched to the accounting system’s partner list. |

## How InvoiceOps works

1. **Upload** a PDF, JPEG or PNG. The model transcribes the invoice. Code checks the supplier, invoice number, dates, line items, tax by rate and totals.
2. **Review** the draft beside the original. Saving a correction preserves the previous version and runs the checks again. **Ready** means the checks passed. A person still needs to approve it.
3. **Confirm** one invoice or select a batch. Check the dates and totals, then choose **Confirm registration**. InvoiceOps rechecks the saved versions before sending them to the accounting API.

### Technology stack

The app runs TypeScript directly on Node.js and stores drafts in SQLite. It uses browser JavaScript for review, PDF.js for PDF checks, OpenAI for transcription and the supplied Python mock for accounting. [Explore the architecture](docs/architecture.md)

<a name="start"></a>

## Quick start

Install **Node.js 22.18+** (including npm) and **Python 3.9+**. Open a terminal in the cloned or extracted folder containing `package.json` and choose **one** of the two modes below. Both commands install missing dependencies, so the first run may need internet access.

### Read new invoices with OpenAI

Copy [`.env.example`](.env.example) to `.env` if you don’t already have one. Set `OPENAI_API_KEY` to your own key and keep the file private. Live uploads send documents to OpenAI and may incur charges.

```sh
npm start
```

Open <http://localhost:3100>. This mode keeps your local drafts across restarts. It connects to the configured accounting API or starts the supplied mock on port **8080** by default.

The defaults are `OPENAI_MODEL=gpt-6-luna` and `OPENAI_REASONING_EFFORT=medium`. For models without reasoning support, set `OPENAI_REASONING_EFFORT=none`. See [all settings and defaults](docs/architecture.md#settings).

### Try the samples without a key

The demo uses fixed readings for the supplied files and a fresh mock ledger. It requires no credentials, makes no AI calls and incurs no API charges.

```sh
npm run demo
```

1. Open the **URL printed in the terminal**. Look for **DEMO · Fixed sample readings** in the header.
2. Upload the 12 files from [`invoices/`](invoices/) in filename order. Expect **7 ready, 4 held and 1 duplicate**.
3. Open **invoice_09.pdf** to inspect the ¥1 difference. Compare **invoice_07.jpg** with **invoice_01.pdf** to see why the app blocked the duplicate.
4. Review the ready invoices, then choose **Select all ready** → **Register selected** → **Confirm registration** to record seven entries in the demo ledger.

Press **Ctrl+C** in the same terminal to stop both services and discard the demo data. Your live settings, files and ledger stay separate.

## Testing and verification

If you skipped startup, run `npm ci` once in the project root. The [sample tests](test/samples.test.ts) check the same 12 outcomes against the bundled mock without a model key. Only the browser suite needs Google Chrome. Set `CHROME_PATH` to its executable if detection fails.

```sh
npm test
npm run test:browser
npm run typecheck
npm run lint
npm run format:check
```

## Experimental results

The study used **12 files representing 11 distinct invoices**. Replaying 306 recorded outcomes in two orders showed that the revised checks held two Gemini PDF drafts for missing units. Each appeared in both orders, so 4 of 612 decisions changed. All proposed accounting payloads stayed the same. Six proposals still failed the study’s criteria for safe approval. No invoices were posted during the comparison.

- [Guide to the evidence](docs/evidence/README.md) explains the versions, failed comparisons and remaining errors.
- [Live study of extraction accuracy, latency and cost](docs/evidence/2026-12-13/Findings.md) and [reference review](docs/evidence/2026-12-13/study/Reference-review.md). AI agents prepared and reviewed the reference values without independent human verification.
- [Comparison of the two builds](docs/evidence/2026-12-14/README.md) and [interactive results dashboard](docs/evidence/2026-12-14/Results.html) (open the HTML file locally).

### Reproduce both versions offline

After either startup command or `npm ci` has installed dependencies, run this command from the project root. It works from the ZIP without Git, a running app, network access or a model key.

```sh
python3 -B docs/evidence/2026-12-14-navbar/regenerate.py
```

Look for **All published and current tables verified.** Use [this delivery’s verifier](docs/evidence/2026-12-14-navbar/README.md) because the commands in the archived reports expect their original source files. The separate `npm run evidence` command sends live requests and can incur charges. It is unnecessary for verification.

## Known limitations

- Upload **one invoice per file**, up to 20 MiB and 20 PDF pages. Amounts must be whole yen. Scan errors and handwritten changes can escape detection.
- Live mode keeps local drafts across restarts. The **mock ledger** loses its entries on restart.
- For **Registration unknown**, check the ledger before taking further action. InvoiceOps never resends the invoice.
- InvoiceOps is designed for **one reviewer on one computer**. There is no login, second approver or automated reconciliation. [Review security and data handling](docs/security.md)
