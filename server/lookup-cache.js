// Short-lived, per-process research cache. Values are plain provider results.
export const normalizeLookupQuery = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function createLookupCache({ maxEntries = 40, ttlMs = 600_000, isUsable = Boolean, now = Date.now } = {}) {
  const results = new Map();
  const pending = new Map();

  return async (key, load) => {
    const hit = results.get(key);
    if (hit) {
      results.delete(key);
      if (hit.expiresAt > now() && isUsable(hit.value)) {
        results.set(key, hit);
        return structuredClone(hit.value);
      }
    }
    if (pending.has(key)) return structuredClone(await pending.get(key));
    // A flood of distinct lookups should not grow the bookkeeping indefinitely.
    // Untracked overflow requests still receive their own answer.
    if (pending.size >= maxEntries) return load();

    const request = Promise.resolve().then(load);
    pending.set(key, request);
    try {
      const value = await request;
      if (isUsable(value)) {
        results.set(key, { value: structuredClone(value), expiresAt: now() + ttlMs });
        if (results.size > maxEntries) results.delete(results.keys().next().value);
      }
      return value;
    } finally {
      pending.delete(key);
    }
  };
}
