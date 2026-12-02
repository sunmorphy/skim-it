import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { incrementRateLimit } from "@/lib/redis";
import { getTrustedClientIp, isLocalOrPrivateIp } from "@/lib/signup-guard";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const HEALTH_OK_TTL_MS = 10_000;
const HEALTH_ERR_TTL_MS = 5_000;
const HEALTH_PROBE_TIMEOUT_MS = 3_000;
const HEALTH_RATE_LIMIT_PER_MIN = 60;

interface HealthSnapshot {
  ok: boolean;
  ts: string;
  expiresAt: number;
}

let cachedHealth: HealthSnapshot | null = null;

function buildHealthResponse(snapshot: HealthSnapshot) {
  if (!snapshot.ok) {
    return NextResponse.json(
      { ok: false },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { ok: true, ts: snapshot.ts },
    { headers: NO_STORE_HEADERS }
  );
}

async function runHealthProbe(): Promise<HealthSnapshot> {
  try {
    const admin = createAdminClient();
    const { error } = await admin
      .from("profiles")
      .select("id")
      .limit(1)
      .abortSignal(AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS));
    const ok = !error;
    const now = Date.now();
    const snapshot: HealthSnapshot = {
      ok,
      ts: new Date(now).toISOString(),
      expiresAt: now + (ok ? HEALTH_OK_TTL_MS : HEALTH_ERR_TTL_MS),
    };
    cachedHealth = snapshot;
    return snapshot;
  } catch {
    const now = Date.now();
    const snapshot: HealthSnapshot = {
      ok: false,
      ts: new Date(now).toISOString(),
      expiresAt: now + HEALTH_ERR_TTL_MS,
    };
    cachedHealth = snapshot;
    return snapshot;
  }
}

export async function GET(request: Request) {
  try {
    const now = Date.now();
    if (cachedHealth && now < cachedHealth.expiresAt) {
      return buildHealthResponse(cachedHealth);
    }

    if (process.env.NODE_ENV !== "development") {
      const ip = getTrustedClientIp(request);
      if (ip && !isLocalOrPrivateIp(ip)) {
        const count = await incrementRateLimit(`health:ip:${ip}`, 60);
        if (count > HEALTH_RATE_LIMIT_PER_MIN) {
          return NextResponse.json(
            { ok: false },
            { status: 429, headers: NO_STORE_HEADERS }
          );
        }
      }
    }

    if (cachedHealth && Date.now() < cachedHealth.expiresAt) {
      return buildHealthResponse(cachedHealth);
    }

    const snapshot = await runHealthProbe();
    return buildHealthResponse(snapshot);
  } catch {
    return NextResponse.json(
      { ok: false },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }
}
