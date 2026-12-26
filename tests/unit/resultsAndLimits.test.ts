import { WebMCPError } from '../../src/errors';
import {
  normalizeArguments,
  normalizeToolResult
} from '../../src/webmcp/normalize';
import {
  boundJson,
  deniedResult,
  errorResult,
  isTruncatedResult,
  okResult,
  resolutionResult
} from '../../src/webmcp/results';

describe('argument normalization', () => {
  it('accepts objects, JSON strings, and empty input', () => {
    expect(normalizeArguments({ a: 1 })).toEqual({ a: 1 });
    expect(normalizeArguments('{"a":1}')).toEqual({ a: 1 });
    expect(normalizeArguments('   ')).toEqual({});
    expect(normalizeArguments(undefined)).toEqual({});
  });

  it('rejects invalid JSON and non-object payloads', () => {
    expect(() => normalizeArguments('{oops')).toThrow(WebMCPError);
    expect(() => normalizeArguments('[1,2]')).toThrow(WebMCPError);
    expect(() => normalizeArguments(42)).toThrow(WebMCPError);
  });
});

describe('result normalization', () => {
  it('keeps native envelopes intact', () => {
    const normalized = normalizeToolResult({
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { value: 1 },
      isError: false
    });
    expect(normalized.structuredContent).toEqual({ value: 1 });
    expect(normalized.isError).toBe(false);
    expect(normalized.content[0].text).toBe('ok');
  });

  it('wraps plain objects and strings from shims', () => {
    expect(normalizeToolResult({ value: 2 }).structuredContent).toEqual({
      value: 2
    });
    expect(normalizeToolResult('{"value":3}').structuredContent).toEqual({
      value: 3
    });
    expect(normalizeToolResult('plain text').structuredContent).toEqual({
      text: 'plain text'
    });
  });

  it('normalizes string content into a text envelope', () => {
    const normalized = normalizeToolResult({
      content: '{"value":4}',
      isError: true
    });
    expect(normalized.isError).toBe(true);
    expect(normalized.structuredContent).toEqual({ value: 4 });
    expect(normalized.content[0].text).toBe('{"value":4}');
  });
});

describe('result envelopes', () => {
  it('caps oversized payloads with an explicit marker', () => {
    const huge = { text: 'x'.repeat(500) };
    const bounded = boundJson(huge, 200);
    expect(isTruncatedResult(bounded)).toBe(true);
    expect(okResult(huge).structuredContent).toBeDefined();
  });

  it('returns structured errors with codes', () => {
    const result = errorResult(new WebMCPError('STALE_CELL', 'stale'));
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: 'STALE_CELL',
      message: 'stale'
    });
  });

  it('treats denials as non-error results', () => {
    const result = deniedResult('User denied the change.');
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual({
      status: 'denied',
      code: 'PROPOSAL_DENIED',
      reason: 'User denied the change.'
    });
  });

  it('merges human edits into accepted proposal results', () => {
    const result = resolutionResult({
      status: 'accepted',
      result: { cellId: 'c1', updated: true },
      editedSource: 'edited',
      proposalId: 'p1'
    });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      cellId: 'c1',
      editedSource: 'edited'
    });
  });
});
