import crypto from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserMcpServer } from "@/lib/mcp-server";
import { readBodyTextWithLimit } from "@/lib/api-helpers";
import { incrementRateLimit } from "@/lib/redis";
import { getTrustedClientIp, isLocalOrPrivateIp } from "@/lib/signup-guard";

const MAX_MCP_BODY_BYTES = 256 * 1024;
const MCP_TOKEN_PATTERN = /^skimit_[0-9a-f]{48}$/;

const NO_STORE_JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "private, no-store, no-transform",
  Vary: "Authorization",
};

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getRateLimitPerMin(): number {
  const parsed = Number(process.env.MCP_RATE_LIMIT_PER_MIN);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
}

function withPrivateNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, no-transform");
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Authorization");
  } else if (!existingVary.toLowerCase().includes("authorization")) {
    headers.set("Vary", `${existingVary}, Authorization`);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function authenticateMcpRequest(request: Request) {
  const ip = getTrustedClientIp(request);
  const isDevLocal =
    process.env.NODE_ENV === "development" && (!ip || isLocalOrPrivateIp(ip));

  // Fail closed in production when no trusted public client IP can be verified,
  // avoiding both shared "unknown" lockout buckets and unthrottled pre-auth DB lookups.
  if (!isDevLocal) {
    if (!ip || isLocalOrPrivateIp(ip)) {
      return {
        userId: null,
        error:
          "MCP Server tidak dapat memverifikasi alamat jaringan klien. Periksa konfigurasi proxy server.",
        status: 503,
      };
    }

    const ipCount = await incrementRateLimit(`mcp:ip:${ip}`, 60);
    if (ipCount > 120) {
      return {
        userId: null,
        error: "Terlalu banyak permintaan ke MCP Server. Tunggu sebentar.",
        status: 429,
      };
    }
  }

  const authHeader = request.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      userId: null,
      error: "Header Authorization Bearer wajib diisi.",
      status: 401,
    };
  }

  const token = match[1].trim();
  if (!MCP_TOKEN_PATTERN.test(token)) {
    return {
      userId: null,
      error: "Format MCP API Key tidak valid.",
      status: 401,
    };
  }

  const keyHash = hashToken(token);
  const supabase = createAdminClient();
  const { data: keyRow } = await supabase
    .from("mcp_api_keys")
    .select("id, user_id, revoked_at")
    .eq("key_hash", keyHash)
    .maybeSingle();

  if (!keyRow || keyRow.revoked_at) {
    return {
      userId: null,
      error: "MCP API Key tidak valid atau sudah dicabut.",
      status: 401,
    };
  }

  const limit = getRateLimitPerMin();
  const count = await incrementRateLimit(`mcp:user:${keyRow.user_id}`, 60);
  if (count > limit) {
    return {
      userId: null,
      error: `Batas panggilan MCP (${limit}/menit) tercapai. Tunggu sebentar.`,
      status: 429,
    };
  }

  await supabase
    .from("mcp_api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", keyRow.id);

  return { userId: keyRow.user_id, error: null, status: 200 };
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateMcpRequest(request);
    if (!auth.userId) {
      return new Response(JSON.stringify({ error: auth.error }), {
        status: auth.status,
        headers: NO_STORE_JSON_HEADERS,
      });
    }

    const bodyRes = await readBodyTextWithLimit(
      request,
      MAX_MCP_BODY_BYTES,
      "Ukuran payload MCP melebihi batas 256 KB."
    );
    if (!bodyRes.ok) {
      return new Response(JSON.stringify({ error: bodyRes.error }), {
        status: bodyRes.status,
        headers: NO_STORE_JSON_HEADERS,
      });
    }
    const rawBody = bodyRes.text;

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return new Response(
        JSON.stringify({ error: "Payload JSON-RPC tidak valid." }),
        { status: 400, headers: NO_STORE_JSON_HEADERS }
      );
    }

    if (Array.isArray(parsedBody)) {
      return new Response(
        JSON.stringify({ error: "Batch JSON-RPC tidak didukung." }),
        { status: 400, headers: NO_STORE_JSON_HEADERS }
      );
    }

    const forwardedRequest = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body: rawBody,
    });

    const server = createUserMcpServer(auth.userId);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    await server.connect(transport);
    const res = await transport.handleRequest(forwardedRequest);
    return withPrivateNoStore(res);
  } catch (err) {
    console.error("[mcp] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: "Terjadi kesalahan pada MCP Server." }),
      {
        status: 500,
        headers: NO_STORE_JSON_HEADERS,
      }
    );
  }
}

export async function GET() {
  return new Response(
    JSON.stringify({ error: "Metode GET tidak didukung pada MCP Server stateless." }),
    {
      status: 405,
      headers: { ...NO_STORE_JSON_HEADERS, Allow: "POST" },
    }
  );
}

export async function DELETE() {
  return new Response(
    JSON.stringify({ error: "Metode DELETE tidak didukung pada MCP Server stateless." }),
    {
      status: 405,
      headers: { ...NO_STORE_JSON_HEADERS, Allow: "POST" },
    }
  );
}
