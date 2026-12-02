import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readJsonWithLimit } from "@/lib/api-helpers";
import {
  checkSignupProbeRateLimit,
  validateSignupRequest,
} from "@/lib/signup-guard";

const registerSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(1, "Nama lengkap wajib diisi.")
    .max(120, "Nama lengkap terlalu panjang."),
  email: z
    .string()
    .trim()
    .min(3, "Email wajib diisi.")
    .max(254, "Alamat email terlalu panjang."),
  password: z
    .string()
    .min(6, "Kata sandi minimal 6 karakter.")
    .max(128, "Kata sandi terlalu panjang."),
});

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const MAX_REGISTER_BODY_BYTES = 4 * 1024;

export async function POST(request: Request) {
  const probe = await checkSignupProbeRateLimit(request);
  if (!probe.allowed) {
    return NextResponse.json(
      { error: probe.reason || "Pendaftaran tidak dapat diproses." },
      { status: probe.status, headers: NO_STORE_HEADERS }
    );
  }

  const bodyRes = await readJsonWithLimit(request, MAX_REGISTER_BODY_BYTES, {
    tooLargeMessage: "Ukuran data pendaftaran terlalu besar.",
  });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = registerSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Data pendaftaran tidak valid.";
    return NextResponse.json(
      { error: firstIssue },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { full_name, email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase();
  const guard = await validateSignupRequest(request, normalizedEmail, {
    consumeDailyQuota: true,
    skipProbeCheck: true,
  });

  if (!guard.allowed) {
    return NextResponse.json(
      { error: guard.reason || "Pendaftaran tidak dapat diproses." },
      { status: guard.status, headers: NO_STORE_HEADERS }
    );
  }

  // Issue a short-lived single-use DB attestation verified by trg_guard_disposable_signup on auth.users.
  const admin = createAdminClient();
  const attestationToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto
    .createHash("sha256")
    .update(attestationToken)
    .digest("hex");
  const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();

  const { error: attError } = await admin.from("signup_attestations").upsert(
    {
      email: normalizedEmail,
      token_hash: tokenHash,
      expires_at: expiresAt,
    },
    { onConflict: "email" }
  );

  if (attError) {
    console.error("[auth/register] Failed to create signup attestation:", attError);
    return NextResponse.json(
      { error: "Layanan pendaftaran sedang tidak tersedia. Coba beberapa saat lagi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = await createClient();
    const { data, error: authError } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name,
          signup_attestation: attestationToken,
        },
      },
    });

    if (authError) {
      const msg = authError.message.toLowerCase();
      if (msg.includes("rate limit")) {
        return NextResponse.json(
          {
            error:
              "Permintaan pendaftaran sedang dibatasi sementara. Silakan tunggu beberapa menit lalu coba lagi.",
          },
          { status: 429, headers: NO_STORE_HEADERS }
        );
      }
      if (msg.includes("disposable") || msg.includes("sementara")) {
        return NextResponse.json(
          {
            error:
              "Alamat email sementara tidak bisa digunakan. Silakan pakai email pribadi (seperti Gmail) atau email kampus Anda.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        {
          error:
            "Pendaftaran belum berhasil. Pastikan data valid atau masuk jika Anda sudah memiliki akun.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { ok: true, has_session: Boolean(data.session) },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } finally {
    await admin
      .from("signup_attestations")
      .delete()
      .eq("email", normalizedEmail)
      .eq("token_hash", tokenHash);
  }
}
