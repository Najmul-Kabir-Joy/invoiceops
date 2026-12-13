// Principal review M3: the model's page_count_seen is compared with the intake count for PDFs and images.
// (B1 is in test/crash-recovery.test.ts, M1 in test/units.test.ts.)

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { confirmSelection, getJson, postJson, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const fixtures = loadFixtures();
const readingOf = (f: string) => structuredClone(fixtures.get(sha(readFileSync(path.join(SAMPLES, f))))!.output);
const holdsOf = (d: any) => d.issues.filter((i: any) => i.severity !== 'info').map((i: any) => i.code);

describe('M3: the reported count must match the PDF or single image', () => {
  let t: TestApp;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-m3-'));
  const overrides = new Map<string, Fixture>();
  const variant = (sample: string, tag: string, output: any) => {
    const bytes = Buffer.concat([readFileSync(path.join(SAMPLES, sample)), Buffer.from(`\n%${tag}\n`)]);
    const file = path.join(dir, `${tag}${path.extname(sample)}`);
    writeFileSync(file, bytes);
    overrides.set(sha(bytes), { sha256: sha(bytes), output });
    return file;
  };
  let onePage: string;
  let morePages: string;
  let image: string;
  before(async () => {
    // Sample 02 has 2 pages; the stub says the model read 1. Everything else as read normally
    // (the printed invoice numbers are kept, so the PDF-text check still passes).
    onePage = variant('invoice_02.pdf', 'one-page', { ...readingOf('invoice_02.pdf'), page_count_seen: 1 });
    morePages = variant('invoice_01.pdf', 'more-pages', { ...readingOf('invoice_01.pdf'), page_count_seen: 3 });
    image = variant('invoice_05.jpg', 'image', { ...readingOf('invoice_05.jpg'), invoice_number: 'M3-C', page_count_seen: 0 });
    t = await startTestApp(createStubExtractor({ overrides }));
  });
  after(async () => {
    await t.close();
  });
  const run = async (file: string) => {
    const { id } = await upload(t.baseUrl, file, path.basename(file));
    await t.app.pipeline.idle();
    return getJson(`${t.baseUrl}/api/documents/${id}`);
  };

  test('sample 02 (2 pages) with the model reporting 1: held PAGES_NOT_READ with a plain message, not registrable', async () => {
    const d = await run(onePage);
    assert.equal(d.pages, 2);
    assert.equal(d.status, 'held');
    const issue = d.issues.find((i: any) => i.code === 'PAGES_NOT_READ');
    assert.equal(
      issue.message,
      'The PDF has 2 pages, but the model reported reading 1. Lines or totals on the other pages may be missing: check every page against the fields and lines.',
    );
    assert.deepEqual(holdsOf(d), ['PAGES_NOT_READ'], 'nothing else is wrong: the arithmetic alone would not have noticed');
    const r = await confirmSelection(t.baseUrl, [d.id]);
    assert.equal(r.body[0].outcome, 'skipped');

    // A person who has checked every page clears it with a reason.
    const cleared = await postJson(`${t.baseUrl}/api/documents/${d.id}/review`, {
      draft: d.draft,
      reason: 'Checked both pages: all 26 lines are in the draft.',
      acknowledge: ['pages'],
      partnerCode: null,
    });
    assert.equal(cleared.body.status, 'ready', cleared.body.reason);
    assert.ok(cleared.body.issues.some((i: any) => i.code === 'PAGES_REVIEWED'));
  });

  test('the normal reading of sample 02 (2 of 2 pages) is not held for pages', async () => {
    // Its own app, so it is not a duplicate of the variant above.
    const own = await startTestApp(createStubExtractor());
    try {
      const { id } = await upload(own.baseUrl, path.join(SAMPLES, 'invoice_02.pdf'));
      await own.app.pipeline.idle();
      const d = await getJson(`${own.baseUrl}/api/documents/${id}`);
      assert.equal(d.pages, 2);
      assert.ok(!holdsOf(d).includes('PAGES_NOT_READ'));
      assert.equal(d.status, 'ready');
    } finally {
      await own.close();
    }
  });

  test('an overreported PDF and an image reported as zero pages both need explicit review', async () => {
    assert.ok(holdsOf(await run(morePages)).includes('PAGES_NOT_READ'));
    assert.ok(holdsOf(await run(image)).includes('PAGES_NOT_READ'));
  });
});
