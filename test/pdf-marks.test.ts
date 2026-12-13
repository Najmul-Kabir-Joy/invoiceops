// Marks added to a PDF in a viewer (annotations) are read at intake from the file and held for a
// person. Readings come from the test stub (hand-written), not a model.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { readPdf } from '../src/pdf.ts';
import { confirmSelection, getJson, postJson, ROOT, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const ANNOTATED = path.join(ROOT, 'test-inputs', 'annotated-01.pdf');
const reading01 = () => structuredClone(loadFixtures().get(sha(readFileSync(path.join(SAMPLES, 'invoice_01.pdf'))))!.output);

/** invoice_01.pdf with only a web link and a pop-up added, as an incremental update. */
function linkOnlyPdf(): Buffer {
  const base = readFileSync(path.join(SAMPLES, 'invoice_01.pdf'));
  const text = base.toString('latin1');
  const prev = Number([...text.matchAll(/startxref\s+(\d+)/g)].at(-1)![1]);
  const page = text.match(/4 0 obj\n(<<[\s\S]*?>>)\nendobj/)![1];
  const objects: Record<number, string> = {
    4: `${page.slice(0, -2).trimEnd()} /Annots [9 0 R 10 0 R] >>`,
    9: '<< /Type /Annot /Subtype /Link /Rect [45 470 240 480] /Border [0 0 0] /A << /S /URI /URI (https://example.com/pay) >> >>',
    10: '<< /Type /Annot /Subtype /Popup /Rect [300 600 500 700] /Open false >>',
  };
  let out = text.endsWith('\n') ? text : `${text}\n`;
  const offsets: Record<number, number> = {};
  for (const [n, body] of Object.entries(objects)) {
    offsets[Number(n)] = out.length;
    out += `${n} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  const entry = (n: number) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  out += `xref\n0 1\n0000000000 65535 f \n4 1\n${entry(4)}9 2\n${entry(9)}${entry(10)}`;
  out += `trailer\n<< /Size 11 /Root 5 0 R /Info 6 0 R /Prev ${prev} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('marks added to a PDF in a viewer', () => {
  test('are read from the file at intake, with kind and text; links and pop-ups are ignored', async () => {
    const annotated = await readPdf(readFileSync(ANNOTATED));
    assert.ok(annotated.ok);
    assert.deepEqual(annotated.ok && annotated.marks, [
      { page: 1, kind: 'typed comment', text: '支払期日 3/15 に変更' },
      { page: 1, kind: 'drawing', text: '' },
      { page: 1, kind: 'sticky note', text: '至急' },
    ]);
    const linkOnly = await readPdf(linkOnlyPdf());
    assert.deepEqual(linkOnly.ok && linkOnly.marks, []);
    for (const f of ['invoice_01.pdf', 'invoice_02.pdf', 'invoice_03.pdf', 'invoice_09.pdf']) {
      const r = await readPdf(readFileSync(path.join(SAMPLES, f)));
      assert.deepEqual(r.ok && r.marks, [], f);
    }
  });

  describe('through the app', () => {
    let t: TestApp;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-marks-'));
    const linkOnlyFile = path.join(dir, 'link-only-01.pdf');

    before(async () => {
      const overrides = new Map<string, Fixture>();
      const annotated = readFileSync(ANNOTATED);
      overrides.set(sha(annotated), { sha256: sha(annotated), output: reading01() });
      const linkOnly = linkOnlyPdf();
      writeFileSync(linkOnlyFile, linkOnly);
      overrides.set(sha(linkOnly), { sha256: sha(linkOnly), output: { ...reading01(), invoice_number: 'LINK-ONLY-1', total: '334,400' } });
      t = await startTestApp(createStubExtractor({ overrides }));
    });
    after(async () => {
      await t.close();
    });

    test('an annotated PDF is held with each mark listed; a reason is required to clear it; then it registers', async () => {
      const { id } = await upload(t.baseUrl, ANNOTATED);
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      assert.equal(d.kind, 'text_pdf');
      assert.equal(d.status, 'held');
      assert.equal(d.pdfMarks.length, 3);
      const issue = d.issues.find((i: any) => i.code === 'PDF_MARKS');
      assert.equal(issue.clearWith, 'pdfMarks');
      assert.match(issue.message, /typed comment "支払期日 3\/15 に変更"/);
      assert.match(issue.message, /drawing/);
      assert.match(issue.message, /sticky note "至急"/);

      const refused = await postJson(`${t.baseUrl}/api/documents/${id}/review`, {
        draft: d.draft,
        reason: '',
        acknowledge: ['pdfMarks'],
        partnerCode: null,
      });
      assert.equal(refused.status, 400);
      assert.match(refused.body.error, /reason is required.*cleared:pdfMarks/);

      const ok = await postJson(`${t.baseUrl}/api/documents/${id}/review`, {
        draft: d.draft,
        reason: 'Test: the supplier confirmed the due date stays 2026-02-28; the marks are our own notes.',
        acknowledge: ['pdfMarks'],
        partnerCode: null,
      });
      assert.equal(ok.body.status, 'ready', ok.body.reason);
      assert.ok(ok.body.issues.some((i: any) => i.code === 'PDF_MARKS_REVIEWED'));
      assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'registered');
    });

    test('a PDF whose only annotations are a link and a pop-up is not held for marks', async () => {
      const { id } = await upload(t.baseUrl, linkOnlyFile);
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      assert.deepEqual(d.pdfMarks, []);
      assert.ok(!d.issues.some((i: any) => i.code === 'PDF_MARKS'), JSON.stringify(d.issues));
    });

    test('scans and images carry no marks', async () => {
      for (const f of ['invoice_05.jpg', 'invoice_09.pdf']) {
        const { id } = await upload(t.baseUrl, path.join(SAMPLES, f));
        await t.app.pipeline.idle();
        const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
        assert.deepEqual(d.pdfMarks, [], f);
        assert.ok(!d.issues.some((i: any) => i.code === 'PDF_MARKS'), f);
      }
    });
  });
});
