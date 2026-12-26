import { computeLineDiff } from '../../src/utils/diff';
import {
  computeOutputFingerprint,
  computeSourceHash,
  sha256Hex
} from '../../src/utils/hash';

describe('hash utilities', () => {
  it('matches the SHA-256 reference vector for "abc"', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('handles empty input and unicode deterministically', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Hex('PyTab — notebook 🚀')).toBe(
      sha256Hex('PyTab — notebook 🚀')
    );
  });

  it('formats source hashes and output fingerprints with stable prefixes', () => {
    expect(computeSourceHash('print(1)')).toMatch(/^sha256:[0-9a-f]{16}$/);
    expect(computeOutputFingerprint('1')).toMatch(/^out:[0-9a-f]{16}$/);
    expect(computeSourceHash('a')).not.toBe(computeSourceHash('b'));
  });
});

describe('line diff', () => {
  it('reports no changes for identical sources', () => {
    const diff = computeLineDiff('a\nb', 'a\nb');
    expect(diff.addedCount).toBe(0);
    expect(diff.removedCount).toBe(0);
    expect(diff.lines.every(line => line.type === 'context')).toBe(true);
  });

  it('counts added and removed lines', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nc\nd');
    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(1);
    expect(
      diff.lines.some(line => line.type === 'add' && line.text === 'd')
    ).toBe(true);
    expect(
      diff.lines.some(line => line.type === 'remove' && line.text === 'b')
    ).toBe(true);
  });

  it('falls back to replace-all beyond the matrix cap', () => {
    const before = Array.from({ length: 300 }, (_, i) => `before-${i}`).join(
      '\n'
    );
    const after = Array.from({ length: 300 }, (_, i) => `after-${i}`).join(
      '\n'
    );
    const diff = computeLineDiff(before, after);
    expect(diff.addedCount).toBe(300);
    expect(diff.removedCount).toBe(300);
  });
});
