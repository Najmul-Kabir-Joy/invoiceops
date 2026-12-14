// InvoiceOps screens: a list of uploaded invoices and a review screen for one invoice.
// Plain JavaScript, no build step. All text from documents is escaped before display.

const view = document.getElementById('view');
const STATUS_LABELS = {
  processing: 'Processing',
  ready: 'Ready',
  held: 'Held',
  duplicate: 'Duplicate',
  registered: 'Registered',
  registration_unknown: 'Registration unknown',
  failed: 'Failed',
};
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const yen = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const badge = (s) => `<span class="status s-${esc(s)}">${esc(STATUS_LABELS[s] ?? s)}</span>`;

// The server refuses any change that does not carry this header (see checkRequest in src/app.ts):
// a page on another site cannot add it without the server's permission, which it never gives.
const APP_HEADER = { 'X-InvoiceOps-Request': '1' };

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = method === 'GET' ? options.headers : { ...options.headers, ...APP_HEADER };
  const res = await fetch(path, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

let pollTimer = null;

// Stale renders: a list or review request may still be in flight when the address changes (or a
// newer render starts). Each render takes a ticket and, after every await, draws only if its ticket
// is still the latest and the address is still the one it was started for.
let renderTicket = 0;
const currentAddress = () => {
  const m = location.hash.match(/^#\/doc\/(\d+)/);
  return m ? `doc/${m[1]}` : 'list';
};
/** Starts a render for an address; the returned function says whether it may still draw. */
function startRender(address) {
  const ticket = ++renderTicket;
  return () => ticket === renderTicket && currentAddress() === address;
}

const connections = document.getElementById('connections');
const setup = document.getElementById('setup');
function setConnectionsOpen(open) {
  setup.hidden = !open;
  connections.setAttribute('aria-expanded', String(open));
}
connections.addEventListener('click', () => setConnectionsOpen(setup.hidden));
function dismissConnections(event) {
  if (!setup.hidden && !connections.contains(event.target) && !setup.contains(event.target)) setConnectionsOpen(false);
}
document.addEventListener('click', dismissConnections);
document.addEventListener('focusin', dismissConnections);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !setup.hidden) {
    setConnectionsOpen(false);
    connections.focus();
  }
});

window.addEventListener('hashchange', route);
route();

function route() {
  clearTimeout(pollTimer);
  const m = location.hash.match(/^#\/doc\/(\d+)/);
  if (m) showReview(Number(m[1]));
  else showList();
  showSetup();
}

async function showSetup() {
  const notice = document.getElementById('notice');
  try {
    const { model, accounting } = await api('/api/status');
    const notices = [];
    if (/^demo\b/i.test(model.label)) notices.push('DEMO · Fixed sample readings');
    if (/^offline replay\b/i.test(model.label)) notices.push('Offline replay');
    if (/^test stub\b/i.test(model.label)) notices.push('TEST STUB');
    if (model.problem) notices.push('Model setup needed');
    if (!accounting.reachable) notices.push('Accounting unavailable');
    notice.textContent = notices.join(' · ');
    setup.innerHTML = `
      <div><dt>Model</dt><dd>${esc(model.label)}${model.problem ? ` · ${esc(model.problem)}` : ''}</dd></div>
      <div><dt>Accounting API</dt><dd>${accounting.reachable ? 'Connected' : 'Unreachable'} · ${esc(accounting.url)}</dd></div>`;
  } catch {
    notice.textContent = 'App server not reachable';
    setup.innerHTML = '<div><dt>Connection status</dt><dd>Unavailable</dd></div>';
  }
}

// ---------------- list ----------------

let lastResults = '';

async function showList() {
  const current = startRender('list');
  const docs = await api('/api/documents');
  if (!current()) return;
  const counts = Object.fromEntries(Object.keys(STATUS_LABELS).map((s) => [s, 0]));
  for (const d of docs) counts[d.status]++;
  const selected = new Map([...document.querySelectorAll('input.pick:checked')].map((i) => [Number(i.value), i.dataset.revision]));
  const changed = docs.filter((d) => selected.has(d.id) && selected.get(d.id) !== d.revision && d.status !== 'registered');

  view.innerHTML = `
    <div class="drop" id="drop">
      <strong>Upload invoices</strong> — PDF, JPEG or PNG; drop files here or
      <input type="file" id="files" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-label="Choose invoice files to upload (PDF, JPEG or PNG)">
      <div class="small">Each file is read separately. The same file uploaded twice is recognised and not added again.</div>
    </div>
    <div class="counts">${Object.entries(counts)
      .map(([s, n]) => `<span class="count">${badge(s)} ${n}</span>`)
      .join('')}</div>
    <div class="toolbar">
      <button id="selectReady">Select all ready</button>
      <button class="primary" id="register" disabled>Register selected</button>
      <span class="small">Ready means checks passed. Compare each original before approving.</span>
    </div>
    ${changed.length ? `<div class="message" role="status">Changed since selection — ${changed.map((d) => `#${d.id}`).join(', ')}. Review and select again when ready.</div>` : ''}
    <div id="results">${lastResults}</div>
    <div class="scroll-x"><table>
      <thead><tr><th></th><th>#</th><th>File</th><th>Supplier</th><th>Invoice no.</th><th class="num">Total (JPY)</th><th>Status</th><th>Reason</th></tr></thead>
      <tbody>${
        docs
          .map(
            (d) => `
        <tr class="clickable" data-id="${d.id}">
          <td><input type="checkbox" class="pick" value="${d.id}" data-revision="${esc(d.revision)}" aria-label="${esc(`Select invoice #${d.id} ${d.fileName}`)}" ${d.status === 'ready' ? '' : 'disabled'} ${selected.get(d.id) === d.revision && d.status === 'ready' ? 'checked' : ''}></td>
          <td>${d.id}</td>
          <td><a class="open" href="#/doc/${d.id}">${esc(d.fileName)}</a></td>
          <td>${esc(d.supplier)}</td>
          <td>${esc(d.invoiceNumber)}</td>
          <td class="num">${yen(d.total)}</td>
          <td>${badge(d.status)}${d.accountingId ? `<div class="small">${esc(d.accountingId)}</div>` : ''}</td>
          <td class="reason">${esc(shorten(d.reason, 220))}</td>
        </tr>`,
          )
          .join('') || '<tr><td colspan="8" class="small">Nothing uploaded yet.</td></tr>'
      }
      </tbody>
    </table></div>`;

  const fileInput = document.getElementById('files');
  fileInput.addEventListener('change', () => uploadFiles([...fileInput.files]));
  const drop = document.getElementById('drop');
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    uploadFiles([...e.dataTransfer.files]);
  });

  const registerButton = document.getElementById('register');
  const refreshButton = () => {
    // Changing the selection withdraws the open confirmation, including Select all.
    const cancel = document.getElementById('cancelRegister');
    if (cancel?.disabled) return;
    cancel?.click();
    const n = document.querySelectorAll('input.pick:checked').length;
    registerButton.disabled = n === 0;
    registerButton.textContent = n ? `Register selected (${n})` : 'Register selected';
  };
  document.querySelectorAll('input.pick').forEach((i) => {
    i.addEventListener('click', (e) => e.stopPropagation());
    i.addEventListener('change', refreshButton);
  });
  refreshButton();
  document.getElementById('selectReady').onclick = () => {
    document.querySelectorAll('input.pick:not(:disabled)').forEach((i) => {
      i.checked = true;
    });
    refreshButton();
  };
  registerButton.onclick = () => {
    const ids = [...document.querySelectorAll('input.pick:checked')].map((i) => Number(i.value));
    const chosen = docs.filter((d) => ids.includes(d.id));
    confirmAndRegister(chosen, registerButton);
  };
  document.querySelectorAll('tr.clickable').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('a')) return; // the file-name link navigates by itself
      location.hash = `#/doc/${tr.dataset.id}`;
    });
  });

  if (docs.some((d) => d.status === 'processing')) pollTimer = setTimeout(showList, 2000);
}

async function uploadFiles(files) {
  const lines = [];
  for (const file of files) {
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { ...APP_HEADER, 'X-File-Name': encodeURIComponent(file.name) },
        body: file,
      });
      const body = await res.json();
      if (!res.ok) lines.push(`${file.name}: ${body.error}`);
      else if (body.alreadyUploaded) lines.push(`${file.name}: already uploaded as #${body.id}; not added again.`);
    } catch (e) {
      lines.push(`${file.name}: upload failed (${e.message})`);
    }
  }
  lastResults = lines.length ? `<div class="message">${esc(lines.join('\n'))}</div>` : '';
  showList();
}

/**
 * In-page confirmation listing each invoice, then one request. A native confirm() is not used:
 * it blocks the page, cannot be inspected, and may not show in a screen recording.
 * Confirm is disabled on the first click, so a double click cannot send twice; the server
 * also refuses an invoice that is no longer "ready".
 */
function confirmAndRegister(docs, button) {
  clearTimeout(pollTimer); // a list refresh would remove the confirmation
  renderTicket++; // and so would one already in flight
  const box = document.getElementById('results');
  box.innerHTML = `
    <div class="panel confirm" role="dialog" aria-label="Confirm registration">
      <strong>Register ${docs.length} invoice${docs.length === 1 ? '' : 's'} in the accounting system?</strong>
      <p>Check the supplier, invoice number, dates, lines and total against each original. Look for handwriting and added marks.</p>
      <div class="scroll-x"><table><thead><tr><th>#</th><th>Supplier</th><th>Invoice no.</th><th>Issue date</th><th>Due date</th><th class="num">Total (JPY)</th></tr></thead><tbody>
        ${docs.map((d) => `<tr><td>${d.id}</td><td>${esc(d.supplier)}</td><td>${esc(d.invoiceNumber)}</td><td>${esc(d.issueDate)}</td><td>${esc(d.dueDate)}</td><td class="num">${yen(d.total)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="toolbar">
        <button class="primary" id="confirmRegister">Confirm registration</button>
        <button id="cancelRegister">Cancel</button>
      </div>
    </div>`;
  box.scrollIntoView({ block: 'nearest' });
  button.disabled = true;
  const confirmButton = document.getElementById('confirmRegister');
  const cancelButton = document.getElementById('cancelRegister');
  cancelButton.onclick = () => {
    box.innerHTML = '';
    // Stays disabled while the review form has unsaved changes (D01).
    button.disabled = document.getElementById('unsaved')?.hidden === false;
    if (currentAddress() === 'list') showList();
  };
  confirmButton.onclick = async () => {
    confirmButton.disabled = true;
    cancelButton.disabled = true;
    confirmButton.textContent = 'Sending…';
    document.querySelectorAll('input.pick, #selectReady').forEach((i) => {
      i.disabled = true;
    });
    try {
      const results = await api('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: docs.map((d) => d.id), revisions: Object.fromEntries(docs.map((d) => [d.id, d.revision])) }),
      });
      lastResults = `<div class="message">${esc(results.map((r) => `#${r.id}: ${r.outcome} — ${r.message}`).join('\n'))}</div>`;
    } catch (e) {
      lastResults = `<div class="message error">${esc(e.message)}</div>`;
    }
    if (location.hash.startsWith('#/doc/')) showReview(docs[0].id);
    else showList();
  };
}

function shorten(text, n) {
  const t = String(text ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// ---------------- review ----------------

async function showReview(id) {
  const current = startRender(`doc/${id}`);
  const d = await api(`/api/documents/${id}`);
  if (!current()) return;
  const partners = await api('/api/partners').catch(() => []);
  if (!current()) return;
  const draft = d.draft;
  const editable = draft && ['held', 'ready', 'duplicate'].includes(d.status);
  const holds = d.issues.filter((i) => i.severity === 'hold');

  view.innerHTML = `
    <div class="toolbar">
      <a href="#/">← All invoices</a>
      <strong>#${d.id} ${esc(d.fileName)}</strong> ${badge(d.status)}
      ${d.accountingId ? `<span>Accounting ID <strong>${esc(d.accountingId)}</strong></span>` : ''}
    </div>
    <div id="results">${lastResults}</div>
    <div class="review">
      ${originalHtml(d)}
      <div>
        <div class="panel">
          <div class="reason">${esc(d.reason)}</div>
          ${d.pdfMarks?.length ? `<div class="marks"><strong>Marks added to this PDF in a viewer (${d.pdfMarks.length}).</strong> Check each one on the original; the model may not have seen them, and a sticky note's text is only visible here or in its pop-up.<ul>${d.pdfMarks.map((m) => `<li>Page ${esc(m.page)}: ${esc(m.kind)}${m.text ? ` — “${esc(m.text)}”` : ''}</li>`).join('')}</ul></div>` : ''}
          <div class="toolbar">
            <button class="primary" id="registerOne" ${d.status === 'ready' ? '' : 'disabled'}>Register this invoice</button>
            ${['held', 'ready', 'duplicate'].includes(d.status) ? '<button id="recheck">Check again</button>' : ''}
            ${d.status === 'failed' ? '<button id="retry">Read again</button>' : ''}
          </div>
          <div id="unsaved" class="message warn" role="status" hidden>You have changed fields below without saving. Press “Save and check again” before registering: registration always uses the last saved and checked version. Undo the change to register that version as it is.</div>
          ${d.status !== 'ready' && d.status !== 'registered' ? `<div class="small">Registration is unavailable: ${esc(holds.length ? `${holds.length} open issue(s) below.` : d.reason)}</div>` : ''}
          <h3>Issues</h3>
          ${d.issues.length ? d.issues.map(issueHtml).join('') : '<div class="small">None.</div>'}
          ${d.failedOutput ? `<details><summary>${d.draft ? 'Earlier failed reading (superseded)' : 'Model output that did not fit'}</summary><pre>${esc(d.failedOutput)}</pre></details>` : ''}
        </div>
        ${draft ? `<div class="panel spaced">${formHtml(draft, d, editable, partners)}</div>` : ''}
        <div class="panel spaced">${historyHtml(d)}</div>
      </div>
    </div>`;

  const regButton = document.getElementById('registerOne');
  if (regButton) regButton.onclick = () => confirmAndRegister([d], regButton);
  const recheck = document.getElementById('recheck');
  if (recheck)
    recheck.onclick = async () => {
      recheck.disabled = true;
      await api(`/api/documents/${id}/recheck`, { method: 'POST' }).catch(showError);
      showReview(id);
    };
  const retry = document.getElementById('retry');
  if (retry)
    retry.onclick = async () => {
      await api(`/api/documents/${id}/retry`, { method: 'POST' }).catch(showError);
      showReview(id);
    };
  // Pressing Enter in a field must not submit the form and reload the page. Attached here rather
  // than as an inline onsubmit, which the page's Content-Security-Policy blocks.
  document.getElementById('form')?.addEventListener('submit', (e) => e.preventDefault());
  if (editable) wireForm(d);
  lastResults = '';
  if (d.status === 'processing') pollTimer = setTimeout(() => showReview(id), 2000);
}

/**
 * PDFs open in the browser's own viewer (zoom, pages). Images are fitted to the panel width so
 * the whole page, including handwriting at the edges, is visible; a link opens the full size.
 */
function originalHtml(d) {
  const url = `/api/documents/${d.id}/file`;
  if (!d.mediaType.startsWith('image/')) return `<iframe class="original" src="${url}" title="Original document"></iframe>`;
  return `<div class="original">
    <div class="small"><a href="${url}" target="_blank" rel="noopener">Open the full-size image</a></div>
    <img src="${url}" alt="Original document">
  </div>`;
}

function showError(e) {
  const results = document.getElementById('results');
  results.innerHTML = `<div role="alert" tabindex="-1" class="message error">${esc(e.message)}</div>`;
  results.firstElementChild.focus();
  results.scrollIntoView({ block: 'center' });
}

function issueHtml(i) {
  const vs =
    i.printed || i.calculated
      ? `<div class="vs">${i.printed ? `Printed: <strong>${esc(i.printed)}</strong>` : ''}${i.printed && i.calculated ? ' &nbsp;·&nbsp; ' : ''}${i.calculated ? `Calculated: <strong>${esc(i.calculated)}</strong>` : ''}</div>`
      : '';
  return `<div class="issue ${esc(i.severity)}"><span class="code">${esc(i.code)}</span><div>${esc(i.message)}</div>${vs}</div>`;
}

/**
 * A text field. `name` identifies the value; `a11y` gives it an accessible name: either
 * { id } for a field with a visible <label for>, or { label } for one in a table (lead QA D03).
 */
const field = (name, value, printed, editable, a11y = {}) => `
  <input type="text" name="${name}" value="${esc(value)}" ${a11y.id ? `id="${a11y.id}"` : ''} ${a11y.label ? `aria-label="${esc(a11y.label)}"` : ''} ${editable ? '' : 'disabled'}>
  ${printed != null && String(printed) !== String(value ?? '') ? `<div class="printed">First reading · ${esc(printed)}</div>` : ''}`;

function formHtml(draft, d, editable, partners) {
  const partnerOptions = partners
    .map(
      (p) =>
        `<option value="${esc(p.partner_code)}" ${draft.partnerOverride?.partnerCode === p.partner_code ? 'selected' : ''}>${esc(p.partner_code)} ${esc(p.name)}</option>`,
    )
    .join('');
  const clearable = d.issues.filter((i) => i.clearWith);
  const clearLabels = {
    handwriting: 'I have looked at the handwriting; the reason below says what it means for this invoice.',
    unclear: 'I have checked the unclear fields against the document.',
    possibleDuplicate: `I have confirmed this is a different invoice from each of the ${d.issues.filter((i) => i.code === 'POSSIBLE_DUPLICATE').length} similar record(s) listed above.`,
    readings: 'I have checked the values read differently against the document.',
    pdfMarks: 'I have looked at the marks on the original; the reason below says what they mean for this invoice.',
    units: 'I checked each flagged unit against the original and confirm 式 for the unchanged lines. I have explained why below.',
    pages: 'I have checked every page of the original against the fields and lines.',
    textLayer: `I have compared ${(d.issues.find((i) => i.code === 'TEXT_LAYER_MISMATCH')?.values ?? []).join('; ')} with the document: the reading is right and the PDF's own text differs.`,
  };
  return `
    <h3>Extracted fields${editable ? '' : ' (read only)'}</h3>
    <form id="form">
      <div class="grid">
        <label for="f-supplierName">Supplier on invoice</label><div>${field('supplierName', draft.supplierName, d.firstReading?.supplierName, editable, { id: 'f-supplierName' })}</div>
        <label for="f-registrationNumber">Registration no.</label><div>${field('registrationNumber', draft.registrationNumber, d.firstReading?.registrationNumber, editable, { id: 'f-registrationNumber' })}</div>
        <label for="f-partnerCode">Supplier in accounting</label><div>
          <select name="partnerCode" id="f-partnerCode" ${editable ? '' : 'disabled'}><option value="">Automatic match${d.partnerCode && !draft.partnerOverride ? ` (${esc(d.partnerCode)})` : ''}</option>${partnerOptions}</select>
        </div>
        <label for="f-invoiceNumber">Invoice no.</label><div>${field('invoiceNumber', draft.invoiceNumber, d.firstReading?.invoiceNumber, editable, { id: 'f-invoiceNumber' })}</div>
        <label for="f-issueDate">Issue date</label><div>${field('issueDate', draft.issueDate.value, draft.issueDate.printed, editable, { id: 'f-issueDate' })}</div>
        <label for="f-dueDate">Due date</label><div>${field('dueDate', draft.dueDate.value, draft.dueDate.printed, editable, { id: 'f-dueDate' })}</div>
        <label for="f-currency">Currency</label><div>${field('currency', draft.currency, null, editable, { id: 'f-currency' })}</div>
        <label for="f-headlineTotal">Headline amount</label><div>${field('headlineTotal', draft.headlineTotal.value, draft.headlineTotal.printed, editable, { id: 'f-headlineTotal' })}</div>
        <label for="f-subtotal">Subtotal</label><div>${field('subtotal', draft.subtotal.value, draft.subtotal.printed, editable, { id: 'f-subtotal' })}</div>
        <label for="f-total">Total</label><div>${field('total', draft.total.value, draft.total.printed, editable, { id: 'f-total' })}</div>
      </div>
      <h3>Tax</h3>
      <div class="scroll-x"><table class="lines" id="taxRows"><thead><tr><th>Rate %</th><th>Taxable base</th><th>Tax</th><th></th></tr></thead>
      <tbody>${draft.taxRows.map((r, i) => taxRowHtml(r, editable, i)).join('')}</tbody></table></div>
      ${editable ? '<button type="button" id="addTax">Add tax row</button>' : ''}
      <h3>Lines (${draft.lines.length})</h3>
      <div class="scroll-x"><table class="lines" id="lines"><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Unit price</th><th>Rate %</th><th>Amount</th><th></th></tr></thead><tbody>
        ${draft.lines.map((l, i) => lineRowHtml(l, editable, i)).join('')}
      </tbody></table></div>
      ${editable ? '<button type="button" id="addLine">Add line</button>' : ''}
      ${draft.handwriting.length ? `<h3>Handwriting (the model's reading, which may be wrong or incomplete)</h3><div class="small">Read the handwriting on the document itself before deciding; the model can misread a note, misjudge what it means or miss one.</div>${draft.handwriting.map((h) => `<div class="issue info">Model's transcription: “${esc(h.text)}” — ${esc(h.location)}<div class="small">Model's guess at the meaning: ${esc(h.apparent_meaning)}</div></div>`).join('')}` : ''}
      ${
        editable && clearable.length
          ? `<h3>Clear holds that need a person</h3>${clearable
              .filter((i, n) => clearable.findIndex((o) => o.clearWith === i.clearWith) === n)
              .map(
                (i) =>
                  `<div class="ack"><label><input type="checkbox" name="ack" value="${esc(i.clearWith)}"> ${esc(clearLabels[i.clearWith])}</label></div>`,
              )
              .join('')}`
          : ''
      }
      ${
        editable
          ? `
        <h3><label for="f-reason">Reason</label></h3>
        <textarea name="reason" id="f-reason" rows="2" placeholder="Required for holds and corrections, including a flagged unit. Optional for ordinary wording and unit edits."></textarea>
        <div class="toolbar"><button class="primary" id="save">Save and check again</button><span class="small">Saving keeps every earlier version.</span></div>`
          : ''
      }
    </form>`;
}

function taxRowHtml(row, editable, origin = '') {
  return `<tr data-origin="${origin}">
 <td>${field('rate', row?.rate, row?.ratePrinted, editable, { label: 'Tax rate %' })}</td>
 <td>${field('base', row?.base.value, row?.base.printed, editable, { label: 'Taxable base' })}</td>
 <td>${field('tax', row?.tax.value, row?.tax.printed, editable, { label: 'Tax amount' })}</td>
 <td>${editable ? '<button type="button" class="removeTax">Remove tax row</button>' : ''}</td></tr>`;
}

const LINE_FIELDS = {
  description: 'description',
  quantity: 'quantity',
  unit: 'unit',
  unitPrice: 'unit price',
  taxRate: 'tax rate %',
  amount: 'amount',
};

function lineRowHtml(l, editable, origin = '', n = Number(origin) + 1) {
  const a = (name) => ({ label: `Line ${n}, ${LINE_FIELDS[name]}` });
  // data-origin links the row to the saved line it came from, so printed values stay with it.
  return `<tr data-origin="${origin}">
    <td>${field('description', l.description, null, editable, a('description'))}</td>
    <td>${field('quantity', l.quantity.value, l.quantity.printed, editable, a('quantity'))}</td>
    <td>${field('unit', l.unit, null, editable, a('unit'))}${l.unitFilledByRule ? '<div class="printed">No unit read. 式 suggested</div>' : ''}</td>
    <td>${field('unitPrice', l.unitPrice.value, l.unitPrice.printed, editable, a('unitPrice'))}</td>
    <td>${field('taxRate', l.taxRate, l.taxRatePrinted, editable, a('taxRate'))}${l.taxRateFilledByRule ? '<div class="printed">invoice rate, by rule</div>' : ''}</td>
    <td>${field('amount', l.amount.value, l.amount.printed, editable, a('amount'))}</td>
    <td>${editable ? `<button type="button" class="removeLine" title="Remove line ${n}" aria-label="Remove line ${n}">✕</button>` : ''}</td>
  </tr>`;
}

/** After a line is added or removed, the line numbers in the accessible names follow the rows. */
function relabelLines(form) {
  form.querySelectorAll('#lines tbody tr').forEach((tr, i) => {
    for (const input of tr.querySelectorAll('input[name]')) input.setAttribute('aria-label', `Line ${i + 1}, ${LINE_FIELDS[input.name]}`);
    const remove = tr.querySelector('.removeLine');
    if (remove) {
      remove.setAttribute('aria-label', `Remove line ${i + 1}`);
      remove.title = `Remove line ${i + 1}`;
    }
  });
}

function wireForm(d) {
  const form = document.getElementById('form');
  const empty = {
    description: '',
    quantity: { printed: null, value: null },
    unitPrice: { printed: null, value: null },
    amount: { printed: null, value: null },
    unit: '',
    unitFilledByRule: false,
    taxRatePrinted: null,
    taxRate: null,
    taxRateFilledByRule: false,
  };
  // Unsaved changes (QA D01): registration uses the saved, checked version, so while any field
  // differs from what was loaded, "Register this invoice" is disabled and a note says why.
  const regButton = document.getElementById('registerOne');
  const canRegister = d.status === 'ready';
  const snapshot = () =>
    JSON.stringify(
      [...form.querySelectorAll('#lines tbody tr, #taxRows tbody tr, input[type=text], select, textarea, input[name=ack]')].map((e) =>
        e.type === 'checkbox' ? String(e.checked) : e.tagName === 'TR' ? `row:${e.dataset.origin ?? ''}` : `${e.name}=${e.value}`,
      ),
    );
  const loaded = snapshot();
  const markChanges = () => {
    const changed = snapshot() !== loaded;
    document.getElementById('unsaved').hidden = !changed;
    // A confirmation opened before the edit would register the saved version: close it.
    if (changed) document.querySelector('#results .confirm')?.remove();
    const recheck = document.getElementById('recheck');
    if (recheck) recheck.disabled = changed;
    if (regButton) regButton.disabled = changed || !canRegister;
  };
  form.addEventListener('input', markChanges);
  form.addEventListener('change', markChanges);

  const taxes = form.querySelector('#taxRows tbody');
  document.getElementById('addTax').onclick = () => {
    taxes.insertAdjacentHTML('beforeend', taxRowHtml(null, true));
    taxes.lastElementChild.querySelector('input').focus();
    markChanges();
  };
  taxes.onclick = (e) => {
    if (!e.target.closest('.removeTax')) return;
    e.target.closest('tr').remove();
    markChanges();
  };
  const bindRemove = () =>
    form.querySelectorAll('.removeLine').forEach((b) => {
      b.onclick = () => {
        b.closest('tr').remove();
        relabelLines(form);
        markChanges();
      };
    });
  bindRemove();
  document.getElementById('addLine').onclick = () => {
    form.querySelector('#lines tbody').insertAdjacentHTML('beforeend', lineRowHtml(empty, true));
    relabelLines(form);
    bindRemove();
    markChanges();
  };
  document.getElementById('save').onclick = async (e) => {
    e.target.disabled = true;
    const v = (scope, name) => scope.querySelector(`[name="${name}"]`)?.value ?? '';
    const draft = structuredClone(d.draft);
    draft.supplierName = v(form, 'supplierName');
    draft.registrationNumber = v(form, 'registrationNumber');
    draft.invoiceNumber = v(form, 'invoiceNumber');
    draft.currency = v(form, 'currency');
    draft.issueDate = { ...draft.issueDate, value: v(form, 'issueDate') };
    draft.dueDate = { ...draft.dueDate, value: v(form, 'dueDate') };
    for (const k of ['headlineTotal', 'subtotal', 'total']) draft[k] = { ...draft[k], value: v(form, k) };
    draft.taxRows = [...form.querySelectorAll('#taxRows tbody tr')].map((tr) => ({
      origin: tr.dataset.origin === '' ? null : Number(tr.dataset.origin),
      rate: v(tr, 'rate'),
      base: { value: v(tr, 'base') },
      tax: { value: v(tr, 'tax') },
    }));
    draft.lines = [...form.querySelectorAll('#lines tbody tr')].map((tr) => ({
      origin: tr.dataset.origin === '' ? null : Number(tr.dataset.origin),
      description: v(tr, 'description'),
      quantity: { value: v(tr, 'quantity') },
      unit: v(tr, 'unit'),
      unitPrice: { value: v(tr, 'unitPrice') },
      taxRate: v(tr, 'taxRate'),
      amount: { value: v(tr, 'amount') },
    }));
    const body = {
      draft,
      reason: v(form, 'reason'),
      partnerCode: v(form, 'partnerCode') || null,
      acknowledge: [...form.querySelectorAll('input[name=ack]:checked')].map((i) => i.value),
    };
    try {
      await api(`/api/documents/${d.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      lastResults = '<div class="message">Saved as a new version; every check was run again.</div>';
      showReview(d.id);
    } catch (err) {
      showError(err);
      e.target.disabled = false;
    }
  };
}

function historyHtml(d) {
  const versions = d.versions
    .map(
      (v) => `<tr>
    <td>v${v.version}</td><td>${esc({ model: 'Model reading', second_look: 'Second look', reviewer: 'Reviewer' }[v.source])}</td>
    <td>${esc(v.model ?? '')}</td><td class="small">${esc(v.createdAt)}</td>
    <td>${esc(v.reason ?? '')}${v.changes?.length ? `<div class="small">${esc(JSON.stringify(v.changes))}</div>` : ''}</td></tr>`,
    )
    .join('');
  const regs = d.registrations
    .map(
      (
        r,
      ) => `<details><summary>${esc(r.sent_at)} — ${esc(r.outcome)}${r.accounting_id ? ` ${esc(r.accounting_id)}` : ''}${r.error_code ? ` (${esc(r.error_code)})` : ''}</summary>
    <div class="small">Sent</div><pre>${esc(JSON.stringify(r.payload, null, 2))}</pre>
    <div class="small">Response (HTTP ${esc(r.http_status ?? 'none')})</div><pre>${esc(JSON.stringify(r.response, null, 2))}</pre>
    ${r.comparison ? `<div class="small">Differences between sent and stored: ${esc(r.comparison.length ? r.comparison.join('; ') : 'none')}</div>` : ''}</details>`,
    )
    .join('');
  return `<h3>Versions</h3><table><tbody>${versions || '<tr><td class="small">No reading yet.</td></tr>'}</tbody></table>
    <h3>Registrations</h3>${regs || '<div class="small">None.</div>'}
    <div class="small">File fingerprint (SHA-256): ${esc(d.fingerprint)} · ${esc(d.kind ?? '')} · ${esc(d.pages ?? '?')} page(s)</div>`;
}
