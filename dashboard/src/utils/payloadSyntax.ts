/**
 * Payload syntax utilities (#1282).
 *
 * Provides dependency-free tokenization of pretty-printed JSON so event
 * payloads can be rendered with syntax highlighting, plus safe parsing helpers
 * used by the payload viewer.
 */

export type PayloadTokenKind =
  | 'key'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'punctuation'
  | 'whitespace';

export interface PayloadToken {
  kind: PayloadTokenKind;
  text: string;
}

const TOKEN_PATTERN =
  // eslint-disable-next-line no-useless-escape
  /("(?:[^"\\]|\\.)*")|(true|false)|(null)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}\[\],:])|(\s+)|([\s\S])/y;

function classify(kind: string, remainder: string): PayloadTokenKind {
  if (kind === 'punctuation') return 'punctuation';

  if (kind === 'string') {
    // A string followed by a colon is an object key; everything else is a
    // string literal value.
    const nextMeaningful = remainder.replace(/^\s+/, '').charAt(0);
    return nextMeaningful === ':' ? 'key' : 'string';
  }

  if (kind === 'boolean') return 'boolean';
  if (kind === 'nullMarker') return 'null';
  if (kind === 'number') return 'number';
  return 'punctuation';
}

/**
 * Tokenizes pretty-printed JSON for syntax-highlighted rendering (#1282).
 *
 * The tokenizer is defensive: unexpected characters are emitted as
 * punctuation tokens instead of throwing, so malformed payloads still render.
 */
export function tokenizeFormattedJson(formatted: string): PayloadToken[] {
  const tokens: PayloadToken[] = [];
  let index = 0;

  while (index < formatted.length) {
    TOKEN_PATTERN.lastIndex = index;
    const match = TOKEN_PATTERN.exec(formatted);

    if (!match) {
      const text = formatted.slice(index);
      if (text) {
        tokens.push({ kind: 'punctuation', text });
      }
      break;
    }

    const [, str, bool, nullMarker, num, punctuation, whitespace, other] = match;

    let kind: PayloadTokenKind;
    let text: string;

    if (str !== undefined) {
      text = str;
      kind = classify('string', formatted.slice(TOKEN_PATTERN.lastIndex));
    } else if (bool !== undefined) {
      text = bool;
      kind = 'boolean';
    } else if (nullMarker !== undefined) {
      text = nullMarker;
      kind = 'null';
    } else if (num !== undefined) {
      text = num;
      kind = 'number';
    } else if (punctuation !== undefined) {
      text = punctuation;
      kind = 'punctuation';
    } else if (whitespace !== undefined) {
      text = whitespace;
      kind = 'whitespace';
    } else {
      text = other ?? '';
      kind = 'punctuation';
    }

    if (text) {
      tokens.push({ kind, text });
    }

    index = TOKEN_PATTERN.lastIndex;
  }

  return tokens;
}

export interface ParsedPayload<T> {
  parsed: T | null;
  isValid: boolean;
}

/**
 * Parses a JSON payload defensively (#1282).
 *
 * Non-JSON inputs resolve with `isValid: false` so callers can render a
 * readable fallback instead of throwing.
 */
export function parseJsonSafely(value: string): ParsedPayload<unknown> {
  const trimmed = value.trim();

  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { parsed: null, isValid: false };
  }

  try {
    return { parsed: JSON.parse(trimmed) as unknown, isValid: true };
  } catch {
    return { parsed: null, isValid: false };
  }
}

/** Human-readable node summary such as `Object (2)` or `Array (3)`. */
export function payloadNodeSummary(value: unknown): string | null {
  if (Array.isArray(value)) {
    return `Array (${value.length})`;
  }

  if (value !== null && typeof value === 'object') {
    return `Object (${Object.keys(value as Record<string, unknown>).length})`;
  }

  return null;
}

/** Leaf rendering text for primitive payload values. */
export function payloadLeafText(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  return String(value);
}
