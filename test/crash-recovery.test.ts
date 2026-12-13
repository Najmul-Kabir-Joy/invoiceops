// Crash boundaries of a registration (principal review B1). A "crash" is simulated by an
// accounting client that throws at the chosen point, which leaves the database exactly as a
// process killed there would; the "restart" is a new app on the same data folder. Each case must
// end with at most one accounting record and a correct final status, and nothing is sent again.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { AccountingClient, InvoicePayload } from '../src/accounting.ts';
import { type App, createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { Registrar } from '../src/registration.ts';
import { getJson, SAMPLES, startMockApi, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

class Crash extends Error {}

describe('a crash at each point of a registration, then a restart', () => {
  let mock: { url: string; stop: () => void };
  before(async () => {
    mock = await startMockApi();
  });
  after(() => mock.stop());

  /** One app on its own data folder, restartable; the accounting mock is shared but emptied per case. */
  async function setup() {
    await fetch(`${mock.url}/invoices`, { method: 'DELETE', headers: { 'X-API-Key': 'demo-key-1234' } });
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'iops-crash-'));
    let app!: App;
    let baseUrl = '';
    const start = async () => {
      app = createApp(loadConfig({ ACCOUNTING_API_URL: mock.url, DATA_DIR: dataDir, WORKERS: '1' }), createStubExtractor());
      await new Promise<void>((ok) => app.server.listen(0, '127.0.0.1', () => ok()));
      baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      await app.pipeline.idle();
    };
    const stop = async () => {
      await app.pipeline.idle();
      await new Promise<void>((ok) => app.server.close(() => ok()));
      app.store.close();
    };
    await start();
    const { id } = await upload(baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
    await app.pipeline.idle();
    assert.equal((await getJson(`${baseUrl}/api/documents/${id}`)).status, 'ready');
    return {
      id,
      app: () => app,
      doc: () => getJson(`${baseUrl}/api/documents/${id}`),
      restart: async () => {
        await stop();
        await start();
      },
      register: async () =>
        fetch(`${baseUrl}/api/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-InvoiceOps-Request': '1' },
          body: JSON.stringify({ ids: [id], revisions: { [id]: (await getJson(`${baseUrl}/api/documents/${id}`)).revision } }),
        }).then((r) => r.json()),
      /** A registrar whose accounting client crashes before or after the real POST. */
      crashingRegistrar: (when: 'before POST' | 'after reply') => {
        const real = app.accounting;
        const client = {
          register: async (payload: InvoicePayload) => {
            if (when === 'before POST') throw new Crash();
            await real.register(payload);
            throw new Crash();
          },
        } as unknown as AccountingClient;
        return new Registrar(app.store, app.pipeline, client);
      },
      cleanup: async () => {
        await stop();
        rmSync(dataDir, { recursive: true, force: true });
      },
    };
  }
  const records = async () =>
    ((await (await fetch(`${mock.url}/invoices`, { headers: { 'X-API-Key': 'demo-key-1234' } })).json()) as any).data.invoices.length;

  test('before the POST (attempt pending, nothing sent): registration unknown after restart, never resent', async () => {
    const s = await setup();
    try {
      await assert.rejects(s.crashingRegistrar('before POST').registerOne(s.id, (await s.doc()).revision), Crash);
      await s.restart();
      const d = await s.doc();
      assert.equal(d.status, 'registration_unknown');
      assert.equal(await records(), 0);
      assert.equal((await s.register())[0].outcome, 'skipped', 'not sent again');
      assert.equal(await records(), 0);
    } finally {
      await s.cleanup();
    }
  });

  test('after the reply, before the commit (stored in accounting, attempt pending): registration unknown, one record, never resent', async () => {
    const s = await setup();
    try {
      await assert.rejects(s.crashingRegistrar('after reply').registerOne(s.id, (await s.doc()).revision), Crash);
      assert.equal(await records(), 1);
      await s.restart();
      assert.equal((await s.doc()).status, 'registration_unknown');
      assert.equal((await s.register())[0].outcome, 'skipped', 'not sent again');
      assert.equal(await records(), 1);
    } finally {
      await s.cleanup();
    }
  });

  test('after the commit: registered with its accounting ID, one record, never resent', async () => {
    const s = await setup();
    try {
      const [r] = await s.register();
      assert.equal(r.outcome, 'registered');
      await s.restart();
      const d = await s.doc();
      assert.equal(d.status, 'registered');
      assert.equal(d.accountingId, r.accountingId);
      assert.equal((await s.register())[0].outcome, 'skipped');
      assert.equal(await records(), 1);
    } finally {
      await s.cleanup();
    }
  });

  test("the reviewer's probe: a successful attempt with the document left 'processing' comes back registered, not ready", async () => {
    // The state a crash between the two writes left before the fix (and any database written by
    // that version): the attempt says registered, the document still says processing.
    const s = await setup();
    try {
      const [r] = await s.register();
      assert.equal(r.outcome, 'registered');
      s.app()
        .store.db.prepare("UPDATE documents SET status = 'processing', reason = 'sending', accounting_id = NULL WHERE id = ?")
        .run(s.id);
      await s.restart();
      const d = await s.doc();
      assert.equal(d.status, 'registered', d.reason);
      assert.equal(d.accountingId, r.accountingId);
      assert.equal((await s.register())[0].outcome, 'skipped', 'not sent again');
      assert.equal(await records(), 1);
    } finally {
      await s.cleanup();
    }
  });

  test("the reviewer's probe with the accounting list empty (a restarted mock): still registered, nothing resent", async () => {
    // Without the recovery rule, nothing else would stop it: the duplicate guard finds no record,
    // so the document would come back ready and could be sent a second time.
    const s = await setup();
    try {
      const [r] = await s.register();
      assert.equal(r.outcome, 'registered');
      s.app()
        .store.db.prepare("UPDATE documents SET status = 'processing', reason = 'sending', accounting_id = NULL WHERE id = ?")
        .run(s.id);
      await fetch(`${mock.url}/invoices`, { method: 'DELETE', headers: { 'X-API-Key': 'demo-key-1234' } });
      await s.restart();
      assert.equal((await s.doc()).status, 'registered');
      assert.equal((await s.register())[0].outcome, 'skipped');
      assert.equal(await records(), 0, 'not sent again');
    } finally {
      await s.cleanup();
    }
  });

  test('the attempt and the document status are written in one transaction', async () => {
    const s = await setup();
    try {
      // If the document update fails, the attempt's outcome is rolled back with it.
      const store = s.app().store;
      const { payload } = await s.app().pipeline.evaluate(s.id, { persist: false });
      assert.ok(payload);
      const regId = store.startRegistration(s.id, 1, payload);
      assert.ok(typeof regId === 'number');
      const original = store.updateDocument.bind(store);
      store.updateDocument = () => {
        throw new Crash();
      };
      try {
        assert.throws(
          () =>
            store.completeRegistration(
              regId,
              { outcome: 'registered', http_status: 201, response: '{}', accounting_id: 'ACC-X', error_code: null, comparison: '[]' },
              { id: s.id, status: 'registered', reason: 'x', issues: [], accountingId: 'ACC-X' },
            ),
          Crash,
        );
      } finally {
        store.updateDocument = original;
      }
      assert.equal(store.registrations(s.id).find((x) => x.id === regId)?.outcome, 'pending', 'rolled back');
      assert.equal((await s.doc()).status, 'ready', 'document unchanged');
    } finally {
      await s.cleanup();
    }
  });
});
