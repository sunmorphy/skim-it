import { NextResponse } from "next/server";
import {
  buildPlatformFallbackChain,
  FREE_MONTHLY_CREDITS,
  getAuthenticatedContext,
  PAID_MONTHLY_CREDITS,
  readJsonWithLimit,
} from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptApiKey } from "@/lib/crypto";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select(
      "full_name, nim, ai_mode, ai_provider, encrypted_api_key, plan_tier, platform_credits_used"
    )
    .eq("id", user.id)
    .maybeSingle();

  const planTier = profile?.plan_tier === "paid" ? "paid" : "free";
  const creditsLimit =
    planTier === "paid" ? PAID_MONTHLY_CREDITS : FREE_MONTHLY_CREDITS;

  return NextResponse.json(
    {
      email: user.email,
      full_name: profile?.full_name ?? "",
      nim: profile?.nim ?? "",
      ai_mode: profile?.ai_mode === "byok" ? "byok" : "platform",
      ai_provider: profile?.ai_provider ?? "gemini",
      has_api_key: Boolean(profile?.encrypted_api_key),
      plan_tier: planTier,
      platform_credits_used: profile?.platform_credits_used ?? 0,
      platform_credits_limit: creditsLimit,
      platform_ai_available: buildPlatformFallbackChain(planTier).length > 0,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const bodyRes = await readJsonWithLimit<{
    api_key?: string;
    full_name?: string;
    nim?: string;
    ai_mode?: string;
    ai_provider?: string;
  }>(request, 8 * 1024, { allowEmpty: true });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const body = bodyRes.data;

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.full_name === "string") {
    updates.full_name = body.full_name.trim().slice(0, 120);
  }
  if (typeof body.nim === "string") {
    updates.nim = body.nim.trim().slice(0, 40);
  }
  if (body.ai_mode === "platform" || body.ai_mode === "byok") {
    updates.ai_mode = body.ai_mode;
  }
  if (
    body.ai_provider === "gemini" ||
    body.ai_provider === "cerebras" ||
    body.ai_provider === "groq" ||
    body.ai_provider === "openrouter"
  ) {
    updates.ai_provider = body.ai_provider;
  }
  if (typeof body.api_key === "string" && body.api_key.trim().length > 0) {
    const trimmed = body.api_key.trim();
    if (trimmed.length < 16 || trimmed.length > 512) {
      return NextResponse.json(
        { error: "Format API Key tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    try {
      updates.encrypted_api_key = encryptApiKey(trimmed, user.id);
    } catch (err) {
      console.error("[settings/api-key] Encryption failed:", err);
      return NextResponse.json(
        { error: "Konfigurasi enkripsi server belum siap. Hubungi administrator." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
  }

  const admin = createAdminClient();
  const { error: upsertError } = await admin
    .from("profiles")
    .upsert({ id: user.id, ...updates }, { onConflict: "id" });

  if (upsertError) {
    console.error("[settings/api-key] Supabase upsert error:", upsertError);
    return NextResponse.json(
      { error: "Gagal menyimpan pengaturan profil." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}

export async function DELETE() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { error: updateError } = await admin
    .from("profiles")
    .update({ encrypted_api_key: null, updated_at: new Date().toISOString() })
    .eq("id", user.id);

  if (updateError) {
    console.error("[settings/api-key] Supabase delete key error:", updateError);
    return NextResponse.json(
      { error: "Gagal menghapus API key." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
