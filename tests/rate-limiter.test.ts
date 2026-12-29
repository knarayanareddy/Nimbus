import assert from 'assert';
import { MemoryRateLimiter } from '../offchain/rate-limiter';
import { getClientIp } from '../lib/request-ip';

describe('Rate limiter fallback bounds', () => {
  it('enforces the limit and resets after the window', () => {
    const originalNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
      const limiter = new MemoryRateLimiter(2, 60, 100);
      assert.strictEqual(limiter.check('1.2.3.4'), true);
      assert.strictEqual(limiter.check('1.2.3.4'), true);
      assert.strictEqual(limiter.check('1.2.3.4'), false);
      now += 61_000;
      assert.strictEqual(limiter.check('1.2.3.4'), true);
    } finally {
      Date.now = originalNow;
    }
  });

  it('caps the number of keys and evicts oldest entries', () => {
    const limiter = new MemoryRateLimiter(10, 60, 3);
    limiter.check('a');
    limiter.check('b');
    limiter.check('c');
    limiter.check('d');
    assert.strictEqual(limiter.size, 3);
    const limiter2 = new MemoryRateLimiter(10, 60, 3);
    limiter2.check('a');
    limiter2.check('b');
    limiter2.check('c');
    limiter2.check('d');
    // 'a' was evicted, so it gets a fresh window instead of its old counter
    assert.strictEqual(limiter2.check('a'), true);
    assert.strictEqual(limiter2.size, 3);
  });
});

describe('Client IP resolution', () => {
  const originalTrust = process.env.TRUST_PROXY;
  afterEach(() => {
    if (originalTrust === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = originalTrust;
  });

  it('ignores forwarded headers unless TRUST_PROXY is enabled', () => {
    delete process.env.TRUST_PROXY;
    const headers = new Headers({
      'cf-connecting-ip': '203.0.113.9',
      'x-real-ip': '203.0.113.9',
      'x-forwarded-for': '203.0.113.9',
    });
    assert.strictEqual(getClientIp(headers, '198.51.100.2'), '198.51.100.2');
    assert.strictEqual(getClientIp(headers), 'unknown');
  });

  it('uses trusted proxy headers when TRUST_PROXY=true', () => {
    process.env.TRUST_PROXY = 'true';
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' });
    assert.strictEqual(getClientIp(headers, '198.51.100.2'), '203.0.113.9');
    assert.strictEqual(getClientIp(new Headers({ 'cf-connecting-ip': '203.0.113.7' })), '203.0.113.7');
  });
});
