import { isIP } from "node:net";
import domains from "disposable-email-domains";
import {
  getCachedString,
  incrementIpCounter,
  incrementRateLimit,
  setCachedString,
} from "@/lib/redis";

const DISPOSABLE_SET = new Set<string>(domains);
const BLOCKED_TLDS = new Set([
  "local",
  "internal",
  "localhost",
  "lan",
  "home",
  "arpa",
  "example",
  "invalid",
  "test",
  "onion",
]);

const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;

function getMaxSignupsPerIp(): number {
  const parsed = Number(process.env.MAX_SIGNUPS_PER_IP_24H);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
}

function getTrustedProxyHops(): number {
  const parsed = Number(process.env.TRUSTED_PROXY_HOPS);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 10
    ? Math.floor(parsed)
    : 1;
}

function devLog(event: string, details: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") {
    console.info(`[signup-guard] ${event}`, details);
  }
}

export function isAcademicDomain(domain: string): boolean {
  return (
    domain.endsWith(".ac.id") ||
    domain.endsWith(".edu") ||
    domain.endsWith(".edu.id")
  );
}

export function isValidPublicDomain(domain: string): boolean {
  if (!domain || domain.length > 253 || !DOMAIN_PATTERN.test(domain)) {
    return false;
  }
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  return !BLOCKED_TLDS.has(tld);
}

export function extractValidatedEmailDomain(rawEmail: string): {
  email: string;
  domain: string;
} | null {
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 254) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [localPart, domain] = parts;
  if (!localPart || localPart.length > 64 || !LOCAL_PART_PATTERN.test(localPart)) {
    return null;
  }
  if (!isValidPublicDomain(domain)) {
    return null;
  }
  return { email, domain };
}

function matchesDisposableDomainOrParent(domain: string): boolean {
  const labels = domain.split(".");
  for (let i = 0; i <= labels.length - 2; i++) {
    const candidate = labels.slice(i).join(".");
    if (DISPOSABLE_SET.has(candidate)) {
      return true;
    }
  }
  return false;
}

export function isDisposableEmail(email: string): boolean {
  const parsed = extractValidatedEmailDomain(email);
  if (!parsed) return true;
  return matchesDisposableDomainOrParent(parsed.domain);
}

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function isPrivateIpv4Uint32(v: number): boolean {
  const a = (v >>> 24) & 0xff;
  const b = (v >>> 16) & 0xff;
  const c = (v >>> 8) & 0xff;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6ToBigInt(rawIp: string): bigint | null {
  const lower = rawIp.toLowerCase();
  if (lower.includes("%")) return null;
  const halves = lower.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4ToUint32(tok);
        if (v4 === null) return null;
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        groups.push(parseInt(tok, 16));
      }
    }
    return groups;
  };

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!left || !right) return null;

  let fullGroups: number[];
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    fullGroups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    fullGroups = left;
  }

  let acc = BigInt(0);
  for (const g of fullGroups) {
    acc = (acc << BigInt(16)) | BigInt(g);
  }
  return acc;
}

function isValidIpSyntax(ip: string): boolean {
  if (!ip || ip.length > 45 || /\s/.test(ip)) return false;
  return isIP(ip) !== 0;
}

export function isLocalOrPrivateIp(ip: string): boolean {
  const trimmed = ip.trim();
  const v4 = parseIpv4ToUint32(trimmed);
  if (v4 !== null) {
    return isPrivateIpv4Uint32(v4);
  }

  const v6 = parseIpv6ToBigInt(trimmed);
  if (v6 === null) return true;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (v6 === BigInt(0) || v6 === BigInt(1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped) and ::/96 (IPv4-compatible) and 64:ff9b::/96 (NAT64)
  const top96 = v6 >> BigInt(32);
  if (
    top96 === BigInt(0xffff) ||
    top96 === BigInt(0) ||
    top96 === BigInt("0x0064ff9b0000000000000000")
  ) {
    const embeddedV4 = Number(v6 & BigInt(0xffffffff));
    return isPrivateIpv4Uint32(embeddedV4 >>> 0);
  }

  const top16 = Number((v6 >> BigInt(112)) & BigInt(0xffff));
  const top32 = Number((v6 >> BigInt(96)) & BigInt(0xffffffff));

  // fc00::/7 (Unique Local), fe80::/10 (Link-Local), ff00::/8 (Multicast)
  if ((top16 & 0xfe00) === 0xfc00) return true;
  if ((top16 & 0xffc0) === 0xfe80) return true;
  if ((top16 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation) and 100::/64 (Discard)
  if (top32 === 0x20010db8) return true;
  if (v6 >> BigInt(64) === BigInt("0x0100000000000000")) return true;

  return false;
}

function isCloudflareEdgeRuntime(): boolean {
  if (process.env.TRUST_CF_HEADERS === "true") return true;
  if (process.env.TRUST_CF_HEADERS === "false") return false;
  return typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== "undefined";
}

export function getTrustedClientIp(request: Request): string | null {
  if (isCloudflareEdgeRuntime()) {
    const cfIp = request.headers.get("cf-connecting-ip")?.trim().toLowerCase();
    if (cfIp && isValidIpSyntax(cfIp)) {
      return cfIp;
    }
  }

  const trustProxyHeaders =
    process.env.TRUST_PROXY_HEADERS === "true" ||
    process.env.NODE_ENV === "development";

  if (trustProxyHeaders) {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      const entries = forwarded
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (entries.length > 0) {
        // Read from the right using configured proxy hop count so client-prepended values are ignored.
        const hops = getTrustedProxyHops();
        const candidate = entries[Math.max(0, entries.length - hops)];
        if (candidate && isValidIpSyntax(candidate)) return candidate;
      }
    }

    const realIp = request.headers.get("x-real-ip")?.trim().toLowerCase();
    if (realIp && isValidIpSyntax(realIp)) {
      return realIp;
    }
  }

  return null;
}

const DOH_ENDPOINTS = [
  "https://dns.google/resolve",
  "https://cloudflare-dns.com/dns-query",
];

async function queryDohAnswers(
  name: string,
  type: "MX" | "A" | "AAAA"
): Promise<{ ok: boolean; status?: number; answers: { type?: number; data?: string }[] }> {
  for (const endpoint of DOH_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(
        `${endpoint}?name=${encodeURIComponent(name)}&type=${type}`,
        {
          headers: { Accept: "application/dns-json" },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        Status?: number;
        Answer?: { type?: number; data?: string }[];
      };
      return {
        ok: true,
        status: typeof data.Status === "number" ? data.Status : undefined,
        answers: Array.isArray(data.Answer) ? data.Answer : [],
      };
    } catch {
      continue;
    }
  }
  return { ok: false, answers: [] };
}

async function hasValidPublicMxRecord(
  domain: string
): Promise<"valid" | "invalid" | "unavailable"> {
  const mxRes = await queryDohAnswers(domain, "MX");
  if (!mxRes.ok) {
    devLog("mx-check", { domain, valid: false, reason: "doh-unavailable" });
    return "unavailable";
  }

  // DNS Status 3 = NXDOMAIN (domain does not exist).
  if (mxRes.status === 3) {
    devLog("mx-check", { domain, valid: false, reason: "nxdomain" });
    return "invalid";
  }

  const exchanges: string[] = [];
  for (const ans of mxRes.answers) {
    if (ans.type !== 15) continue;
    const raw = (ans.data || "").trim();
    const parts = raw.split(/\s+/);
    const host = (parts[1] || "").replace(/\.$/, "").toLowerCase();
    if (host && host !== "." && isValidPublicDomain(host)) {
      exchanges.push(host);
    }
  }

  if (exchanges.length === 0) {
    devLog("mx-check", { domain, valid: false, reason: "no-mx" });
    return "invalid";
  }

  let anyLookupSucceeded = false;
  for (const host of exchanges.slice(0, 2)) {
    const aRes = await queryDohAnswers(host, "A");
    if (aRes.ok) {
      anyLookupSucceeded = true;
      const publicIps = aRes.answers
        .filter((a) => a.type === 1)
        .map((a) => (a.data || "").trim())
        .filter((ip) => isValidIpSyntax(ip) && !isLocalOrPrivateIp(ip));
      if (publicIps.length > 0) {
        devLog("mx-check", { domain, host, valid: true });
        return "valid";
      }
    }

    const aaaaRes = await queryDohAnswers(host, "AAAA");
    if (aaaaRes.ok) {
      anyLookupSucceeded = true;
      const publicV6 = aaaaRes.answers
        .filter((a) => a.type === 28)
        .map((a) => (a.data || "").trim())
        .filter((ip) => isValidIpSyntax(ip) && !isLocalOrPrivateIp(ip));
      if (publicV6.length > 0) {
        devLog("mx-check", { domain, host, valid: true });
        return "valid";
      }
    }
  }

  if (!anyLookupSucceeded) {
    devLog("mx-check", { domain, valid: false, reason: "mx-host-doh-unavailable" });
    return "unavailable";
  }

  devLog("mx-check", { domain, valid: false, reason: "non-public-mx" });
  return "invalid";
}

async function checkIpReputation(
  ip: string
): Promise<{ isProxyOrHosting: boolean }> {
  const cacheKey = `rep:ip:${ip}`;
  const cached = await getCachedString(cacheKey);
  if (cached === "1") return { isProxyOrHosting: true };
  if (cached === "0") return { isProxyOrHosting: false };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(
      `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,security`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return { isProxyOrHosting: false };
    const data = (await res.json()) as {
      success?: boolean;
      security?: {
        vpn?: boolean;
        proxy?: boolean;
        tor?: boolean;
        hosting?: boolean;
      };
    };
    if (!data.success) return { isProxyOrHosting: false };
    const isRisky = Boolean(
      data.security?.vpn ||
        data.security?.proxy ||
        data.security?.tor ||
        data.security?.hosting
    );
    await setCachedString(cacheKey, isRisky ? "1" : "0", 3600);
    return { isProxyOrHosting: isRisky };
  } catch {
    return { isProxyOrHosting: false };
  }
}

export interface SignupGuardResult {
  allowed: boolean;
  status: number;
  reason?: string;
}

export async function checkSignupProbeRateLimit(
  request: Request
): Promise<SignupGuardResult> {
  const ip = getTrustedClientIp(request);
  const isDevLocal =
    process.env.NODE_ENV === "development" && (!ip || isLocalOrPrivateIp(ip));

  if (isDevLocal) {
    return { allowed: true, status: 200 };
  }

  if (!ip || isLocalOrPrivateIp(ip)) {
    return {
      allowed: false,
      status: 503,
      reason:
        "Layanan pendaftaran belum dapat memverifikasi alamat jaringan Anda. Silakan coba lagi nanti.",
    };
  }

  const probeCount = await incrementRateLimit(`auth:probe:${ip}`, 60);
  if (probeCount > 15) {
    return {
      allowed: false,
      status: 429,
      reason:
        "Terlalu banyak percobaan dalam waktu singkat. Silakan tunggu satu menit lalu coba lagi.",
    };
  }

  return { allowed: true, status: 200 };
}

export async function validateSignupRequest(
  request: Request,
  rawEmail: string,
  options: { consumeDailyQuota: boolean; skipProbeCheck?: boolean }
): Promise<SignupGuardResult> {
  const ip = getTrustedClientIp(request);
  const isDevLocal =
    process.env.NODE_ENV === "development" && (!ip || isLocalOrPrivateIp(ip));

  if (!options.skipProbeCheck) {
    const probe = await checkSignupProbeRateLimit(request);
    if (!probe.allowed) {
      return probe;
    }
  } else if (!isDevLocal && (!ip || isLocalOrPrivateIp(ip))) {
    return {
      allowed: false,
      status: 503,
      reason:
        "Layanan pendaftaran belum dapat memverifikasi alamat jaringan Anda. Silakan coba lagi nanti.",
    };
  }

  const parsed = extractValidatedEmailDomain(rawEmail);
  if (!parsed) {
    devLog("rejected", { reason: "invalid-format" });
    return {
      allowed: false,
      status: 400,
      reason:
        "Format email kurang tepat. Pastikan penulisan alamat email Anda sudah benar.",
    };
  }

  const { domain } = parsed;
  const academic = isAcademicDomain(domain);

  if (matchesDisposableDomainOrParent(domain)) {
    devLog("rejected", { domain, check: "disposable-local" });
    return {
      allowed: false,
      status: 400,
      reason:
        "Alamat email sementara tidak bisa digunakan. Silakan pakai email pribadi (seperti Gmail) atau email kampus Anda.",
    };
  }

  const kickboxCacheKey = `disposable:domain:${domain}`;
  const cachedDisposable = await getCachedString(kickboxCacheKey);
  if (cachedDisposable === "1") {
    return {
      allowed: false,
      status: 400,
      reason:
        "Alamat email sementara tidak bisa digunakan. Silakan pakai email pribadi (seperti Gmail) atau email kampus Anda.",
    };
  }

  if (cachedDisposable !== "0") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(
        `https://open.kickbox.com/v1/disposable/${encodeURIComponent(domain)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { disposable?: boolean };
        const isDisp = Boolean(data.disposable);
        await setCachedString(kickboxCacheKey, isDisp ? "1" : "0", 86400);
        if (isDisp) {
          return {
            allowed: false,
            status: 400,
            reason:
              "Alamat email sementara tidak bisa digunakan. Silakan pakai email pribadi (seperti Gmail) atau email kampus Anda.",
          };
        }
      }
    } catch {
      devLog("kickbox-check", { domain, fallback: "timeout-or-error" });
    }
  }

  const mxStatus = await hasValidPublicMxRecord(domain);
  if (mxStatus === "invalid") {
    devLog("rejected", { domain, check: "mx-missing" });
    return {
      allowed: false,
      status: 400,
      reason:
        "Alamat email ini sepertinya tidak aktif atau domain tidak ditemukan. Silakan periksa kembali email Anda.",
    };
  }
  if (mxStatus === "unavailable") {
    devLog("rejected", { domain, check: "mx-doh-unavailable" });
    return {
      allowed: false,
      status: 503,
      reason:
        "Layanan verifikasi domain email sedang sibuk. Silakan coba beberapa saat lagi.",
    };
  }

  if (!isDevLocal && ip && !isLocalOrPrivateIp(ip)) {
    const rep = await checkIpReputation(ip);
    if (rep.isProxyOrHosting && !academic) {
      return {
        allowed: false,
        status: 403,
        reason:
          "Pendaftaran tidak bisa diproses dari jaringan VPN. Matikan VPN Anda terlebih dahulu atau gunakan email kampus.",
      };
    }

    if (options.consumeDailyQuota) {
      const maxSignupsPerIp = getMaxSignupsPerIp();
      const ipCount = await incrementIpCounter(ip, 86400);
      if (ipCount > maxSignupsPerIp) {
        return {
          allowed: false,
          status: 429,
          reason:
            "Terlalu banyak pendaftaran dari jaringan Wi-Fi/internet ini hari ini. Silakan coba lagi besok.",
        };
      }
    }
  }

  devLog("allowed", { domain });
  return { allowed: true, status: 200 };
}
