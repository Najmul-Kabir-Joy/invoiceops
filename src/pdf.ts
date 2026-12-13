// Reads a PDF's page count and its own text layer with pdf.js (pure JavaScript).
// The character maps shipped with pdf.js are needed for Japanese PDFs that use a predefined
// CMap such as UniJIS-UCS2-H; without them the Japanese text comes back empty.

import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

/** A mark added to a PDF page in a viewer (an annotation), read from the file, not by the model. */
export interface PdfMark {
  page: number;
  kind: string;
  text: string;
}

export type PdfReadResult = { ok: true; pages: number; text: string; marks: PdfMark[] } | { ok: false; reason: string };

// Plain names for annotation kinds. Link (web and email links, common on computer-made invoices)
// and Popup (the box that shows a sticky note's text) are not marks on the document and are ignored.
const IGNORED_ANNOTATIONS = new Set(['Link', 'Popup']);
const MARK_KINDS: Record<string, string> = {
  FreeText: 'typed comment',
  Text: 'sticky note',
  Ink: 'drawing',
  Stamp: 'stamp',
  Highlight: 'highlight',
  StrikeOut: 'strike-out',
  Underline: 'underline',
  Squiggly: 'wavy underline',
  Square: 'drawn box',
  Circle: 'drawn circle',
  Line: 'drawn line',
  Polygon: 'drawn shape',
  PolyLine: 'drawn line',
  Caret: 'insertion mark',
  Widget: 'form field',
  FileAttachment: 'attached file',
  Redact: 'redaction',
  Sound: 'sound',
  Watermark: 'watermark',
};

export async function readPdf(bytes: Buffer, maxPages = Infinity): Promise<PdfReadResult> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: path.join(pdfjsRoot, 'cmaps') + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep,
    verbosity: VerbosityLevel.ERRORS,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    await task.destroy();
    const name = (error as { name?: string })?.name;
    if (name === 'PasswordException') return { ok: false, reason: 'The PDF is password-protected.' };
    return { ok: false, reason: 'The PDF could not be opened (damaged or not a real PDF).' };
  }
  try {
    if (doc.numPages > maxPages) return { ok: false, reason: `PDF has ${doc.numPages} pages; the limit is ${maxPages}.` };
    const pages: string[] = [];
    const marks: PdfMark[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      // List detected marks independently of the provider's rendering and transcription.
      for (const a of await page.getAnnotations()) {
        if (IGNORED_ANNOTATIONS.has(a.subtype)) continue;
        const name = a.subtype === 'Stamp' && typeof a.name === 'string' ? a.name : '';
        const text = [a.contentsObj?.str, a.fieldValue, name].filter((t) => typeof t === 'string' && t.trim()).join(' / ');
        marks.push({ page: n, kind: MARK_KINDS[a.subtype] ?? `annotation (${a.subtype})`, text });
      }
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join('');
      pages.push(`--- page ${n} ---\n${text.trim()}`);
    }
    return { ok: true, pages: doc.numPages, text: pages.join('\n'), marks };
  } finally {
    await task.destroy();
  }
}

/**
 * Decides from the PDF alone, before any model output exists, whether its embedded text is the
 * document's own text (a "text PDF") or something else on a scan, such as a copier's header.
 * Using the model's reading for this would let a bad misread switch off the check that is meant
 * to catch it, so only properties of the file are used. Each page is judged on its own (a scan
 * with the same header on every page must not add up to "enough text"); the PDF is a text PDF
 * when at least one page by itself has:
 *  - at least 3 amounts written with thousands commas (counted with spaces removed, so
 *    letter-spaced digits still count), or
 *  - at least 200 visible characters (for invoices that print amounts without commas).
 * A copier's header has a few dozen characters and no such amounts.
 * Replacement or private-use characters mean the fonts map to garbage; such text is not used.
 */
export function classifyTextLayer(text: string): { isText: boolean; reason: string } {
  // readPdf separates pages with "--- page N ---" lines.
  const pages = text
    .split(/--- page \d+ ---/)
    .map((p) => p.replace(/\s+/g, ''))
    .filter((p, _i, all) => p.length || all.length === 1);
  const visible = pages.join('');
  if (/[\uFFFD\uE000-\uF8FF]/.test(visible)) {
    return {
      isText: false,
      reason: 'The PDF has embedded text, but its characters do not map to readable text, so it is treated as a scan.',
    };
  }
  if (!visible.length) return { isText: false, reason: 'The PDF has no embedded text, so it is read as a scan.' };
  const perPage = pages.map((p) => ({ chars: p.length, amounts: (p.normalize('NFKC').match(/\d{1,3}(,\d{3})+/g) ?? []).length }));
  const best = perPage.findIndex((p) => p.amounts >= 3 || p.chars >= 200);
  if (best >= 0) {
    const p = perPage[best];
    return {
      isText: true,
      reason: `The PDF has its own text (page ${best + 1}: ${p.chars} visible characters and ${p.amounts} comma-grouped amounts), so every key value read from the page must appear in it.`,
    };
  }
  const most = Math.max(...perPage.map((p) => p.chars));
  return {
    isText: false,
    reason: `The PDF has only a little embedded text (at most ${most} visible characters on a page and no page with 3 comma-grouped amounts), such as a copier's header, so it is treated as a scan and its text is not used.`,
  };
}
