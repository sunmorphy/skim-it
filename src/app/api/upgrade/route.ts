import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateDynamicQris } from "@/lib/qris";
import { incrementRateLimit } from "@/lib/redis";

const PASS_UJIAN_BASE_AMOUNT = 15000;
const ORDER_TTL_MS = 24 * 60 * 60 * 1000;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  await admin
    .from("payment_orders")
    .update({ status: "rejected" })
    .eq("user_id", user.id)
    .eq("status", "pending")
    .lt("expires_at", nowIso);

  const [{ data: profile }, { data: orders }] = await Promise.all([
    admin
      .from("profiles")
      .select("plan_tier")
      .eq("id", user.id)
      .maybeSingle(),
    admin
      .from("payment_orders")
      .select(
        "id, plan_tier, base_amount, unique_code, total_amount, qris_payload, status, created_at, expires_at, verified_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  return NextResponse.json(
    {
      plan_tier: profile?.plan_tier === "paid" ? "paid" : "free",
      qris_configured: Boolean(process.env.STATIC_QRIS_STRING),
      orders: orders ?? [],
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const rateCount = await incrementRateLimit(`upgrade:user:${user.id}`, 3600);
  if (rateCount > 5) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan pembuatan QRIS. Coba lagi nanti." },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  const staticQris = process.env.STATIC_QRIS_STRING?.trim();
  if (!staticQris) {
    return NextResponse.json(
      {
        error:
          "Pembayaran QRIS belum tersedia saat ini. Silakan coba lagi nanti.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("plan_tier")
    .eq("id", user.id)
    .maybeSingle();

  if (profile?.plan_tier === "paid") {
    return NextResponse.json(
      { error: "Akun Anda sudah aktif pada paket Pass Ujian." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const nowIso = new Date().toISOString();

  // Expire stale pending orders globally to free up unique_code values.
  await admin
    .from("payment_orders")
    .update({ status: "rejected" })
    .eq("status", "pending")
    .lt("expires_at", nowIso);

  // Reuse an active pending order for this user rather than minting duplicates.
  const { data: existingPending } = await admin
    .from("payment_orders")
    .select("*")
    .eq("user_id", user.id)
    .eq("status", "pending")
    .gte("expires_at", nowIso)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingPending) {
    return NextResponse.json(
      { order: existingPending },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const { data: activePendingRows } = await admin
    .from("payment_orders")
    .select("unique_code")
    .eq("status", "pending")
    .gte("expires_at", nowIso);

  const usedCodes = new Set((activePendingRows ?? []).map((r) => r.unique_code));
  const expiresAt = new Date(Date.now() + ORDER_TTL_MS).toISOString();

  for (let attempt = 0; attempt < 10; attempt++) {
    let uniqueCode = crypto.randomInt(1, 1000);
    if (usedCodes.has(uniqueCode)) {
      let foundFree = false;
      for (let probe = 0; probe < 50; probe++) {
        const candidate = crypto.randomInt(1, 1000);
        if (!usedCodes.has(candidate)) {
          uniqueCode = candidate;
          foundFree = true;
          break;
        }
      }
      if (!foundFree) break;
    }

    const totalAmount = PASS_UJIAN_BASE_AMOUNT + uniqueCode;
    let dynamicPayload: string;
    try {
      dynamicPayload = generateDynamicQris(staticQris, totalAmount);
    } catch (err) {
      console.error("[upgrade] QRIS generation error:", err);
      return NextResponse.json(
        { error: "Konfigurasi QRIS tidak valid." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const { data: order, error: insertError } = await admin
      .from("payment_orders")
      .insert({
        user_id: user.id,
        plan_tier: "paid",
        base_amount: PASS_UJIAN_BASE_AMOUNT,
        unique_code: uniqueCode,
        total_amount: totalAmount,
        qris_payload: dynamicPayload,
        status: "pending",
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (!insertError && order) {
      return NextResponse.json(
        { order },
        { status: 201, headers: NO_STORE_HEADERS }
      );
    }

    if (insertError?.code === "23505") {
      const { data: concurrentPending } = await admin
        .from("payment_orders")
        .select("*")
        .eq("user_id", user.id)
        .eq("status", "pending")
        .gte("expires_at", nowIso)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (concurrentPending) {
        return NextResponse.json(
          { order: concurrentPending },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }

      usedCodes.add(uniqueCode);
      continue;
    }

    console.error("[upgrade] payment_orders insert error:", insertError);
    return NextResponse.json(
      { error: "Gagal membuat pesanan upgrade." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { error: "Antrean kode unik pembayaran sedang penuh. Silakan coba beberapa saat lagi." },
    { status: 503, headers: NO_STORE_HEADERS }
  );
}
