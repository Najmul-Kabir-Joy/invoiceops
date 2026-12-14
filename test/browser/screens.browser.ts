// Browser test of the screens (independent QA D01-D03), in headless Chrome driven over the
// DevTools protocol. Readings come from the test stub; no model is called.
//
//   npm run test:browser          (needs Google Chrome; set CHROME_PATH if it is elsewhere)
//
// Not part of `npm test`, which must run without a browser.

import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { getJson, postJson, SAMPLES, startTestApp, type TestApp, upload } from '../support/harness.ts';
import { createStubExtractor } from '../support/stub-extractor.ts';

const CHROME =
  process.env.CHROME_PATH ??
  ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    existsSync(p),
  );

/** A minimal DevTools protocol client over Node's built-in WebSocket. */
class Page {
  private next = 1;
  private readonly pending = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  readonly console: string[] = [];
  /** Requests held by Fetch interception, until released with Fetch.continueRequest. */
  readonly paused: { requestId: string; url: string }[] = [];
  private readonly ws: WebSocket;
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.fail(new Error(msg.error.message));
        else p.ok(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
        this.console.push(msg.params.args.map((a: any) => a.value ?? a.description).join(' '));
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        this.console.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ''}`.trim());
      } else if (msg.method === 'Fetch.requestPaused') {
        this.paused.push({ requestId: msg.params.requestId, url: msg.params.request.url });
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.console.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      }
    });
  }
  static async open(url: string): Promise<Page> {
    const ws = new WebSocket(url);
    await new Promise((ok, fail) => {
      ws.addEventListener('open', ok, { once: true });
      ws.addEventListener('error', fail, { once: true });
    });
    const page = new Page(ws);
    for (const domain of ['Page', 'Runtime', 'Log', 'Accessibility']) await page.send(`${domain}.enable`);
    return page;
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail }));
  }
  async eval<T = any>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  }
  async waitFor(expression: string, what: string, timeoutMs = 10000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await this.eval(`Boolean(${expression})`)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${what}`);
  }
  async goto(url: string, ready: string) {
    await this.send('Page.navigate', { url });
    await this.waitFor(ready, url);
  }
  async key(key: 'Tab' | 'Enter' | 'Backspace' | 'Escape') {
    const code = { Tab: 9, Enter: 13, Backspace: 8, Escape: 27 }[key];
    const base = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await this.send('Input.dispatchKeyEvent', {
      type: key === 'Enter' ? 'keyDown' : 'rawKeyDown',
      ...base,
      ...(key === 'Enter' ? { text: '\r' } : {}),
    });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
  /** Every focusable control in the accessibility tree that has no accessible name. */
  async unnamedControls(): Promise<string[]> {
    const { nodes } = await this.send('Accessibility.getFullAXTree');
    const roles = new Set([
      'textbox',
      'combobox',
      'checkbox',
      'button',
      'link',
      'spinbutton',
      'listbox',
      'radio',
      'searchbox',
      'slider',
      'switch',
    ]);
    return nodes
      .filter((n: any) => !n.ignored && roles.has(n.role?.value) && !String(n.name?.value ?? '').trim())
      .map((n: any) => `${n.role.value} (backend node ${n.backendDOMNodeId})`);
  }
  close() {
    this.ws.close();
  }
}

describe('screens in a browser (QA D01-D03)', { skip: CHROME ? false : 'Google Chrome not found; set CHROME_PATH' }, () => {
  let t: TestApp;
  let chrome: ChildProcess;
  let page: Page;
  const profile = mkdtempSync(path.join(os.tmpdir(), 'iops-chrome-'));
  const ids: Record<string, number> = {};

  before(async () => {
    t = await startTestApp(createStubExtractor());
    for (const f of ['invoice_01.pdf', 'invoice_03.pdf', 'invoice_05.jpg', 'invoice_09.pdf', 'invoice_11.jpg'])
      ids[f] = (await upload(t.baseUrl, path.join(SAMPLES, f))).id;
    await t.app.pipeline.idle();

    chrome = spawn(
      CHROME!,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1400,1000',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    const browserUrl = await new Promise<string>((ok, fail) => {
      let err = '';
      chrome.stderr?.on('data', (c) => {
        err += String(c);
        const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) ok(m[1]);
      });
      chrome.on('exit', () => fail(new Error(`Chrome exited: ${err.slice(0, 300)}`)));
    });
    const port = new URL(browserUrl).port;
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as any[];
    page = await Page.open(targets.find((x) => x.type === 'page').webSocketDebuggerUrl);
  });

  after(async () => {
    page?.close();
    chrome?.kill();
    await new Promise((r) => setTimeout(r, 300));
    rmSync(profile, { recursive: true, force: true });
    await t?.close();
  });

  // Hash navigation can leave the previous invoice's form visible until the fetch completes.
  const rendered = (id: number) => `document.querySelector('.toolbar strong')?.textContent.startsWith('#${id} ')`;

  test('Connections keeps replay visible and exposes the model and accounting URL by keyboard', async () => {
    const label = 'OFFLINE REPLAY · recorded readings (no live AI)';
    const demo = await startTestApp({ ...createStubExtractor(), label });
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 760, mobile: false, deviceScaleFactor: 1 });
      await page.goto(demo.baseUrl, "document.querySelector('#setup dd')");
      const header = () => page.eval<string>("document.querySelector('header').innerText");
      assert.match(await header(), /Offline replay/);
      assert.doesNotMatch(await header(), /recorded readings|Accounting API|http:/);
      assert.equal(await page.eval("document.querySelector('#connections').getAttribute('aria-expanded')"), 'false');
      await page.eval("document.querySelector('.brand').focus()");
      await page.key('Tab');
      assert.equal(await page.eval('document.activeElement.id'), 'connections');
      assert.notEqual(await page.eval('getComputedStyle(document.activeElement).outlineStyle'), 'none');
      const contentTop = () => page.eval<number>("document.querySelector('main').getBoundingClientRect().top");
      const before = await contentTop();
      await page.key('Enter');
      assert.equal(await contentTop(), before, 'the dropdown must not push the page down');
      assert.equal(await page.eval("document.querySelector('#connections').getAttribute('aria-expanded')"), 'true');
      assert.ok((await header()).includes(label));
      assert.ok((await header()).includes(demo.apiUrl));
      assert.equal(await page.eval('document.documentElement.scrollWidth <= innerWidth'), true);
      await page.key('Escape');
      assert.equal(await page.eval('document.activeElement.id'), 'connections');
      assert.doesNotMatch(await header(), /http:/);
      await page.key('Enter');
      assert.ok((await header()).includes(demo.apiUrl));
      await page.eval("document.querySelector('main').click()");
      assert.equal(await page.eval("document.querySelector('#setup').hidden"), true);
      await page.key('Enter');
      assert.ok((await header()).includes(demo.apiUrl));
      await page.key('Tab');
      assert.doesNotMatch(await header(), /http:/);
      assert.match(await header(), /Offline replay/);
    } finally {
      await page.send('Emulation.clearDeviceMetricsOverride');
      await demo.close();
    }
  });

  test('The header distinguishes the test stub from a configured model and flags connection problems', async () => {
    await page.goto(t.baseUrl, "document.querySelector('#setup dd')");
    assert.match(await page.eval("document.querySelector('header').innerText"), /TEST STUB/);
    let problem: string | null = null;
    const other = await startTestApp({ ...createStubExtractor(), label: 'openai/example', missingConfiguration: () => problem });
    try {
      await page.goto(other.baseUrl, "document.querySelector('#setup dd')");
      assert.doesNotMatch(await page.eval("document.querySelector('header').innerText"), /openai|Offline replay|TEST STUB|http:/);
      problem = 'Check the model setting <b>example</b>';
      other.app.accounting.healthy = async () => false;
      await page.eval("location.hash = '#/'");
      await page.waitFor("document.querySelector('#notice').innerText.includes('Accounting unavailable')", 'accounting warning');
      assert.match(await page.eval("document.querySelector('header').innerText"), /Model setup needed/);
      await page.eval("document.querySelector('#connections').click()");
      const details = await page.eval<string>("document.querySelector('#setup').innerText");
      assert.ok(details.includes(problem));
      assert.ok(details.includes(other.apiUrl));
      assert.match(details, /Unreachable/);
    } finally {
      await other.close();
    }
  });

  test('D02: Tab reaches a link to each invoice; Enter opens its review; the focus is visible; row clicks still work', async () => {
    await page.goto(`${t.baseUrl}/#/`, "document.querySelectorAll('a.open').length === 5");
    let reached: { href: string; outline: string } | null = null;
    for (let i = 0; i < 30 && !reached; i++) {
      await page.key('Tab');
      reached = await page.eval(
        `(() => { const a = document.activeElement; return a && a.matches('a.open') ? { href: a.getAttribute('href'), outline: getComputedStyle(a).outlineStyle } : null; })()`,
      );
    }
    assert.ok(reached, 'Tab never reached an invoice link');
    assert.notEqual(reached.outline, 'none', 'the focused link shows a focus ring');
    await page.key('Enter');
    await page.waitFor(`location.hash === '${reached.href}' && document.getElementById('form')`, 'the review after Enter');

    // A click on the row (not the link) still opens the review.
    await page.goto(`${t.baseUrl}/#/`, "document.querySelectorAll('a.open').length === 5");
    await page.eval(`document.querySelector('tr.clickable[data-id="${ids['invoice_11.jpg']}"] td.reason').click()`);
    await page.waitFor(`location.hash === '#/doc/${ids['invoice_11.jpg']}'`, 'the review after a row click');
  });

  test('D03: no control without an accessible name, on the list and on a review with lines and tax rows', async () => {
    await page.goto(`${t.baseUrl}/#/`, "document.querySelectorAll('a.open').length === 5");
    assert.deepEqual(await page.unnamedControls(), [], 'list');
    const listNames = await page.eval(`[...document.querySelectorAll('input.pick')].map((i) => i.getAttribute('aria-label'))`);
    assert.ok(listNames.includes(`Select invoice #${ids['invoice_03.pdf']} invoice_03.pdf`), listNames.join());

    // Invoice 09 is held (editable) and has 3 lines and a tax row; 01 is ready.
    for (const id of [ids['invoice_09.pdf'], ids['invoice_01.pdf']]) {
      await page.goto(
        `${t.baseUrl}/#/doc/${id}`,
        `${rendered(id)} && document.querySelector('#lines tbody tr') && document.querySelector('#taxRows tbody tr')`,
      );
      assert.deepEqual(await page.unnamedControls(), [], `review #${id}`);
    }
    // Names follow the rows when a line is added and one removed.
    await page.eval(`document.getElementById('addLine').click()`);
    await page.eval(`document.querySelector('#lines tbody tr .removeLine').click()`);
    const names = await page.eval(
      `[...document.querySelectorAll('#lines tbody tr')].map((tr) => tr.querySelector('[name=amount]').getAttribute('aria-label'))`,
    );
    assert.deepEqual(
      names,
      names.map((_: string, i: number) => `Line ${i + 1}, amount`),
    );
    assert.deepEqual(await page.unnamedControls(), [], 'after adding and removing lines');
    assert.equal(await page.eval(`document.getElementById('f-invoiceNumber').labels[0].textContent`), 'Invoice no.');
  });

  test('D01: an unsaved edit disables registration until it is saved or undone', async () => {
    const id = ids['invoice_05.jpg'];
    await page.goto(`${t.baseUrl}/#/doc/${id}`, `${rendered(id)} && document.getElementById('f-invoiceNumber')`);
    const state = () =>
      page.eval(`({ disabled: document.getElementById('registerOne').disabled, note: !document.getElementById('unsaved').hidden })`);
    assert.deepEqual(await state(), { disabled: false, note: false }, 'a ready invoice can be registered');

    // Type one character at the end of the invoice number, without saving.
    await page.eval(
      `(() => { const f = document.getElementById('f-invoiceNumber'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); })()`,
    );
    await page.send('Input.insertText', { text: '9' });
    assert.deepEqual(await state(), { disabled: true, note: true }, 'registration blocked while the edit is unsaved');
    await page.eval(`document.getElementById('registerOne').click()`);
    assert.equal(await page.eval(`document.querySelector('#results .confirm')`), null, 'no confirmation opens');

    // Undo the edit: registration is possible again.
    await page.key('Backspace');
    assert.deepEqual(await state(), { disabled: false, note: false }, 'enabled again after the change is undone');

    // A confirmation opened first is closed by a later edit, and Cancel cannot re-enable the button.
    await page.eval(`document.getElementById('registerOne').click()`);
    await page.waitFor(`document.querySelector('#results .confirm')`, 'the confirmation');
    await page.eval(`document.getElementById('f-invoiceNumber').focus()`);
    await page.send('Input.insertText', { text: '9' });
    assert.equal(await page.eval(`document.querySelector('#results .confirm')`), null, 'the open confirmation was closed');
    assert.deepEqual(await state(), { disabled: true, note: true });

    // Nothing was registered: the server registers only the saved, checked version anyway.
    assert.equal((await getJson(`${t.baseUrl}/api/documents/${id}`)).registrations.length, 0);
    const records = (await (await fetch(`${t.apiUrl}/invoices`, { headers: { 'X-API-Key': 'demo-key-1234' } })).json()) as any;
    assert.equal(records.data.invoices.length, 0, 'the accounting API holds no record');
  });

  test('a list refresh still in flight when an invoice is opened does not replace the review', async () => {
    const id = ids['invoice_05.jpg'];
    await page.goto(`${t.baseUrl}/#/`, "document.querySelectorAll('a.open').length === 5");
    // Hold every request for the list, then start a list refresh (as the 2-second poll does).
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/documents', requestStage: 'Request' }] });
    try {
      await page.eval(`window.dispatchEvent(new HashChangeEvent('hashchange'))`);
      const end = Date.now() + 5000;
      while (!page.paused.length && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      assert.equal(page.paused.length, 1, 'the list request is held');
      // Open an invoice while the list request is still in flight.
      await page.eval(`location.hash = '#/doc/${id}'`);
      await page.waitFor(`document.getElementById('f-invoiceNumber')`, 'the review');
      // Now let the old list response arrive.
      const held = page.paused.splice(0);
      for (const r of held) await page.send('Fetch.continueRequest', { requestId: r.requestId });
      await new Promise((r) => setTimeout(r, 800));
    } finally {
      await page.send('Fetch.disable');
    }
    assert.equal(await page.eval('location.hash'), `#/doc/${id}`);
    assert.ok(await page.eval(`Boolean(document.getElementById('f-invoiceNumber'))`), 'the review is still shown');
    assert.equal(await page.eval(`document.querySelectorAll('a.open').length`), 0, 'the stale list did not replace it');
  });

  test('no script error, CSP violation or failed request in the console', () => {
    assert.deepEqual(
      page.console.filter((m) => !/favicon\.ico/.test(m)),
      [],
    );
  });
  test('11, 12, 22: the form preserves edits, focuses errors and fits a phone width', async () => {
    const id = ids['invoice_03.pdf'];
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, mobile: false, deviceScaleFactor: 1 });
    try {
      await page.goto(`${t.baseUrl}/#/`, "document.querySelector('a.open')");
      assert.equal(await page.eval('document.documentElement.scrollWidth<=innerWidth'), true);
      await page.goto(`${t.baseUrl}/#/doc/${id}`, "document.querySelector('#addTax')");
      assert.equal(await page.eval('document.documentElement.scrollWidth<=innerWidth'), true);
      await page.eval("document.querySelector('#addTax').click()");
      assert.equal(await page.eval("document.querySelectorAll('#taxRows tbody tr').length"), 3);
      await page.eval("document.querySelector('#taxRows tbody tr:last-child .removeTax').click()");
      assert.equal(await page.eval("document.querySelectorAll('#taxRows tbody tr').length"), 2);
      await page.eval("document.querySelector('#f-invoiceNumber').focus()");
      await page.send('Input.insertText', { text: '-TEST' });
      assert.equal(await page.eval("document.querySelector('#recheck').disabled"), true);
      await page.eval("document.querySelector('#save').click()");
      await page.waitFor("document.activeElement.matches('#results .error')", 'focused error');
      assert.equal(
        await page.eval(
          'document.activeElement.getBoundingClientRect().bottom > 0 && document.activeElement.getBoundingClientRect().top < innerHeight',
        ),
        true,
      );
      assert.match(await page.eval("document.querySelector('#f-invoiceNumber').value"), /-TEST/);
    } finally {
      await page.send('Emulation.clearDeviceMetricsOverride');
    }
  });
  test('13: cancelling registration resumes polling, with the selection preserved', async () => {
    const stub = createStubExtractor();
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let wait = false;
    const other = await startTestApp({
      ...stub,
      async extract(input) {
        if (wait) await gate;
        return stub.extract(input);
      },
    });
    try {
      await upload(other.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await other.app.pipeline.idle();
      wait = true;
      await upload(other.baseUrl, path.join(SAMPLES, 'invoice_11.jpg'));
      await page.goto(`${other.baseUrl}/#/`, "document.querySelector('.s-processing') && document.querySelector('input.pick')");
      await page.eval(
        "document.getElementById('selectReady').click();document.getElementById('register').click();document.getElementById('cancelRegister').click()",
      );
      unblock();
      await other.app.pipeline.idle();
      await page.waitFor("document.querySelectorAll('tr .s-ready').length===2", 'queue refresh after Cancel', 6000);
      assert.equal(await page.eval("document.querySelectorAll('input.pick:checked').length"), 1);
    } finally {
      unblock();
      await other.close();
    }
  });
  test('24: a successful retry identifies old failed output as historical', async () => {
    const stub = createStubExtractor();
    let first = true;
    const other = await startTestApp({
      ...stub,
      async extract(input) {
        const call = await stub.extract(input);
        if (!first) return call;
        first = false;
        return { ...call, output: {}, rawText: '{}' };
      },
    });
    try {
      const { id } = await upload(other.baseUrl, path.join(SAMPLES, 'invoice_11.jpg'));
      await other.app.pipeline.idle();
      other.app.pipeline.retry(id);
      await other.app.pipeline.idle();
      await page.goto(`${other.baseUrl}/#/doc/${id}`, "document.querySelector('#form') && document.querySelector('.toolbar .s-ready')");
      assert.match(await page.eval('document.body.innerText'), /Earlier failed reading/);
    } finally {
      await other.close();
    }
  });

  test('23: supplier choices update on recheck after an empty partner response', async () => {
    const other = await startTestApp(createStubExtractor());
    try {
      const { id } = await upload(other.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await other.app.pipeline.idle();
      const partners = other.app.accounting.partners.bind(other.app.accounting);
      other.app.accounting.partners = async () => [];
      await page.goto(
        `${other.baseUrl}/#/doc/${id}`,
        "document.querySelector('#recheck') && document.querySelectorAll('#f-partnerCode option').length===1",
      );
      other.app.accounting.partners = partners;
      await page.eval("document.getElementById('recheck').click()");
      await page.waitFor("document.querySelectorAll('#f-partnerCode option').length>1", 'supplier master refresh', 3000);
    } finally {
      await other.close();
    }
  });
  test('A poll keeps only unchanged selections and confirmation shows the saved dates', async () => {
    const stub = createStubExtractor();
    let unblock!: () => void;
    const gate = new Promise<void>((r) => {
      unblock = r;
    });
    let wait = false;
    const s = await startTestApp({
      ...stub,
      async extract(input) {
        if (wait) await gate;
        return stub.extract(input);
      },
    });
    try {
      const url = (id: number) => `${s.baseUrl}/api/documents/${id}`;
      const edit = async (id: number, date?: string) => {
        const { draft } = await getJson(url(id));
        if (date) draft.dueDate.value = date;
        else draft.lines[0].description += ' (reviewed)';
        const res = await postJson(`${url(id)}/review`, { draft, reason: 'Checked the original', acknowledge: [], partnerCode: null });
        assert.equal(res.body.status, 'ready');
      };
      await upload(s.baseUrl, 'test-inputs/outside-layout-01.png');
      for (const file of ['invoice_05.jpg', 'invoice_11.jpg']) await upload(s.baseUrl, path.join(SAMPLES, file));
      await s.app.pipeline.idle();
      wait = true;
      await upload(s.baseUrl, path.join(SAMPLES, 'invoice_01.pdf'));
      await page.goto(
        `${s.baseUrl}/#/`,
        "document.querySelectorAll('tr .s-ready').length===3 && document.querySelector('tr .s-processing')",
      );
      const click = (id: string) => page.eval(`document.getElementById('${id}').click()`);
      const picks = () => page.eval("[...document.querySelectorAll('input.pick:checked')].map(i=>Number(i.value))");
      await click('selectReady');
      await edit(1, '2026-04-03');
      await edit(2);
      unblock();
      await s.app.pipeline.idle();
      await page.waitFor("document.querySelectorAll('tr .s-ready').length===4", 'refreshed rows', 6000);
      assert.deepEqual(await picks(), [3]);
      assert.match(await page.eval('document.body.innerText'), /select.*again/i);
      await click('register');
      await page.eval('document.querySelector(\'input.pick[value="1"]\').click()');
      await page.waitFor("!document.querySelector('.confirm')", 'stale dialog removed');
      assert.equal((await s.app.accounting.invoices()).length, 0);
      await click('register');
      const dialog = await page.eval("document.querySelector('.confirm').innerText");
      for (const value of ['2026-03-02', '2026-04-03', '2026-02-05', '2026-03-31', 'original']) assert.ok(dialog.includes(value), dialog);
      await edit(3);
      await click('confirmRegister');
      await page.waitFor("document.querySelector('tr .s-registered')", 'one confirmed record');
      const rows = await s.app.accounting.invoices();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].due_date, '2026-04-03');
      assert.equal(s.app.store.registrations(3).length, 0);
      await page.goto(`${s.baseUrl}/#/doc/2`, "document.querySelector('#registerOne:not(:disabled)')");
      await click('registerOne');
      const single = await page.eval("document.querySelector('.confirm').innerText");
      assert.ok(single.includes('2026-01-20') && single.includes('2026-02-28'));
      await click('cancelRegister');
      assert.equal((await s.app.accounting.invoices()).length, 1);
    } finally {
      unblock();
      await s.close();
    }
  });
  test('The batch result shows a differing receipt beside its ID and leaves both postings final', async () => {
    const s = await startTestApp(createStubExtractor());
    try {
      await upload(s.baseUrl, 'test-inputs/outside-layout-01.png');
      await upload(s.baseUrl, path.join(SAMPLES, 'invoice_11.jpg'));
      await s.app.pipeline.idle();
      const real = s.app.accounting.register.bind(s.app.accounting);
      let calls = 0;
      s.app.accounting.register = async (payload) => {
        const reply = await real(payload);
        if (++calls === 1 && reply.answered && reply.body.data) {
          reply.body.data.total_amount = payload.total_amount + 1;
          reply.body.data.due_date = '<b>changed</b>';
        }
        return reply;
      };
      await page.goto(`${s.baseUrl}/#/`, "document.querySelectorAll('tr .s-ready').length===2");
      await page.eval(
        "document.querySelector('#selectReady').click();document.querySelector('#register').click();document.querySelector('#confirmRegister').click()",
      );
      await page.waitFor("document.querySelectorAll('tr .s-registered').length===2", 'batch registered');
      const text = await page.eval("document.querySelector('#results').innerText");
      assert.match(text, /#1: registered.*ACC-0001.*total_amount: sent 111474, stored 111475/);
      assert.match(text, /due_date.*<b>changed<\/b>/);
      assert.match(text, /check.*accounting/i);
      assert.equal(await page.eval("document.querySelectorAll('#results b').length"), 0);
      assert.match(text, /#2: registered.*ACC-0002\./);
      assert.equal(calls, 2);
      assert.equal((await s.app.accounting.invoices()).length, 2);
    } finally {
      await s.close();
    }
  });
  test('An operator can approve a missing unit on a priced line with a reason', async () => {
    const stub = createStubExtractor();
    const s = await startTestApp({
      ...stub,
      async extract(input) {
        const call = await stub.extract(input);
        (call.output as { lines: { unit: string | null }[] }).lines[1].unit = null;
        return { ...call, rawText: JSON.stringify(call.output) };
      },
    });
    try {
      await upload(s.baseUrl, 'test-inputs/outside-layout-01.png');
      await s.app.pipeline.idle();
      await page.goto(`${s.baseUrl}/#/doc/1`, "document.querySelector('#registerOne')");
      assert.equal(await page.eval("document.querySelector('#registerOne').disabled"), true);
      assert.match(await page.eval("document.querySelector('input[value=units]').parentElement.innerText"), /式/);
      await page.eval(
        "document.querySelector('input[value=units]').click();document.querySelector('#f-reason').value='Confirmed this is a lump sum with the reviewer';document.querySelector('#save').click()",
      );
      await page.waitFor("document.querySelector('.toolbar .s-ready')", 'reasoned unit decision');
      assert.equal((await s.app.accounting.invoices()).length, 0);
    } finally {
      await s.close();
    }
  });

  test('the keyless demo stays labelled with Connections closed', async () => {
    const demo = await startTestApp({ ...createStubExtractor(), label: 'DEMO · Fixed sample readings · No AI calls or charges' });
    try {
      await page.goto(demo.baseUrl, "document.querySelector('#setup dd')");
      assert.equal(await page.eval("document.querySelector('#setup').hidden"), true);
      assert.match(await page.eval("document.querySelector('header').innerText"), /DEMO · Fixed sample readings/);
      await page.eval("document.querySelector('#connections').click()");
      assert.match(await page.eval("document.querySelector('#setup').innerText"), /No AI calls or charges/);
    } finally {
      await demo.close();
    }
  });
});
