import { REGIONS } from './regions';

export const USDC_BASE_UNITS = 1_000_000;
export const MIN_PAYOUT_USDC = 1;
export const MAX_PAYOUT_USDC = 10_000;
export const MIN_PAYOUT_BASE = BigInt(MIN_PAYOUT_USDC) * BigInt(USDC_BASE_UNITS);
export const MAX_PAYOUT_BASE = BigInt(MAX_PAYOUT_USDC) * BigInt(USDC_BASE_UNITS);
export const MAX_THRESHOLD_MM = 10_000;
export const MAX_WINDOW_DAYS = 31;
const DAY_SECS = 86400;

export interface PremiumBreakdown {
  purePremium: number;
  utilizationSurcharge: number;
  protocolFee: number;
  premium: number;
  premiumAmount: number;
  quoteValiditySecs: number;
}

export function computePremiumBase(payoutBase: bigint): bigint {
  if (payoutBase <= BigInt(0)) return BigInt(0);
  const pure = (payoutBase * BigInt(350)) / BigInt(10_000);
  const surcharge = (payoutBase * BigInt(100)) / BigInt(10_000);
  const fee = ((pure + surcharge) * BigInt(500)) / BigInt(10_000);
  return pure + surcharge + fee;
}

export function computePremium(payoutUsdc: number): PremiumBreakdown {
  const payoutBase = BigInt(Math.round(payoutUsdc * USDC_BASE_UNITS));
  const pure = (payoutBase * BigInt(350)) / BigInt(10_000);
  const surcharge = (payoutBase * BigInt(100)) / BigInt(10_000);
  const fee = ((pure + surcharge) * BigInt(500)) / BigInt(10_000);
  const total = pure + surcharge + fee;
  const toUsdc = (value: bigint) => Number(value) / USDC_BASE_UNITS;
  return {
    purePremium: toUsdc(pure),
    utilizationSurcharge: toUsdc(surcharge),
    protocolFee: toUsdc(fee),
    premium: toUsdc(total),
    premiumAmount: toUsdc(total),
    quoteValiditySecs: 120,
  };
}

export interface QuoteFields {
  policyId?: bigint;
  poolId: bigint;
  regionId: bigint;
  peril: 0 | 1 | 2;
  windowStartUnix: bigint;
  windowEndUnix: bigint;
  indexMethod: 0 | 1 | 2;
  direction: 0 | 1;
  threshold: bigint;
  payoutAmount: bigint;
  premiumAmount: bigint;
}

export interface ValidationOptions {
  nowUnix?: number;
  allowPast?: boolean;
  allowedPoolIds?: string[];
}

export type QuoteValidationResult =
  | { valid: true; quote: QuoteFields }
  | { valid: false; error: string };

function parseInteger(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isSafeInteger(num)) return null;
  return num;
}

function parseNonNegativeBigInt(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= BigInt(0) ? value : null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value < 0) return null;
    return BigInt(value);
  }
  if (typeof value === 'string' && /^[0-9]+$/.test(value.trim())) {
    try {
      return BigInt(value.trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function validateQuoteRequest(body: unknown, opts: ValidationOptions = {}): QuoteValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Request body must be a JSON object' };
  }
  const raw = body as Record<string, unknown>;
  const requiredNumeric = ['windowStartUnix', 'windowEndUnix', 'payoutAmount', 'premiumAmount', 'thresholdMm'];
  for (const field of requiredNumeric) {
    if (raw[field] === undefined || raw[field] === null) {
      return { valid: false, error: `Missing required field: ${field}` };
    }
  }

  const windowStart = parseInteger(raw.windowStartUnix);
  const windowEnd = parseInteger(raw.windowEndUnix);
  if (windowStart === null || windowStart < 0) {
    return { valid: false, error: 'Invalid value for windowStartUnix: must be a non-negative integer' };
  }
  if (windowEnd === null || windowEnd < 0) {
    return { valid: false, error: 'Invalid value for windowEndUnix: must be a non-negative integer' };
  }
  const now = opts.nowUnix ?? Math.floor(Date.now() / 1000);
  if (windowEnd <= windowStart) {
    return { valid: false, error: 'windowEndUnix must be after windowStartUnix' };
  }
  const durationDays = (windowEnd - windowStart) / DAY_SECS;
  if (durationDays < 1 || durationDays > MAX_WINDOW_DAYS) {
    return { valid: false, error: `Policy duration must be between 1 and ${MAX_WINDOW_DAYS} days` };
  }
  const allowPast = opts.allowPast ?? (process.env.QUOTE_SIGNER_ALLOW_PAST === 'true');
  if (windowStart < now && !allowPast) {
    return { valid: false, error: 'windowStartUnix must be in the future' };
  }

  const payout = parseInteger(raw.payoutAmount);
  if (payout === null || payout <= 0) {
    return { valid: false, error: 'Invalid value for payoutAmount: must be a positive integer in base units' };
  }
  const payoutBase = BigInt(payout);
  if (payoutBase < MIN_PAYOUT_BASE || payoutBase > MAX_PAYOUT_BASE) {
    return {
      valid: false,
      error: `payoutAmount must be between ${MIN_PAYOUT_USDC} and ${MAX_PAYOUT_USDC} USDC`,
    };
  }
  const expectedPremiumBase = computePremiumBase(payoutBase);

  const premium = parseInteger(raw.premiumAmount);
  if (premium === null || premium <= 0) {
    return { valid: false, error: 'Invalid value for premiumAmount: must be a positive integer in base units' };
  }
  if (BigInt(premium) !== expectedPremiumBase) {
    return { valid: false, error: 'premiumAmount does not match server-calculated premium' };
  }

  const thresholdMm = Number(raw.thresholdMm);
  if (!Number.isFinite(thresholdMm) || thresholdMm <= 0 || thresholdMm > MAX_THRESHOLD_MM) {
    return { valid: false, error: `thresholdMm must be between 0 and ${MAX_THRESHOLD_MM}` };
  }
  const threshold = BigInt(Math.round(thresholdMm * 100));
  if (threshold <= BigInt(0)) {
    return { valid: false, error: 'thresholdMm is too small' };
  }

  const directionRaw = raw.direction === undefined ? 'LT' : raw.direction;
  if (directionRaw !== 'LT' && directionRaw !== 'GT') {
    return { valid: false, error: 'direction must be "LT" or "GT"' };
  }

  const indexMethodRaw = raw.indexMethod === undefined ? 0 : parseInteger(raw.indexMethod);
  if (indexMethodRaw === null || ![0, 1, 2].includes(indexMethodRaw)) {
    return { valid: false, error: 'indexMethod must be 0 (Sum), 1 (Mean), or 2 (Max)' };
  }

  const perilRaw = raw.peril === undefined ? 0 : parseInteger(raw.peril);
  if (perilRaw === null || ![0, 1, 2].includes(perilRaw)) {
    return { valid: false, error: 'peril must be 0, 1, or 2' };
  }

  const allowedPoolIds = (opts.allowedPoolIds ?? (process.env.QUOTE_ALLOWED_POOL_IDS || '1').split(','))
    .map((id) => id.trim())
    .filter(Boolean);
  const poolIdRaw = raw.poolId === undefined ? 1 : parseInteger(raw.poolId);
  if (poolIdRaw === null || poolIdRaw < 1 || !allowedPoolIds.includes(String(poolIdRaw))) {
    return { valid: false, error: 'poolId is not an allowed pool' };
  }

  const regionIdRaw = parseInteger(raw.regionId);
  if (regionIdRaw === null || !REGIONS.some((region) => region.regionId === regionIdRaw)) {
    return { valid: false, error: 'regionId is not a supported region' };
  }

  let policyId: bigint | undefined;
  if (raw.policyId !== undefined && raw.policyId !== null) {
    const parsedPolicyId = parseNonNegativeBigInt(raw.policyId);
    if (parsedPolicyId === null) {
      return { valid: false, error: 'policyId must be a non-negative integer' };
    }
    policyId = parsedPolicyId;
  }

  return {
    valid: true,
    quote: {
      policyId,
      poolId: BigInt(poolIdRaw),
      regionId: BigInt(regionIdRaw),
      peril: perilRaw as 0 | 1 | 2,
      windowStartUnix: BigInt(windowStart),
      windowEndUnix: BigInt(windowEnd),
      indexMethod: indexMethodRaw as 0 | 1 | 2,
      direction: directionRaw === 'GT' ? 1 : 0,
      threshold,
      payoutAmount: payoutBase,
      premiumAmount: expectedPremiumBase,
    },
  };
}
