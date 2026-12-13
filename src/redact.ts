// Second guard against a key leaking into stored or logged text (security sanity test S3, S4, B3).
// The first, main guard is that error messages from the SDK, fetch or the provider are never
// stored: they are mapped to fixed sentences. This removes anything that still looks like a
// credential: bearer tokens, sk-… keys, and any piece of 8 or more characters of the configured
// key, also when the text breaks it with spaces or line breaks.

/** Shortest piece of the configured key that is removed. */
const PIECE = 8;
/** Every PIECE-character window of each registered secret, with whitespace removed. */
const windows = new Set<string>();

/** Registers a secret (the configured model key) so any piece of it is removed from text. */
export function addSecret(secret: string | undefined) {
  if (!secret) return;
  const compact = secret.replace(/\s+/g, '');
  for (let i = 0; i + PIECE <= compact.length; i++) windows.add(compact.slice(i, i + PIECE));
}

/**
 * Replaces every run of text that contains a piece (8 or more characters) of a registered secret.
 * The text is searched with its whitespace removed, so a key split by spaces or line breaks is
 * found too; the whole original span, whitespace included, becomes [redacted].
 */
function removeSecretPieces(text: string): string {
  if (!windows.size || text.length < PIECE) return text;
  const kept: string[] = [];
  const at: number[] = []; // position in `text` of each kept (non-whitespace) character
  for (let i = 0; i < text.length; i++) {
    if (!/\s/.test(text[i])) {
      kept.push(text[i]);
      at.push(i);
    }
  }
  const compact = kept.join('');
  const covered = new Uint8Array(text.length);
  let found = false;
  for (let i = 0; i + PIECE <= compact.length; i++) {
    if (!windows.has(compact.slice(i, i + PIECE))) continue;
    found = true;
    covered.fill(1, at[i], at[i + PIECE - 1] + 1);
  }
  if (!found) return text;
  let out = '';
  for (let i = 0; i < text.length; ) {
    if (covered[i]) {
      out += '[redacted]';
      while (i < text.length && covered[i]) i++;
    } else out += text[i++];
  }
  return out;
}

/** Text with registered secrets (any piece of 8+ characters), bearer tokens and sk-… keys replaced by [redacted]. */
export function redact(text: string): string {
  return removeSecretPieces(text)
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '[redacted]');
}
