import { NextResponse } from 'next/server'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { PersistentRateLimiter } from '../../../../offchain/rate-limiter'
import { serializeQuote } from '../../../../lib/quote'
import { validateQuoteRequest } from '../../../../lib/quote-pricing'
import { getClientIp } from '../../../../lib/request-ip'

// Lazy initialization to avoid failing at build time
let _quoteSigner: nacl.SignKeyPair | null = null
function getQuoteSigner(): nacl.SignKeyPair {
  if (!_quoteSigner) {
    const secret = process.env.QUOTE_SIGNER_SECRET_KEY
    if (!secret) {
      throw new Error('QUOTE_SIGNER_SECRET_KEY environment variable is required')
    }
    _quoteSigner = nacl.sign.keyPair.fromSecretKey(bs58.decode(secret))
  }
  return _quoteSigner
}

let _rateLimiter: PersistentRateLimiter | null = null
function getRateLimiter(): PersistentRateLimiter {
  if (!_rateLimiter) {
    _rateLimiter = new PersistentRateLimiter(
      process.env.REDIS_URL || 'redis://localhost:6379'
    )
  }
  return _rateLimiter
}

export async function POST(request: Request) {
  const directIp = (request as unknown as { ip?: string }).ip
  const ip = getClientIp(request.headers, directIp)

  const allowed = await getRateLimiter().isAllowed(ip)
  if (!allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const now = Math.floor(Date.now() / 1000)
  const validation = validateQuoteRequest(body, {
    nowUnix: now,
    allowPast: process.env.QUOTE_SIGNER_ALLOW_PAST === 'true',
  })
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 })
  }

  const nonce = BigInt(Date.now())
  const parsed = validation.quote
  const quote = {
    policyId: parsed.policyId ?? nonce,
    poolId: parsed.poolId,
    regionId: parsed.regionId,
    peril: parsed.peril,
    windowStartUnix: parsed.windowStartUnix,
    windowEndUnix: parsed.windowEndUnix,
    indexMethod: parsed.indexMethod,
    direction: parsed.direction,
    threshold: parsed.threshold,
    payoutAmount: parsed.payoutAmount,
    premiumAmount: parsed.premiumAmount,
    quoteExpiryUnix: BigInt(now + 120),
    nonce,
  }

  // Borsh-compatible message (must equal on-chain Quote::try_to_vec())
  const message = serializeQuote(quote)
  const signature = nacl.sign.detached(message, getQuoteSigner().secretKey)

  return NextResponse.json({
    quote: {
      policyId: quote.policyId.toString(),
      poolId: quote.poolId.toString(),
      regionId: quote.regionId.toString(),
      peril: quote.peril,
      windowStartUnix: quote.windowStartUnix.toString(),
      windowEndUnix: quote.windowEndUnix.toString(),
      indexMethod: quote.indexMethod,
      direction: quote.direction,
      threshold: quote.threshold.toString(),
      payoutAmount: quote.payoutAmount.toString(),
      premiumAmount: quote.premiumAmount.toString(),
      quoteExpiryUnix: quote.quoteExpiryUnix.toString(),
      nonce: quote.nonce.toString(),
    },
    signature: Buffer.from(signature).toString('base64'),
    quoteSignerPubkey: bs58.encode(getQuoteSigner().publicKey),
    message: message.toString('hex'),
    expiresUnix: Number(quote.quoteExpiryUnix),
  })
}
