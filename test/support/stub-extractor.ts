// TEST ONLY. A stand-in for the model that returns hand-written readings from
// test/fixtures/model-output, looked up by the file's SHA-256. It is wired in only from test
// code; the app's entry point (src/main.ts) always uses the real model adapter.
// Its output is not a model result and must never be presented as one.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type DocumentInput, ExtractionError, type Extractor, type FieldQuery, type ModelCall } from '../../src/extraction/extractor.ts';

export const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'model-output');

interface Fixture {
  sha256: string;
  output: any;
  /** Optional: a different reading to answer second looks from (used to simulate a misread). */
  rereadFrom?: any;
}

export function loadFixtures(dir = FIXTURES_DIR): Map<string, Fixture> {
  const map = new Map<string, Fixture>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const fixture = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Fixture;
    map.set(fixture.sha256, fixture);
  }
  return map;
}

export type { Fixture };

export interface StubOptions {
  /** Extra fixtures (e.g. a deliberately altered reading), keyed by SHA-256. */
  overrides?: Map<string, Fixture>;
  /** Counts calls, so tests can assert how often the "model" was asked. */
  calls?: { extract: number; reread: number };
}

export function createStubExtractor(options: StubOptions = {}): Extractor {
  const fixtures = loadFixtures();
  for (const [sha, f] of options.overrides ?? []) fixtures.set(sha, f);
  const find = (doc: DocumentInput) => {
    const sha = createHash('sha256').update(doc.bytes).digest('hex');
    const fixture = fixtures.get(sha);
    if (!fixture) throw new ExtractionError('Test stub: no hand-written reading exists for this file.');
    return fixture;
  };
  const result = (output: unknown): ModelCall => ({
    output,
    rawText: JSON.stringify(output),
    model: 'test-stub',
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
  });

  return {
    label: 'TEST STUB (hand-written readings, not a model)',
    missingConfiguration: () => null,
    async extract(doc) {
      if (options.calls) options.calls.extract++;
      return result(structuredClone(find(doc).output));
    },
    async reread(doc, fields: FieldQuery[]) {
      if (options.calls) options.calls.reread++;
      const fixture = find(doc);
      // Without a scripted second reading, the stub reads the same values again.
      const source = fixture.rereadFrom ?? fixture.output;
      const readings = fields.map((f) => ({ field: f.field, printed: lookup(source, f.field), clear: true }));
      return result({ readings });
    },
  };
}

function lookup(obj: any, field: string): string | null {
  const keys = field.split('.').flatMap((part) => {
    const m = part.match(/^(\w+)\[(\d+)\]$/);
    return m ? [m[1], Number(m[2])] : [part];
  });
  let cur = obj;
  for (const k of keys) cur = cur?.[k];
  return cur ?? null;
}
