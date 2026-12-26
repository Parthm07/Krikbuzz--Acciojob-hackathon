import type { FastifyRequest } from 'fastify';

/** The fan's own address. Render sits behind Cloudflare, which always sets this header itself, so a fan cannot fake it there. Anywhere else it could be faked and is ignored. */
export function addressOf(req: FastifyRequest): string {
  const fromCloudflare = process.env.RENDER && req.headers['cf-connecting-ip'];
  return typeof fromCloudflare === 'string' ? fromCloudflare : req.ip;
}

/** Allows `max` actions per key in any `ms` milliseconds. `forget` starts a key again from zero. */
export function limiter(max: number, ms: number) {
  const times = new Map<string, number[]>();
  const allow = (key: string, now = Date.now()): boolean => {
    const recent = (times.get(key) ?? []).filter((t) => now - t < ms);
    if (recent.length >= max) return false;
    recent.push(now);
    times.delete(key);
    times.set(key, recent);   // moved to the end, so the first keys are always the quietest
    for (const [old, list] of times) { if (now - list.at(-1)! < ms) break; times.delete(old); }
    return true;
  };
  return Object.assign(allow, { forget: (key: string) => { times.delete(key); } });
}
