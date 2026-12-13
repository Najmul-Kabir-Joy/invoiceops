// End to end with the test stub in place of the model and the real accounting API.
// These results come from hand-written readings: they test the app's logic, not the model.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { confirmSelection, getJson, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

describe('one invoice end to end (stage 1)', () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp(createStubExtractor());
  });
  after(async () => {
    await t.close();
  });

  test('a text PDF is read, checked, registered and gets an accounting ID', async () => {
    const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_01.pdf'));
    await t.app.pipeline.idle();
    const doc = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.equal(doc.status, 'ready', doc.reason);
    assert.equal(doc.kind, 'text_pdf');
    assert.equal(doc.partnerCode, 'P-1001');

    const { body } = await confirmSelection(t.baseUrl, [id]);
    assert.equal(body[0].outcome, 'registered', body[0].message);
    assert.match(body[0].accountingId, /^ACC-\d{4}$/);

    const after = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.equal(after.status, 'registered');
    assert.equal(after.registrations.length, 1);
    assert.deepEqual(after.registrations[0].comparison, []);
  });
});
