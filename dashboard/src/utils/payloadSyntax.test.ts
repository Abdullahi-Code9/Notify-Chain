import {
  parseJsonSafely,
  payloadLeafText,
  payloadNodeSummary,
  tokenizeFormattedJson,
} from './payloadSyntax';

describe('tokenizeFormattedJson (#1282)', () => {
  it('classifies a flat object with every value type', () => {
    const input = JSON.stringify({ key: 'value', num: 42, flag: true, absent: null }, null, 2);
    const tokens = tokenizeFormattedJson(input);
    const kinds = tokens.filter((t) => t.kind !== 'whitespace').map((t) => t.kind);

    expect(kinds).toContain('key');
    expect(kinds).toContain('string');
    expect(kinds).toContain('number');
    expect(kinds).toContain('boolean');
    expect(kinds).toContain('null');
    expect(kinds).toContain('punctuation');
  });

  it('marks quoted strings that precede a colon as keys', () => {
    const tokens = tokenizeFormattedJson('{"name": "alice"}');
    const keyToken = tokens.find((t) => t.kind === 'key');
    expect(keyToken?.text).toBe('"name"');

    const valueToken = tokens.find((t) => t.kind === 'string');
    expect(valueToken?.text).toBe('"alice"');
  });

  it('marks quoted values that do not precede a colon as strings', () => {
    const tokens = tokenizeFormattedJson('["hello", "world"]');
    const strings = tokens.filter((t) => t.kind === 'string');
    expect(strings).toHaveLength(2);
  });

  it('handles an empty string without throwing', () => {
    expect(tokenizeFormattedJson('')).toEqual([]);
  });

  it('handles a plain string primitive without throwing', () => {
    const tokens = tokenizeFormattedJson('"hello"');
    expect(tokens.some((t) => t.kind === 'string')).toBe(true);
  });

  it('handles malformed JSON without throwing', () => {
    expect(() => tokenizeFormattedJson('{ broken: , }')).not.toThrow();
  });

  it('round-trips: concatenating text reproduces the input', () => {
    const input = JSON.stringify({ event: 'TaskCreated', ledger: 100 }, null, 2);
    const tokens = tokenizeFormattedJson(input);
    expect(tokens.map((t) => t.text).join('')).toBe(input);
  });

  it('highlights a negative number as a number token', () => {
    const tokens = tokenizeFormattedJson('{"delta": -3.14}');
    const num = tokens.find((t) => t.kind === 'number');
    expect(num?.text).toBe('-3.14');
  });
});

describe('parseJsonSafely (#1282)', () => {
  it('parses valid JSON objects and arrays', () => {
    expect(parseJsonSafely('{"a": 1}').isValid).toBe(true);
    expect(parseJsonSafely('[1,2,3]').isValid).toBe(true);
  });

  it('rejects primitives and non-JSON strings', () => {
    expect(parseJsonSafely('hello').isValid).toBe(false);
    expect(parseJsonSafely('42').isValid).toBe(false);
    expect(parseJsonSafely('').isValid).toBe(false);
  });

  it('rejects syntactically invalid JSON', () => {
    expect(parseJsonSafely('{broken}').isValid).toBe(false);
  });
});

describe('payloadNodeSummary and payloadLeafText (#1282)', () => {
  it('summarizes arrays and objects with their element counts', () => {
    expect(payloadNodeSummary([1, 2, 3])).toBe('Array (3)');
    expect(payloadNodeSummary({ a: 1, b: 2 })).toBe('Object (2)');
    expect(payloadNodeSummary({})).toBe('Object (0)');
  });

  it('returns null for leaf values', () => {
    expect(payloadNodeSummary('a string')).toBeNull();
    expect(payloadNodeSummary(42)).toBeNull();
    expect(payloadNodeSummary(true)).toBeNull();
    expect(payloadNodeSummary(null)).toBeNull();
  });

  it('wraps string leaves in JSON quotes and renders other primitives as-is', () => {
    expect(payloadLeafText('hello')).toBe('"hello"');
    expect(payloadLeafText(0)).toBe('0');
    expect(payloadLeafText(true)).toBe('true');
    expect(payloadLeafText(null)).toBe('null');
  });
});
