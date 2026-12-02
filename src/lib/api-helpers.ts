import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptApiKey } from "@/lib/crypto";
import { incrementRateLimit } from "@/lib/redis";
import type { AiConfig, AiProvider } from "@/lib/ai";

export { isDisposableEmail } from "@/lib/signup-guard";

export const FREE_MONTHLY_CREDITS = 5;
export const PAID_MONTHLY_CREDITS = 150;
export const FREE_MAX_SUBJECTS = 3;
export const FREE_MAX_UPLOAD_CHARS = 45000;

export async function readBodyTextWithLimit(
  request: Request,
  maxBytes: number,
  tooLargeMessage = "Ukuran payload melebihi batas yang diizinkan."
): Promise<{ ok: true; text: string } | { ok: false; status: 413; error: string }> {
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, status: 413, error: tooLargeMessage };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: tooLargeMessage };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder("utf-8").decode(combined) };
}

export async function readJsonWithLimit<T = unknown>(
  request: Request,
  maxBytes: number,
  options: { allowEmpty?: boolean; tooLargeMessage?: string } = {}
): Promise<
  { ok: true; data: T } | { ok: false; status: 400 | 413; error: string }
> {
  const bodyRes = await readBodyTextWithLimit(
    request,
    maxBytes,
    options.tooLargeMessage
  );
  if (!bodyRes.ok) {
    return bodyRes;
  }

  if (!bodyRes.text.trim()) {
    if (options.allowEmpty) {
      return { ok: true, data: {} as T };
    }
    return { ok: false, status: 400, error: "Payload JSON tidak valid." };
  }

  try {
    const parsed = JSON.parse(bodyRes.text) as T;
    if (options.allowEmpty && (parsed === null || typeof parsed !== "object")) {
      return { ok: true, data: {} as T };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: "Payload JSON tidak valid." };
  }
}

export async function getAuthenticatedContext() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      supabase,
      user: null,
      error: "Sesi Anda sudah berakhir. Silakan masuk kembali.",
    };
  }

  return { supabase, user, error: null };
}

export function buildPlatformFallbackChain(planTier: "free" | "paid"): AiConfig[] {
  const chain: AiConfig[] = [];

  if (
    planTier === "paid" &&
    process.env.PLATFORM_PRO_PAID_ENABLED === "true" &&
    process.env.PLATFORM_OPENROUTER_API_KEY
  ) {
    chain.push({
      provider: "openrouter",
      apiKey: process.env.PLATFORM_OPENROUTER_API_KEY,
      model: process.env.PLATFORM_PRO_MODEL || "openai/gpt-4o-mini",
    });
  }

  if (process.env.PLATFORM_GEMINI_API_KEY) {
    chain.push({
      provider: "gemini",
      apiKey: process.env.PLATFORM_GEMINI_API_KEY,
    });
  }
  if (process.env.PLATFORM_CEREBRAS_API_KEY) {
    chain.push({
      provider: "cerebras",
      apiKey: process.env.PLATFORM_CEREBRAS_API_KEY,
    });
  }
  if (process.env.PLATFORM_GROQ_API_KEY) {
    chain.push({
      provider: "groq",
      apiKey: process.env.PLATFORM_GROQ_API_KEY,
    });
  }

  if (process.env.PLATFORM_AI_API_KEY) {
    const provider = (["gemini", "cerebras", "groq", "openrouter", "azure"].includes(
      process.env.PLATFORM_AI_PROVIDER || ""
    )
      ? process.env.PLATFORM_AI_PROVIDER
      : "openrouter") as AiProvider;

    chain.push({
      provider,
      apiKey: process.env.PLATFORM_AI_API_KEY,
      model: process.env.PLATFORM_AI_MODEL || undefined,
      endpoint: process.env.PLATFORM_AI_ENDPOINT || undefined,
    });
  }

  return chain;
}

export interface ResolvedAiResult {
  configs: AiConfig[];
  aiMode: "platform" | "byok";
  planTier: "free" | "paid";
  creditReserved: boolean;
  creditsCharged: number;
  error: string | null;
}

export async function resolveUserAiConfig(
  _supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  creditCost = 1,
  options: { requiredMode?: "platform" | "byok" } = {}
): Promise<ResolvedAiResult> {
  const safeCost = Math.max(0, Math.floor(creditCost));
  const rateWeight = Math.max(1, safeCost);
  const aiCallsPerMin = await incrementRateLimit(`ai:user:${userId}`, 60, rateWeight);
  if (aiCallsPerMin > 25) {
    return {
      configs: [],
      aiMode: "platform",
      planTier: "free",
      creditReserved: false,
      creditsCharged: 0,
      error: "Terlalu banyak permintaan AI dalam satu menit. Coba lagi sebentar.",
    };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("ai_mode, ai_provider, encrypted_api_key, plan_tier")
    .eq("id", userId)
    .maybeSingle();

  const aiMode = profile?.ai_mode === "byok" ? "byok" : "platform";
  const planTier = profile?.plan_tier === "paid" ? "paid" : "free";

  if (options.requiredMode && aiMode !== options.requiredMode) {
    return {
      configs: [],
      aiMode,
      planTier,
      creditReserved: false,
      creditsCharged: 0,
      error:
        options.requiredMode === "byok"
          ? "Sesi ini dibuat dengan mode API Key Sendiri (BYOK). Aktifkan mode BYOK di Pengaturan untuk melanjutkannya."
          : "Sesi ini menggunakan mode AI Bawaan. Aktifkan mode AI Bawaan di Pengaturan untuk melanjutkannya.",
    };
  }

  if (aiMode === "byok") {
    if (!profile?.encrypted_api_key) {
      return {
        configs: [],
        aiMode,
        planTier,
        creditReserved: false,
        creditsCharged: 0,
        error:
          "Anda memilih mode API Key Sendiri (BYOK), tetapi API Key belum diatur di halaman Pengaturan.",
      };
    }

    try {
      const apiKey = decryptApiKey(profile.encrypted_api_key, userId);
      const provider = (["gemini", "cerebras", "groq", "openrouter"].includes(
        profile.ai_provider || ""
      )
        ? profile.ai_provider
        : "gemini") as AiProvider;

      return {
        configs: [{ provider, apiKey }],
        aiMode,
        planTier,
        creditReserved: false,
        creditsCharged: 0,
        error: null,
      };
    } catch {
      return {
        configs: [],
        aiMode,
        planTier,
        creditReserved: false,
        creditsCharged: 0,
        error: "API Key Anda perlu diperbarui. Silakan masukkan ulang di halaman Pengaturan.",
      };
    }
  }

  try {
    const { data: rpcRows, error: rpcError } = await admin.rpc(
      "consume_platform_credits_atomic",
      {
        p_user_id: userId,
        p_amount: safeCost,
        p_free_limit: FREE_MONTHLY_CREDITS,
        p_paid_limit: PAID_MONTHLY_CREDITS,
      }
    );

    const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    if (rpcError || !row) {
      console.error("[api-helpers] consume_platform_credits_atomic error:", rpcError);
      return {
        configs: [],
        aiMode,
        planTier,
        creditReserved: false,
        creditsCharged: 0,
        error: "Gagal memeriksa kuota kredit AI. Silakan coba lagi sebentar.",
      };
    }

    const effectiveTier: "free" | "paid" =
      row.plan_tier === "paid" ? "paid" : "free";

    if (!row.allowed) {
      if (row.ai_mode && row.ai_mode !== "platform") {
        return {
          configs: [],
          aiMode: "byok",
          planTier: effectiveTier,
          creditReserved: false,
          creditsCharged: 0,
          error: "Mode AI berubah saat memproses permintaan. Silakan coba lagi.",
        };
      }
      return {
        configs: [],
        aiMode,
        planTier: effectiveTier,
        creditReserved: false,
        creditsCharged: 0,
        error: `Kuota AI Bawaan bulan ini habis (${row.credits_used}/${row.credits_limit} kredit). Upgrade ke Pass Ujian atau pakai API Key Sendiri (BYOK).`,
      };
    }

    const chain = buildPlatformFallbackChain(effectiveTier);
    if (chain.length === 0) {
      if (row.charged && safeCost > 0) {
        await refundPlatformCredit(userId, safeCost);
      }
      return {
        configs: [],
        aiMode,
        planTier: effectiveTier,
        creditReserved: false,
        creditsCharged: 0,
        error:
          "AI Bawaan sedang belum aktif. Silakan pakai API Key sendiri di halaman Pengaturan.",
      };
    }

    const charged = Boolean(row.charged) && safeCost > 0;
    return {
      configs: chain,
      aiMode: "platform",
      planTier: effectiveTier,
      creditReserved: charged,
      creditsCharged: charged ? safeCost : 0,
      error: null,
    };
  } catch (err) {
    console.error("[api-helpers] Credit check failed:", err);
    return {
      configs: [],
      aiMode,
      planTier,
      creditReserved: false,
      creditsCharged: 0,
      error: "Layanan kredit AI sedang tidak tersedia. Silakan coba lagi nanti.",
    };
  }
}

export async function refundPlatformCredit(userId: string, amount = 1) {
  const safeAmount = Math.floor(amount);
  if (safeAmount <= 0) return;
  try {
    const admin = createAdminClient();
    const { error } = await admin.rpc("refund_platform_credits", {
      p_user_id: userId,
      p_amount: safeAmount,
    });
    if (error) {
      console.error("[api-helpers] refund_platform_credits error:", error);
    }
  } catch (err) {
    console.error("[api-helpers] refundPlatformCredit failed:", err);
  }
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
