// The one interface between the app and a model provider. The app depends only on this file;
// a provider adapter (src/extraction/openai.ts) implements it. Changing provider means
// writing another adapter, nothing else.

/** The document as it is sent to the model. Chosen from the file's bytes, never its name. */
export type DocumentInput =
  | { kind: 'image'; mediaType: 'image/jpeg' | 'image/png'; bytes: Buffer }
  // textLayer is the PDF's own text, read by this app and checked to contain Japanese text,
  // sent alongside the PDF so the model does not depend on how the PDF's fonts render.
  | { kind: 'pdf'; bytes: Buffer; textLayer: string | null };

export interface ModelCall {
  /** Parsed JSON from the model. Not yet validated; the caller validates it. */
  output: unknown;
  /** The raw text returned, stored untouched. */
  rawText: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface FieldQuery {
  /** Field path, e.g. "lines[1].amount". */
  field: string;
  /** Where to look, in words, e.g. "amount on line 2 (精密部品B-220)". The first reading is not sent. */
  where: string;
}

export interface Extractor {
  /** Provider and model, for display and records, e.g. "openai/gpt-6-luna". */
  readonly label: string;
  /** null when ready; otherwise a plain sentence saying what is missing. */
  missingConfiguration(): string | null;
  extract(doc: DocumentInput): Promise<ModelCall>;
  /** Second look: read only the listed fields again. */
  reread(doc: DocumentInput, fields: FieldQuery[]): Promise<ModelCall>;
}

/** Thrown for a failure the user should see in plain words (bad key, refusal, timeout). */
export class ExtractionError extends Error {}
