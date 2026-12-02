const MAX_NAMESPACE_ENTRIES = 2000;
const MAX_COUNTER_NAMESPACES = 64;
const REDIS_FETCH_TIMEOUT_MS = 3000;

const memoryCooldowns = new Map<string, number>();
const memoryCache = new Map<string, { value: string; expiresAt: number }>();
const memoryCounterNamespaces = new Map<
  string,
  Map<string, { count: number; expiresAt: number }>
>();
let warnedMissingUpstash = false;

const ATOMIC_INCR_EXPIRE_LUA =
  "local c = redis.call('INCRBY', KEYS[1], tonumber(ARGV[2])); if c == tonumber(ARGV[2]) or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])); end; return c;";

function getUpstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    if (!warnedMissingUpstash && process.env.NODE_ENV === "production") {
      warnedMissingUpstash = true;
      console.warn(
        "[redis] UPSTASH_REDIS_REST_URL/TOKEN belum diatur; rate limit memakai fallback memori per-isolate."
      );
    }
    return null;
  }
  return { url: url.replace(/\/$/, ""), token };
}

function getNamespace(key: string): string {
  const idx = key.indexOf(":");
  if (idx <= 0) return "default";
  const first = key.slice(0, idx);
  const secondIdx = key.indexOf(":", idx + 1);
  if (secondIdx > idx + 1) {
    const second = key.slice(idx + 1, secondIdx);
    // Reject 1-4 hex-digit segments so IPv6 hextets never spawn separate namespaces.
    if (/^[a-z][a-z0-9_-]{0,23}$/.test(second) && !/^[0-9a-f]{1,4}$/.test(second)) {
      return `${first}:${second}`;
    }
  }
  return first;
}

function getCounterMap(namespace: string) {
  let map = memoryCounterNamespaces.get(namespace);
  if (map) return map;

  if (memoryCounterNamespaces.size >= MAX_COUNTER_NAMESPACES) {
    const now = Date.now();
    for (const [ns, existingMap] of memoryCounterNamespaces) {
      for (const [k, v] of existingMap) {
        if (now > v.expiresAt) {
          existingMap.delete(k);
        }
      }
      if (existingMap.size === 0) {
        memoryCounterNamespaces.delete(ns);
      }
    }
  }

  const targetNamespace =
    memoryCounterNamespaces.size >= MAX_COUNTER_NAMESPACES ? "default" : namespace;
  map = memoryCounterNamespaces.get(targetNamespace);
  if (!map) {
    map = new Map();
    memoryCounterNamespaces.set(targetNamespace, map);
  }
  return map;
}

function pruneMapIfNeeded<T>(
  map: Map<string, T>,
  isExpired: (value: T, now: number) => boolean
) {
  if (map.size <= MAX_NAMESPACE_ENTRIES) return;
  const now = Date.now();
  for (const [k, v] of map) {
    if (isExpired(v, now)) {
      map.delete(k);
    }
  }
  if (map.size > MAX_NAMESPACE_ENTRIES) {
    const excess = map.size - MAX_NAMESPACE_ENTRIES;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export async function isProviderOnCooldown(provider: string): Promise<boolean> {
  const key = `provider:${provider}:cooldown`;
  const upstash = getUpstashConfig();

  if (upstash) {
    try {
      const res = await fetch(`${upstash.url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${upstash.token}` },
        signal: AbortSignal.timeout(REDIS_FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        return data.result !== null && data.result !== undefined;
      }
    } catch {
      // Fallback to local isolate memory if Upstash is unreachable.
    }
  }

  const until = memoryCooldowns.get(key) ?? 0;
  if (Date.now() < until) return true;
  memoryCooldowns.delete(key);
  return false;
}

export async function setProviderCooldown(
  provider: string,
  seconds = 60
): Promise<void> {
  const key = `provider:${provider}:cooldown`;
  pruneMapIfNeeded(memoryCooldowns, (until, now) => now >= until);
  memoryCooldowns.set(key, Date.now() + seconds * 1000);

  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      await fetch(
        `${upstash.url}/set/${encodeURIComponent(key)}/1/EX/${seconds}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${upstash.token}` },
          signal: AbortSignal.timeout(REDIS_FETCH_TIMEOUT_MS),
        }
      );
    } catch {
      // Local cooldown remains active if Upstash fails.
    }
  }
}

export async function getCachedString(key: string): Promise<string | null> {
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      const res = await fetch(`${upstash.url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${upstash.token}` },
        signal: AbortSignal.timeout(REDIS_FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        if (typeof data.result === "string") return data.result;
        return null;
      }
    } catch {
      // Fallback to isolate cache.
    }
  }

  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

export async function setCachedString(
  key: string,
  value: string,
  seconds: number
): Promise<void> {
  const safeTtl = Math.max(1, Math.floor(seconds));
  pruneMapIfNeeded(memoryCache, (e, now) => now > e.expiresAt);
  memoryCache.set(key, { value, expiresAt: Date.now() + safeTtl * 1000 });

  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      await fetch(
        `${upstash.url}/set/${encodeURIComponent(key)}/${encodeURIComponent(value)}/EX/${safeTtl}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${upstash.token}` },
          signal: AbortSignal.timeout(REDIS_FETCH_TIMEOUT_MS),
        }
      );
    } catch {
      // Keep local isolate cache entry.
    }
  }
}

export async function incrementRateLimit(
  key: string,
  windowSeconds = 60,
  incrementBy = 1
): Promise<number> {
  const safeWindow = Math.max(1, Math.floor(windowSeconds));
  const safeDelta = Math.max(1, Math.floor(incrementBy));
  const upstash = getUpstashConfig();

  if (upstash) {
    try {
      const res = await fetch(upstash.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${upstash.token}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(REDIS_FETCH_TIMEOUT_MS),
        body: JSON.stringify([
          "EVAL",
          ATOMIC_INCR_EXPIRE_LUA,
          "1",
          key,
          String(safeWindow),
          String(safeDelta),
        ]),
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: number };
        const parsed = Number(data.result);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback to namespace-isolated isolate memory if Upstash is unreachable.
    }
  }

  const now = Date.now();
  const bucketMap = getCounterMap(getNamespace(key));
  pruneMapIfNeeded(bucketMap, (entry, t) => t > entry.expiresAt);
  const entry = bucketMap.get(key);
  if (!entry || now > entry.expiresAt) {
    bucketMap.set(key, {
      count: safeDelta,
      expiresAt: now + safeWindow * 1000,
    });
    return safeDelta;
  }
  entry.count += safeDelta;
  return entry.count;
}

export async function incrementIpCounter(
  ip: string,
  windowSeconds = 86400
): Promise<number> {
  return incrementRateLimit(`signup:ip:${ip}`, windowSeconds);
}
