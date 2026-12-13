// Adapter for OpenAI's Responses API. The only file that knows about the provider.
// Request format, from OpenAI's current documentation (see docs/build-record.md, D9):
//  - a PDF is sent as an input_file. The app checks annotations independently because
//    past readings missed marks. Those observations cannot establish how pages were rendered.
//  - a JPEG or PNG is sent as an `input_image` with a base64 data URL;
//  - JSON output uses `text.format` with a strict JSON Schema.

import OpenAI from 'openai';
import { addSecret } from '../redact.ts';
import type { DocumentInput, Extractor, FieldQuery, ModelCall } from './extractor.ts';
import { ExtractionError } from './extractor.ts';
import { EXTRACTION_INSTRUCTIONS, rereadInstructions, TEXT_LAYER_NOTE } from './prompt.ts';
import { EXTRACTION_SCHEMA, type JsonSchema, REREAD_SCHEMA } from './schema.ts';

const MISSING_KEY = 'Model key not configured: set OPENAI_API_KEY in .env and restart.';
// A key with a space or line break in it (for example a quoted multi-line value in .env) would be
// sent in a header and echoed back in the error, so it is refused here without being shown.
const MALFORMED_KEY = 'OPENAI_API_KEY is malformed: it contains a space or a line break. Fix it in .env and restart.';

/**
 * Retries made by the SDK for one model call, set explicitly (2 is the SDK's default): a
 * connection error, 408, 409, 429 or 5xx is retried twice with exponential backoff (about 0.5 s,
 * then 1 s, or as long as the provider's Retry-After asks). After that the file ends as failed and
 * can be read again. The daily ceiling counts the call once, retries included.
 */
export const MAX_RETRIES = 2;

/**
 * @param reasoningEffort sent as `reasoning.effort`; null omits the field, for models without
 *   reasoning (OPENAI_REASONING_EFFORT empty or "none").
 */
export function createOpenAIExtractor(apiKey: string | undefined, model: string, reasoningEffort: string | null = 'medium'): Extractor {
  addSecret(apiKey);
  const problem = !apiKey ? MISSING_KEY : /\s/.test(apiKey) ? MALFORMED_KEY : null;
  const client = problem ? null : new OpenAI({ apiKey, timeout: 5 * 60 * 1000, maxRetries: MAX_RETRIES });

  async function call(doc: DocumentInput, instructions: string, schemaName: string, schema: JsonSchema): Promise<ModelCall> {
    if (!client) throw new ExtractionError(problem ?? MISSING_KEY);

    // Request high detail for legibility. Provider limits and rendering can vary by model.
    const content: OpenAI.Responses.ResponseInputContent[] = [];
    if (doc.kind === 'image') {
      content.push({ type: 'input_image', detail: 'high', image_url: `data:${doc.mediaType};base64,${doc.bytes.toString('base64')}` });
    } else {
      content.push({
        type: 'input_file',
        detail: 'high',
        filename: 'invoice.pdf',
        file_data: `data:application/pdf;base64,${doc.bytes.toString('base64')}`,
      });
      // The text this app read from the PDF (decision D4), so the reading does not depend on how
      // the provider renders fonts that the PDF names but does not embed.
      if (doc.textLayer) content.push({ type: 'input_text', text: `${TEXT_LAYER_NOTE}\n\n${doc.textLayer}` });
    }
    content.push({ type: 'input_text', text: 'Return the JSON described by the output schema.' });

    const started = Date.now();
    let response: OpenAI.Responses.Response;
    try {
      response = await client.responses.create({
        model,
        instructions,
        input: [{ role: 'user', content }],
        // Room for reasoning tokens as well as the JSON (OpenAI suggests reserving 25,000 or more).
        max_output_tokens: 32000,
        // Set explicitly because defaults differ between models (OPENAI_REASONING_EFFORT, default
        // medium); omitted when it is empty or "none", as a model without reasoning rejects it.
        ...(reasoningEffort ? { reasoning: { effort: reasoningEffort as OpenAI.ReasoningEffort } } : {}),
        text: { format: { type: 'json_schema', name: schemaName, strict: true, schema: schema as Record<string, unknown> } },
        store: false,
      });
    } catch (error) {
      throw new ExtractionError(describeApiError(error));
    }
    const durationMs = Date.now() - started;

    if (response.status === 'incomplete') {
      const reason = response.incomplete_details?.reason;
      throw new ExtractionError(
        reason === 'content_filter'
          ? 'The model provider stopped the output with its content filter.'
          : 'The model output was cut off before it was complete.',
      );
    }
    if (response.status !== 'completed') throw new ExtractionError('The model response did not complete.');
    const messages = response.output.filter((item) => item.type === 'message');
    if (messages.some((m) => m.status !== 'completed' || m.content.some((p) => p.type === 'refusal')))
      throw new ExtractionError('The model declined or did not finish this reading.');
    const finals = messages.filter((m) => m.phase == null || m.phase === 'final_answer');
    const part = finals[0]?.content[0];
    if (finals.length !== 1 || finals[0].content.length !== 1 || part?.type !== 'output_text')
      throw new ExtractionError('The model did not return a single final answer.');
    const rawText = part.text;
    let output: unknown;
    try {
      output = JSON.parse(rawText);
    } catch {
      throw new ExtractionError('The model did not return valid JSON.');
    }
    return {
      output,
      rawText,
      model: response.model,
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
      durationMs,
    };
  }

  return {
    label: `openai/${model}`,
    missingConfiguration: () => problem,
    extract: (doc) => call(doc, EXTRACTION_INSTRUCTIONS, 'invoice_reading', EXTRACTION_SCHEMA),
    reread: (doc, fields: FieldQuery[]) => call(doc, rereadInstructions(fields), 'second_look', REREAD_SCHEMA),
  };
}

/**
 * A fixed sentence for each kind of failure (security sanity test S3, S4). The SDK's, fetch's and
 * the provider's own message text is never used: it can contain the key (a malformed key is echoed
 * in a header error, and a proxy may echo the Authorization header). Only the HTTP status and the
 * provider's short error code, such as invalid_api_key, are added.
 */
function describeApiError(error: unknown): string {
  if (error instanceof OpenAI.AuthenticationError) return 'The model key was rejected (check OPENAI_API_KEY).';
  if (error instanceof OpenAI.PermissionDeniedError) return 'The model key is not allowed to use this model.';
  if (error instanceof OpenAI.NotFoundError) return 'The configured model was not found (check OPENAI_MODEL).';
  if (error instanceof OpenAI.RateLimitError) return 'The model provider is rate-limiting requests or the quota is used up; retry later.';
  if (error instanceof OpenAI.BadRequestError) return `The model provider rejected the request${statusAndCode(error)}.`;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return 'The model provider did not answer in time.';
  if (error instanceof OpenAI.APIConnectionError) return 'Could not reach the model provider.';
  if (error instanceof OpenAI.APIError) return `The model provider returned an error${statusAndCode(error)}.`;
  return 'The model call failed before a reply was received.';
}

function statusAndCode(error: InstanceType<typeof OpenAI.APIError>): string {
  const code = typeof error.code === 'string' && /^[a-z0-9_]{1,40}$/.test(error.code) ? `, ${error.code}` : '';
  return ` (HTTP ${error.status ?? 'unknown'}${code})`;
}
