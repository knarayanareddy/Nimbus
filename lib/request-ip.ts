/**
 * Resolve the client address for rate limiting.
 * Forwarded headers are attacker-controlled unless the deployment sits behind
 * a trusted proxy and explicitly opts in with TRUST_PROXY=true.
 */
export function getClientIp(headers: Headers, directIp?: string | null): string {
  const trustProxy = process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1';
  if (trustProxy) {
    const cfIp = headers.get('cf-connecting-ip')?.trim();
    if (cfIp) return cfIp;

    const realIp = headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;

    const xff = headers.get('x-forwarded-for');
    if (xff) {
      const first = xff.split(',').map((part) => part.trim()).find(Boolean);
      if (first) return first;
    }
  }

  const direct = directIp?.trim();
  return direct || 'unknown';
}
