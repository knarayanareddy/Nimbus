import { NextResponse } from 'next/server'
import { MAX_PAYOUT_USDC, computePremium } from '../../../../lib/quote-pricing'

/**
 * Compute a premium for a policy request.
 *
 * Accepts BOTH:
 *   - GET  /api/quotes/calculate?payout=500&region=KEN-NRB-001&direction=LT&days=14&threshold=80
 *     (what the /buy flow currently sends)
 *   - POST { payoutAmount: 500 }
 *
 * Returns `premium` and `premiumAmount` in whole USDC (up to 6 decimals),
 * using the same server-side pricing function as /api/quotes/sign.
 */

function validPayout(value: unknown): number | null {
  const payout = Number(value)
  if (!Number.isFinite(payout) || payout <= 0 || payout > MAX_PAYOUT_USDC) return null
  return payout
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)

  const payout = validPayout(searchParams.get('payout'))
  if (payout === null) {
    return NextResponse.json({ error: `payout must be between 0 and ${MAX_PAYOUT_USDC}` }, { status: 400 })
  }

  // region / direction / days / threshold are accepted (and echoed) but do not
  // affect the MVP flat pricing formula yet.
  return NextResponse.json({
    region: searchParams.get('region') ?? undefined,
    direction: searchParams.get('direction') ?? undefined,
    days: searchParams.get('days') ?? undefined,
    threshold: searchParams.get('threshold') ?? undefined,
    ...computePremium(payout),
  })
}

export async function POST(request: Request) {
  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
  }

  const payout = validPayout(body.payoutAmount ?? body.payout)
  if (payout === null) {
    return NextResponse.json({ error: `payoutAmount must be between 0 and ${MAX_PAYOUT_USDC}` }, { status: 400 })
  }

  return NextResponse.json(computePremium(payout))
}
