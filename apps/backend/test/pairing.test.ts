import { describe, expect, it } from 'vitest';
import { generatePairCode, PAIR_CODE_ALPHABET, PAIR_CODE_LENGTH } from '../src/pairing';
import { SlidingWindowLimiter } from '../src/rate-limit';

describe('generatePairCode', () => {
  it('maps bytes directly onto the 32-character alphabet', () => {
    const bytes = Buffer.from([0, 1, 62, 252, 253, 255]);
    expect(PAIR_CODE_ALPHABET).toHaveLength(32);
    const code = generatePairCode(() => bytes);
    expect(code).toBe('AB8679');
    expect(code).toHaveLength(PAIR_CODE_LENGTH);
  });

  it('produces codes that only use the safe alphabet', () => {
    for (let run = 0; run < 50; run += 1) {
      expect(generatePairCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
  });
});

describe('SlidingWindowLimiter', () => {
  it('allows up to the limit inside the window and resets after it', () => {
    const limiter = new SlidingWindowLimiter(2, 1000);
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('a', 100)).toBe(true);
    expect(limiter.allow('a', 200)).toBe(false);
    expect(limiter.allow('b', 200)).toBe(true);
    expect(limiter.allow('a', 1001)).toBe(true);
  });
});
