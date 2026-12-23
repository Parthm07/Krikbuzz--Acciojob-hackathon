/** Allows `max` actions per key in any `ms` milliseconds. */
export function limiter(max: number, ms: number) {
  const times = new Map<string, number[]>();
  return (key: string, now = Date.now()): boolean => {
    const recent = (times.get(key) ?? []).filter((t) => now - t < ms);
    if (recent.length >= max) return false;
    recent.push(now);
    times.delete(key);
    times.set(key, recent);   // moved to the end, so the first keys are always the quietest
    for (const [old, list] of times) { if (now - list.at(-1)! < ms) break; times.delete(old); }
    return true;
  };
}
