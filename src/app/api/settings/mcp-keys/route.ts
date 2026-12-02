import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedContext, readJsonWithLimit } from "@/lib/api-helpers";
import { incrementRateLimit } from "@/lib/redis";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const MAX_ACTIVE_MCP_KEYS = 5;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data, error: dbError } = await admin
    .from("mcp_api_keys")
    .select("id, name, key_prefix, last_used_at, revoked_at, created_at")
    .eq("user_id", user.id)
    .order("revoked_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: false })
    .limit(50);

  if (dbError) {
    console.error("[mcp-keys][GET] Supabase error:", dbError);
    return NextResponse.json(
      { error: "Daftar kunci MCP belum bisa dimuat." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ keys: data ?? [] }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  try {
    const { user, error } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const rateCount = await incrementRateLimit(`mcpkeys:user:${user.id}`, 60);
    if (rateCount > 20) {
      return NextResponse.json(
        { error: "Terlalu banyak permintaan pengelolaan kunci MCP. Tunggu sebentar." },
        { status: 429, headers: NO_STORE_HEADERS }
      );
    }

    const bodyRes = await readJsonWithLimit<{ name?: unknown }>(request, 4 * 1024, {
      allowEmpty: true,
    });
    if (!bodyRes.ok) {
      return NextResponse.json(
        { error: bodyRes.error },
        { status: bodyRes.status, headers: NO_STORE_HEADERS }
      );
    }
    const body = bodyRes.data;
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    const name = (rawName || "Agent Pribadi").slice(0, 80);

    const admin = createAdminClient();
    const { count: activeCount } = await admin
      .from("mcp_api_keys")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .is("revoked_at", null);

    if ((activeCount ?? 0) >= MAX_ACTIVE_MCP_KEYS) {
      return NextResponse.json(
        {
          error: `Maksimal ${MAX_ACTIVE_MCP_KEYS} kunci MCP aktif per akun. Cabut kunci lama sebelum membuat baru.`,
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const rawToken = `skimit_${crypto.randomBytes(24).toString("hex")}`;
    const keyHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const keyPrefix = `${rawToken.slice(0, 13)}...`;

    const { data, error: insertError } = await admin
      .from("mcp_api_keys")
      .insert({
        user_id: user.id,
        name,
        key_hash: keyHash,
        key_prefix: keyPrefix,
      })
      .select("id, name, key_prefix, created_at")
      .single();

    if (insertError || !data) {
      if (insertError?.message?.includes("MCP_KEY_LIMIT_REACHED")) {
        return NextResponse.json(
          {
            error: `Maksimal ${MAX_ACTIVE_MCP_KEYS} kunci MCP aktif per akun. Cabut kunci lama sebelum membuat baru.`,
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      console.error("[mcp-keys][POST] Supabase insert error:", insertError);
      return NextResponse.json(
        { error: "Kunci MCP belum berhasil dibuat." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { key: data, plaintext_token: rawToken },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[mcp-keys][POST] Unexpected error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan saat membuat kunci MCP." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: Request) {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const rateCount = await incrementRateLimit(`mcpkeys:user:${user.id}`, 60);
  if (rateCount > 20) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan pengelolaan kunci MCP. Tunggu sebentar." },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "ID kunci tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createAdminClient();
  const { error: updateError } = await admin
    .from("mcp_api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .is("revoked_at", null);

  if (updateError) {
    console.error("[mcp-keys][DELETE] Supabase update error:", updateError);
    return NextResponse.json(
      { error: "Kunci MCP belum berhasil dicabut." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
