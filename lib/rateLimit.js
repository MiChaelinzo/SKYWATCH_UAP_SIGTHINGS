// Best-effort, per-instance rate limiting for serverless routes.
// NOTE: in-memory state is NOT shared across Vercel instances/regions and
// resets on cold start, so this only blunts bursts from one IP hitting one
// warm instance. Real abuse protection needs a shared store (e.g. Upstash
// Redis / Vercel Firewall rate-limit rules) in front of these routes.
const buckets = globalThis.__skywatchRateLimit || new Map();
globalThis.__skywatchRateLimit = buckets;

export function clientIp(source) {
  const headers = source?.headers || source;
  const get = (name) =>
    typeof headers?.get === 'function' ? headers.get(name) : headers?.[name];
  const forwarded = get('x-forwarded-for');
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  const real = get('x-real-ip');
  if (typeof real === 'string' && real.trim()) return real.trim().slice(0, 64);
  return source?.socket?.remoteAddress || 'unknown';
}

// Returns true when `ip` has exceeded `limit` hits in `windowMs` for `bucket`.
export function rateLimited(bucket, ip, limit, windowMs) {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
    }
    if (buckets.size > 5000) buckets.clear();
  }
  return hits.length > limit;
}
