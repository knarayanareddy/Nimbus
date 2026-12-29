import assert from 'assert';
import {
  computePremium,
  computePremiumBase,
  MAX_PAYOUT_BASE,
  MIN_PAYOUT_BASE,
  validateQuoteRequest,
} from '../lib/quote-pricing';

const NOW = 1_700_000_000;
const START = NOW + 3600;
const END = START + 14 * 86400;

function validBody(overrides: Record<string, unknown> = {}) {
  const payout = 500 * 1_000_000;
  return {
    regionId: 1,
    poolId: 1,
    windowStartUnix: START,
    windowEndUnix: END,
    payoutAmount: payout,
    premiumAmount: Number(computePremiumBase(BigInt(payout))),
    thresholdMm: 80,
    direction: 'LT',
    indexMethod: 0,
    peril: 0,
    ...overrides,
  };
}

describe('Quote request validation and server-side pricing', () => {
  it('accepts a valid request and uses the server-calculated premium', () => {
    const result = validateQuoteRequest(validBody(), { nowUnix: NOW });
    assert.strictEqual(result.valid, true);
    if (!result.valid) return;
    assert.strictEqual(result.quote.payoutAmount, BigInt(500_000_000));
    assert.strictEqual(result.quote.premiumAmount, computePremiumBase(BigInt(500_000_000)));
    assert.strictEqual(result.quote.regionId, BigInt(1));
    assert.strictEqual(result.quote.direction, 0);
    assert.strictEqual(result.quote.threshold, BigInt(8000));
  });

  it('rejects a client-supplied premium that does not match server pricing', () => {
    const result = validateQuoteRequest(
      validBody({ payoutAmount: 500 * 1_000_000, premiumAmount: 1 }),
      { nowUnix: NOW }
    );
    assert.strictEqual(result.valid, false);
    if (!result.valid) assert.match(result.error, /server-calculated premium/);
  });

  it('rejects payouts outside the configured bounds', () => {
    assert.strictEqual(
      validateQuoteRequest(validBody({ payoutAmount: 1 }), { nowUnix: NOW }).valid,
      false
    );
    assert.strictEqual(
      validateQuoteRequest(
        validBody({
          payoutAmount: Number(MAX_PAYOUT_BASE + BigInt(1_000_000)),
          premiumAmount: Number(computePremiumBase(MAX_PAYOUT_BASE + BigInt(1_000_000))),
        }),
        { nowUnix: NOW }
      ).valid,
      false
    );
    assert.strictEqual(
      validateQuoteRequest(
        validBody({
          payoutAmount: Number(MIN_PAYOUT_BASE),
          premiumAmount: Number(computePremiumBase(MIN_PAYOUT_BASE)),
        }),
        { nowUnix: NOW }
      ).valid,
      true
    );
  });

  it('rejects unknown pools, regions, perils and malformed policy IDs', () => {
    assert.strictEqual(validateQuoteRequest(validBody({ poolId: 999 }), { nowUnix: NOW }).valid, false);
    assert.strictEqual(validateQuoteRequest(validBody({ regionId: 999 }), { nowUnix: NOW }).valid, false);
    assert.strictEqual(validateQuoteRequest(validBody({ peril: 9 }), { nowUnix: NOW }).valid, false);
    assert.strictEqual(validateQuoteRequest(validBody({ policyId: 'not-a-number' }), { nowUnix: NOW }).valid, false);
    assert.strictEqual(validateQuoteRequest(validBody({ policyId: '42' }), { nowUnix: NOW }).valid, true);
  });

  it('rejects backdated, too-short and too-long windows unless explicitly allowed', () => {
    const pastStart = START - 7200;
    assert.strictEqual(
      validateQuoteRequest(validBody({ windowStartUnix: pastStart }), { nowUnix: NOW }).valid,
      false
    );
    assert.strictEqual(
      validateQuoteRequest(validBody({ windowStartUnix: pastStart }), { nowUnix: NOW, allowPast: true }).valid,
      true
    );
    assert.strictEqual(
      validateQuoteRequest(validBody({ windowStartUnix: START, windowEndUnix: START + 3600 }), { nowUnix: NOW }).valid,
      false
    );
    assert.strictEqual(
      validateQuoteRequest(validBody({ windowEndUnix: START + 32 * 86400 }), { nowUnix: NOW }).valid,
      false
    );
  });

  it('uses the same pricing formula in calculate and sign helpers', () => {
    const breakdown = computePremium(500);
    assert.strictEqual(breakdown.premium, 23.625);
    assert.strictEqual(breakdown.premiumAmount, 23.625);
    assert.strictEqual(breakdown.quoteValiditySecs, 120);
    assert.strictEqual(
      computePremiumBase(BigInt(500_000_000)),
      BigInt(Math.round(breakdown.premium * 1_000_000))
    );
  });
});
