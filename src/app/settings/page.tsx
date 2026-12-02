"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Bot, Copy, KeyRound, Pencil, Sparkles, Trash2 } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button, Input } from "@/components/ui";

interface McpKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

type AiMode = "platform" | "byok";
type AiProvider = "gemini" | "cerebras" | "groq" | "openrouter";

export default function SettingsPage() {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [nim, setNim] = useState("");
  const [aiMode, setAiMode] = useState<AiMode>("platform");
  const [aiProvider, setAiProvider] = useState<AiProvider>("gemini");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [planTier, setPlanTier] = useState<"free" | "paid">("free");
  const [creditsUsed, setCreditsUsed] = useState(0);
  const [creditsLimit, setCreditsLimit] = useState(5);
  const [platformAvailable, setPlatformAvailable] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mcpKeys, setMcpKeys] = useState<McpKeyItem[]>([]);
  const [newMcpKeyName, setNewMcpKeyName] = useState("");
  const [creatingMcpKey, setCreatingMcpKey] = useState(false);
  const [newPlaintextToken, setNewPlaintextToken] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadProfile = async (options?: { keepNewToken?: boolean }) => {
    try {
      if (!options?.keepNewToken) {
        setNewPlaintextToken(null);
      }
      setApiKeyInput("");
      const [res, mcpRes] = await Promise.all([
        fetch("/api/settings/api-key"),
        fetch("/api/settings/mcp-keys"),
      ]);
      if (res.ok) {
        const data = await res.json();
        setEmail(data.email || "");
        setFullName(data.full_name || "");
        setNim(data.nim || "");
        setAiMode(data.ai_mode === "byok" ? "byok" : "platform");
        setAiProvider(data.ai_provider || "gemini");
        setHasApiKey(Boolean(data.has_api_key));
        setPlanTier(data.plan_tier === "paid" ? "paid" : "free");
        setCreditsUsed(data.platform_credits_used ?? 0);
        setCreditsLimit(data.platform_credits_limit ?? 5);
        setPlatformAvailable(Boolean(data.platform_ai_available));
      }
      if (mcpRes.ok) {
        const mcpData = await mcpRes.json();
        setMcpKeys(mcpData.keys || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useLayoutEffect(() => {
    return () => {
      setNewPlaintextToken(null);
      setApiKeyInput("");
    };
  }, []);

  useEffect(() => {
    void loadProfile();
  }, []);

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    setSaving(true);

    try {
      const res = await fetch("/api/settings/api-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName,
          nim,
          ai_mode: aiMode,
          ai_provider: aiProvider,
          api_key: apiKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "Gagal menyimpan pengaturan.",
        });
        return;
      }
      setApiKeyInput("");
      setEditingKey(false);
      await loadProfile();
      setMessage({
        type: "success",
        text: "Pengaturan profil dan AI berhasil disimpan.",
      });
    } catch {
      setMessage({ type: "error", text: "Koneksi sedang bermasalah. Silakan coba simpan lagi." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteKeyConfirmed() {
    setConfirmDeleteOpen(false);
    setMessage(null);
    const res = await fetch("/api/settings/api-key", { method: "DELETE" });
    if (res.ok) {
      setHasApiKey(false);
      setEditingKey(false);
      setApiKeyInput("");
      setMessage({ type: "success", text: "API Key Anda telah dihapus." });
    }
  }

  async function handleCreateMcpKey(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreatingMcpKey(true);
    setNewPlaintextToken(null);
    try {
      const res = await fetch("/api/settings/mcp-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newMcpKeyName }),
      });
      const data = await res.json();
      if (res.ok && data.plaintext_token) {
        setNewPlaintextToken(data.plaintext_token);
        setNewMcpKeyName("");
        await loadProfile({ keepNewToken: true });
      } else if (!res.ok) {
        setMessage({
          type: "error",
          text: data.error || "Gagal membuat kunci MCP.",
        });
      }
    } finally {
      setCreatingMcpKey(false);
    }
  }

  async function handleRevokeMcpKey(id: string) {
    const res = await fetch(`/api/settings/mcp-keys?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadProfile();
    }
  }

  async function handleCopy(label: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 2000);
  }

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://domainmu.com";
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        "skim-it": {
          url: `${origin}/mcp`,
          headers: {
            Authorization: `Bearer ${newPlaintextToken || "<MASUKKAN_MCP_API_KEY>"}`,
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <Navbar userEmail={email || "user"} />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-medium tracking-[-0.04em] text-[#082a1c]">
          Profil &amp; Pengaturan AI
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#525e67]">
          Pilih untuk memakai AI Bawaan skim.it (dengan kuota bulanan) atau
          API Key Anda sendiri (Gemini, Groq, atau OpenRouter) tanpa batas kuota.
        </p>

        {message && (
          <div
            role={message.type === "error" ? "alert" : "status"}
            aria-live="polite"
            className={`mt-6 rounded-xl border px-4 py-3 text-sm ${
              message.type === "error"
                ? "border-[#a62619]/30 bg-[#fde8e6] text-[#a62619]"
                : "border-[#082a1c]/20 bg-[#cdff8c]/45 text-[#082a1c]"
            }`}
          >
            {message.text}
          </div>
        )}

        {loading ? (
          <p className="mt-8 text-sm text-[#525e67]">Memuat pengaturan...</p>
        ) : (
          <form
            onSubmit={handleSave}
            className="mt-6 space-y-6 rounded-2xl bg-[#f4f7f9] p-6 sm:p-8"
          >
            <div>
              <label
                htmlFor="settings-name"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                Nama Lengkap
              </label>
              <Input
                id="settings-name"
                name="full_name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5"
              />
            </div>

            <div>
              <label
                htmlFor="settings-nim"
                className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
              >
                NIM / Nomor Induk Mahasiswa (Opsional)
              </label>
              <Input
                id="settings-nim"
                name="nim"
                type="text"
                inputMode="numeric"
                autoCorrect="off"
                spellCheck={false}
                value={nim}
                onChange={(e) => setNim(e.target.value)}
                placeholder="Contoh: 041234567"
                className="mt-1.5"
              />
            </div>

            <fieldset className="space-y-3 border-t border-[#dde3e7] pt-6">
              <legend className="text-sm font-semibold text-[#082a1c]">
                Sumber AI untuk Ringkasan &amp; Soal Ujian
              </legend>

              <label
                htmlFor="mode-platform"
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                  aiMode === "platform"
                    ? "border-[#082a1c] bg-white"
                    : "border-[#dde3e7] bg-white/60 hover:border-[#082a1c]"
                }`}
              >
                <input
                  id="mode-platform"
                  name="ai_mode"
                  type="radio"
                  value="platform"
                  checked={aiMode === "platform"}
                  onChange={() => setAiMode("platform")}
                  className="mt-1 h-4 w-4 accent-[#082a1c]"
                />
                <div className="flex-1 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#082a1c]">
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    Pakai AI Bawaan skim.it ({planTier === "paid" ? "Paid" : "Free"})
                  </span>
                  <p className="mt-1 text-xs text-[#525e67]">
                    Tidak perlu repot membuat API key. Kuota terpakai bulan ini:{" "}
                    <strong className="text-[#082a1c]">
                      {creditsUsed} / {creditsLimit} kredit
                    </strong>{" "}
                    (1 ringkasan = 1 kredit, 1 ujian = 2 kredit).
                    {planTier === "free" && (
                      <>
                        {" "}
                        <a
                          href="/upgrade"
                          className="font-semibold text-[#082a1c] underline underline-offset-2"
                        >
                          Upgrade ke Pass Ujian
                        </a>
                      </>
                    )}
                  </p>
                  {!platformAvailable && (
                    <p className="mt-1 text-xs font-medium text-[#a62619]">
                      AI Bawaan sedang belum aktif. Anda bisa memakai mode API
                      Key Sendiri untuk sementara.
                    </p>
                  )}
                </div>
              </label>

              <label
                htmlFor="mode-byok"
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                  aiMode === "byok"
                    ? "border-[#082a1c] bg-white"
                    : "border-[#dde3e7] bg-white/60 hover:border-[#082a1c]"
                }`}
              >
                <input
                  id="mode-byok"
                  name="ai_mode"
                  type="radio"
                  value="byok"
                  checked={aiMode === "byok"}
                  onChange={() => setAiMode("byok")}
                  className="mt-1 h-4 w-4 accent-[#082a1c]"
                />
                <div className="flex-1 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#082a1c]">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    Pakai API Key Sendiri (BYOK)
                  </span>
                  <p className="mt-1 text-xs text-[#525e67]">
                    Gratis tanpa batas kuota aplikasi. Mendukung Google Gemini,
                    Groq (sangat cepat), atau OpenRouter.
                  </p>
                </div>
              </label>
            </fieldset>

            {aiMode === "byok" && (
              <div className="space-y-4 rounded-xl border border-[#dde3e7] bg-white p-5">
                <div>
                  <label
                    htmlFor="ai-provider"
                    className="block text-sm font-medium text-[#082a1c]"
                  >
                    Penyedia AI (Provider)
                  </label>
                  <select
                    id="ai-provider"
                    name="ai_provider"
                    value={aiProvider}
                    onChange={(e) =>
                      setAiProvider(e.target.value as AiProvider)
                    }
                    className="mt-1.5 block w-full min-h-12 rounded-[12px] border border-[#64707a] bg-white px-4 py-3 text-sm text-[#082a1c] focus:border-[#082a1c] focus:outline-none focus:ring-2 focus:ring-[#082a1c]/20"
                  >
                    <option value="gemini">Google Gemini (gemini-3.8-flash)</option>
                    <option value="cerebras">Cerebras (llama-3.3-70b — 1 Juta Token/Hari)</option>
                    <option value="groq">Groq (llama-3.3-70b-versatile — Sangat Cepat)</option>
                    <option value="openrouter">OpenRouter (google/gemini-4-neon)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="settings-apikey"
                    className="block text-sm font-semibold text-[#082a1c]"
                  >
                    API Key (Secret)
                  </label>

                  {hasApiKey && !editingKey ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#dde3e7] bg-[#f4f7f9] px-4 py-3">
                      <span
                        aria-label="API Key tersimpan dalam bentuk rahasia"
                        className="font-mono text-sm tracking-widest text-[#525e67] select-none"
                      >
                        ••••••••••••••••••••••••
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingKey(true)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Ubah
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDeleteOpen(true)}
                          className="text-[#a62619] hover:bg-[#fde8e6]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Hapus
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 space-y-2.5">
                      <Input
                        id="settings-apikey"
                        name="api_key"
                        type="password"
                        autoComplete="new-password"
                        spellCheck={false}
                        aria-describedby="apikey-help"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={
                          hasApiKey
                            ? "Masukkan API Key baru untuk mengganti..."
                            : "Tempel API Key Anda di sini..."
                        }
                        className="font-mono"
                      />
                      {hasApiKey && editingKey && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingKey(false);
                            setApiKeyInput("");
                          }}
                        >
                          Batal Ubah Key
                        </Button>
                      )}
                    </div>
                  )}

                  <p id="apikey-help" className="mt-2 text-xs leading-relaxed text-[#525e67]">
                    Key dienkripsi dengan AES-256-GCM dan tidak pernah dikirim
                    kembali ke browser.
                  </p>
                </div>
              </div>
            )}

            <Button type="submit" disabled={saving}>
              {saving ? "Menyimpan..." : "Simpan Pengaturan"}
            </Button>
          </form>
        )}

        {!loading && (
          <section
            aria-labelledby="mcp-heading"
            className="mt-10 space-y-5 rounded-2xl border border-[#dde3e7] bg-white p-6 shadow-[0_-4px_16px_rgba(8,42,28,0.03),0_8px_24px_rgba(8,42,28,0.05)] sm:p-8"
          >
            <div>
              <h2
                id="mcp-heading"
                className="inline-flex items-center gap-2 text-xl font-medium tracking-[-0.03em] text-[#082a1c]"
              >
                <Bot className="h-5 w-5 text-[#082a1c]" aria-hidden="true" />
                Remote MCP Server (Bring Your Own Agent)
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#525e67]">
                Hubungkan AI Agent Anda sendiri (Claude, ChatGPT, Cursor, atau
                agent lokal) ke endpoint{" "}
                <code className="rounded bg-[#f4f7f9] px-1.5 py-0.5 font-mono text-xs text-[#082a1c]">
                  {origin}/mcp
                </code>{" "}
                untuk membaca modul dan menyimpan rangkuman atau kuis secara
                langsung.
              </p>
            </div>

            <form onSubmit={handleCreateMcpKey} className="flex flex-wrap gap-3">
              <div className="min-w-[200px] flex-1">
                <label htmlFor="mcp-key-name" className="sr-only">
                  Nama Kunci MCP
                </label>
                <Input
                  id="mcp-key-name"
                  type="text"
                  value={newMcpKeyName}
                  onChange={(e) => setNewMcpKeyName(e.target.value)}
                  placeholder="Nama perangkat (misal: Cursor Laptop)"
                />
              </div>
              <Button type="submit" disabled={creatingMcpKey}>
                {creatingMcpKey ? "Membuat..." : "Buat Kunci MCP"}
              </Button>
            </form>

            {newPlaintextToken && (
              <div
                role="status"
                className="rounded-xl border border-[#082a1c]/20 bg-[#cdff8c]/45 p-4 text-sm text-[#082a1c]"
              >
                <p className="font-semibold">
                  Salin Kunci MCP Anda sekarang (hanya ditampilkan sekali):
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 font-mono text-xs">
                  <span className="break-all">{newPlaintextToken}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopy("token", newPlaintextToken)}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {copiedText === "token" ? "Tersalin" : "Salin"}
                  </Button>
                </div>
              </div>
            )}

            <div className="rounded-xl bg-[#f4f7f9] p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#082a1c]">
                  Konfigurasi MCP (Claude / Cursor / Streamable HTTP)
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopy("config", mcpConfigJson)}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copiedText === "config" ? "Tersalin" : "Salin Konfigurasi"}
                </Button>
              </div>
              <pre className="mt-2.5 overflow-x-auto rounded-lg bg-[#082a1c] p-3.5 font-mono text-xs text-[#cdff8c]">
                {mcpConfigJson}
              </pre>
            </div>

            {mcpKeys.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-[#082a1c]">
                  Daftar Kunci MCP Anda
                </h3>
                <ul className="mt-2.5 divide-y divide-[#dde3e7] overflow-hidden rounded-xl border border-[#dde3e7]">
                  {mcpKeys.map((k) => (
                    <li
                      key={k.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-3 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-[#082a1c]">
                          {k.name}{" "}
                          <code className="ml-1.5 rounded bg-[#f4f7f9] px-1.5 py-0.5 font-mono text-xs text-[#525e67]">
                            {k.key_prefix}
                          </code>
                        </p>
                        <p className="text-xs text-[#525e67]">
                          {k.revoked_at
                            ? "Sudah dicabut"
                            : k.last_used_at
                              ? `Terakhir dipakai: ${new Date(k.last_used_at).toLocaleString("id-ID")}`
                              : "Belum pernah dipakai"}
                        </p>
                      </div>
                      {!k.revoked_at && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRevokeMcpKey(k.id)}
                          className="text-[#a62619] hover:bg-[#fde8e6]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Cabut
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}
      </main>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Hapus API Key?"
        description="API Key terenkripsi Anda akan dihapus. Anda perlu memasukkan key baru atau beralih ke AI Bawaan sebelum membuat ringkasan atau soal."
        confirmLabel="Ya, Hapus Key"
        destructive
        onConfirm={handleDeleteKeyConfirmed}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
