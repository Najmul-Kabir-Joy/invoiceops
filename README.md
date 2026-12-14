# InvoiceOps

InvoiceOps helps accounting teams spend less time retyping Japanese supplier invoices at month-end. It turns PDFs and scans into drafts and flags possible duplicates and mismatched totals. A reviewer checks each draft against the original before it reaches the ledger.

**[Product walkthrough (2:59, English narration and captions)](https://github.com/Najmul-Kabir-Joy/invoiceops/releases/download/product-walkthrough-v2/InvoiceOps.mp4)** · [Human-recorded demo (Google Drive)](https://drive.google.com/file/d/1nR_t7cMLqm2FKQLiBTVERafojkiN2Aa-/view?usp=drive_link)

The walkthrough shows the app at `ad0b8d8` replaying saved model responses offline. It includes simulated failures and synthetic narration. The screenshots below show the current navigation.

[Read the submission](SUBMISSION.md) · [Quick start](#quick-start) · [Experimental results](#experimental-results)

![Invoice queue showing seven ready invoices, four holds and one duplicate, with the Connections menu open](docs/demo/13-connections-stub.png)

The screenshots use fixed test readings. **Connections** shows the reader and accounting API in use. [Browse the screenshots](docs/demo/README.md)

## What is checked

| Example from the sample set | What the reviewer sees |
| --- | --- |
| [Invoice 09](invoices/invoice_09.pdf) is off by ¥1 | Subtotal plus tax is ¥147,496. The printed total is ¥147,497. InvoiceOps flags the difference and leaves both amounts intact. |
| [Invoice 07](invoices/invoice_07.jpg) repeats [invoice 01](invoices/invoice_01.pdf) | The JPEG and PDF have the same supplier, invoice number and accounting details. InvoiceOps identifies the first copy and blocks the duplicate. |
| [Invoice 08](invoices/invoice_08.jpg) has handwriting | The reviewer must inspect the original and record a reason to clear the hold. |
| [Invoice 10](invoices/invoice_10.jpg) has an unknown supplier | Registration waits until the supplier can be matched to the accounting system’s partner list. |

## How InvoiceOps works

1. **Upload** a PDF, JPEG or PNG. The model transcribes the invoice. Code checks the supplier, invoice number, dates, line items, tax by rate and totals.
2. **Review** the draft beside the original. Saving a correction preserves the previous version and runs the checks again. **Ready** means the checks passed. A person still needs to approve it.
3. **Confirm** one invoice or select a batch. Check the dates and totals, then choose **Confirm registration**. InvoiceOps rechecks the saved versions before sending them to the accounting API.

<details>
<summary>See the confirmation screen for seven invoices</summary>

![Confirmation lists each supplier, invoice number, issue date, due date and total before registration](docs/demo/12-confirmation-dates-stub.png)

</details>

### Technology stack

The app runs TypeScript directly on Node.js and stores drafts in SQLite. It uses browser JavaScript for review, PDF.js for PDF checks, OpenAI for transcription and the supplied Python mock for accounting. [Explore the architecture](docs/architecture.md)

<a name="start"></a>

## Quick start

Install **Node.js 22.18+** with npm and **Python 3.9+** (`python3`). Open a terminal in the cloned or extracted folder containing `package.json`. The first install may need internet access.

```sh
npm start
```

Open <http://localhost:3100>. Startup installs missing dependencies and starts the bundled accounting API on port **8080** unless one is already running. You can open the app without a key. Uploads on **3100** require an OpenAI key.

### Try the samples without a key

1. Keep `npm start` running with the default settings. Open a second terminal in the same folder.
2. Start the demo with fixed readings.

   ```sh
   node --disable-warning=ExperimentalWarning test/support/serve-with-stub.ts
   ```

3. Open <http://localhost:3200> and look for **TEST STUB**. Upload the 12 [sample files](invoices/) in filename order. Expect **7 ready, 4 held and 1 duplicate**.
4. Open **invoice_09.pdf** to inspect the ¥1 difference. Compare **invoice_07.jpg** with the earlier PDF to see why the app blocked it.

The demo uses temporary storage and shares the local accounting API. Press **Ctrl+C** in both terminals when finished.

### Read new invoices with OpenAI

Copy [`.env.example`](.env.example) to `.env` if you don’t already have one. Set `OPENAI_API_KEY` locally, restart `npm start` and use **3100**. Keep `.env` private. Live uploads send documents to OpenAI and may incur charges.

The defaults are `OPENAI_MODEL=gpt-6-luna` and `OPENAI_REASONING_EFFORT=medium`. For models without reasoning support, set `OPENAI_REASONING_EFFORT=none`. The [configuration reference](docs/architecture.md#settings) covers ports, accounting credentials, storage, concurrency and daily call limits.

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

The study used 12 files representing 11 distinct invoices. Compared with the earlier release, the current checks held two additional drafts for missing units. Each appeared in both processing orders, so **4 of 612 decisions changed**. All proposed accounting payloads stayed the same.

- [Live study of extraction accuracy, latency and cost](docs/evidence/2026-12-13/Findings.md) and [reference review](docs/evidence/2026-12-13/study/Reference-review.md). AI agents prepared and reviewed the reference values without independent human verification.
- [Historical and current comparison](docs/evidence/2026-12-14/README.md) and [interactive results dashboard](docs/evidence/2026-12-14/Results.html) (open the HTML file locally).

### Reproduce both versions offline

After `npm ci` or `npm start`, run this command from the project root. It works from the ZIP without Git, a running app, network access or a model key.

```sh
python3 -B docs/evidence/2026-12-14-navbar/regenerate.py
```

Look for **All published and current tables verified.** Use [this delivery’s verifier](docs/evidence/2026-12-14-navbar/README.md) because the older scripts expect the original navigation files.

## Known limitations

- Upload **one invoice per file**, up to 20 MiB and 20 PDF pages. Amounts must be whole yen. Scan errors and handwritten changes can escape detection.
- The app keeps local data across restarts. The **mock ledger** loses its entries on restart.
- For **Registration unknown**, check the ledger before taking further action. InvoiceOps never resends the invoice.
- InvoiceOps is designed for **one reviewer on one computer**. There is no login, second approver or automated reconciliation. [Review security and data handling](docs/security.md)
