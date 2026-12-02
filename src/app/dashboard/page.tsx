"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Plus, Trash2 } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { McpPromptCopy } from "@/components/McpPromptCopy";
import { Button, ButtonLink, Input } from "@/components/ui";

interface Subject {
  id: string;
  name: string;
  course_code: string | null;
  created_at: string;
}

export default function DashboardPage() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [needsApiKeyBanner, setNeedsApiKeyBanner] = useState(false);
  const [hasMcpEnabled, setHasMcpEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);

  async function loadData() {
    try {
      const [subRes, keyRes, mcpRes] = await Promise.all([
        fetch("/api/subjects"),
        fetch("/api/settings/api-key"),
        fetch("/api/settings/mcp-keys"),
      ]);
      if (subRes.ok) {
        const subData = await subRes.json();
        setSubjects(subData.subjects || []);
      }
      if (keyRes.ok) {
        const keyData = await keyRes.json();
        const needsKey =
          (keyData.ai_mode === "byok" && !keyData.has_api_key) ||
          (keyData.ai_mode === "platform" &&
            !keyData.platform_ai_available &&
            !keyData.has_api_key);
        setNeedsApiKeyBanner(needsKey);
      }
      if (mcpRes.ok) {
        const mcpData = await mcpRes.json();
        const active = (mcpData.keys || []).some(
          (k: { revoked_at?: string | null }) => !k.revoked_at
        );
        setHasMcpEnabled(active);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/subjects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          course_code: courseCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal membuat mata kuliah.");
        return;
      }
      setName("");
      setCourseCode("");
      await loadData();
    } catch {
      setError("Terjadi kesalahan saat menyimpan mata kuliah.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    const res = await fetch(`/api/subjects/${id}`, { method: "DELETE" });
    if (res.ok) {
      setSubjects((prev) => prev.filter((s) => s.id !== id));
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <Navbar userEmail="user" />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-[-0.04em] text-[#082a1c]">
              Mata Kuliah Saya
            </h1>
            <p className="mt-1 text-sm text-[#64707a]">
              Kelola modul dan latihan ujian untuk setiap mata kuliah Anda.
            </p>
          </div>
        </div>

        {needsApiKeyBanner && (
          <div
            role="status"
            className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#cdff8c] px-5 py-4 text-sm text-[#082a1c]"
          >
            <p>
              <strong>Pengaturan AI belum lengkap.</strong> Pilih AI Bawaan
              atau tambahkan API key Anda (Gemini / Groq / OpenRouter) di
              Pengaturan.
            </p>
            <ButtonLink href="/settings" variant="primary" size="sm">
              Buka Pengaturan AI
            </ButtonLink>
          </div>
        )}

        {hasMcpEnabled && (
          <div className="mt-6">
            <McpPromptCopy
              items={[
                {
                  label: "Lihat Semua Mata Kuliah",
                  toolName: "list_modules",
                  prompt:
                    "Gunakan tool list_modules di skim.it untuk menampilkan daftar semua mata kuliah saya beserta kode mata kuliah dan jumlah halaman modulnya.",
                },
              ]}
            />
          </div>
        )}

        <div className="mt-8 grid gap-8 lg:grid-cols-3">
          <section
            aria-labelledby="create-subject-heading"
            className="rounded-2xl bg-[#f4f7f9] p-6 lg:col-span-1"
          >
            <h2
              id="create-subject-heading"
              className="inline-flex items-center gap-2 text-lg font-medium tracking-[-0.03em] text-[#082a1c]"
            >
              <Plus className="h-5 w-5 text-[#082a1c]" aria-hidden="true" />
              Tambah Mata Kuliah
            </h2>

            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="mt-4 rounded-xl border border-[#c3392b]/30 bg-[#fde8e6] px-3.5 py-2.5 text-sm text-[#c3392b]"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleCreate} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="subject-name"
                  className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
                >
                  Nama Mata Kuliah
                </label>
                <Input
                  id="subject-name"
                  name="name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Pengantar Ilmu Hukum"
                  className="mt-1.5"
                />
              </div>

              <div>
                <label
                  htmlFor="subject-code"
                  className="block text-sm font-medium tracking-[-0.02em] text-[#082a1c]"
                >
                  Kode Mata Kuliah (Opsional)
                </label>
                <Input
                  id="subject-code"
                  name="course_code"
                  type="text"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                  placeholder="Contoh: IF2110"
                  className="mt-1.5 uppercase"
                />
              </div>

              <Button type="submit" disabled={creating} className="w-full">
                {creating ? "Menyimpan..." : "Buat Mata Kuliah"}
              </Button>
            </form>
          </section>

          <section
            aria-labelledby="subject-list-heading"
            className="lg:col-span-2"
          >
            <h2 id="subject-list-heading" className="sr-only">
              Daftar Mata Kuliah
            </h2>

            {loading ? (
              <p className="text-sm text-[#64707a]">Memuat mata kuliah...</p>
            ) : subjects.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#dde3e7] bg-[#f4f7f9] p-10 text-center">
                <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#dde3e7] text-[#082a1c]">
                  <BookOpen className="h-6 w-6" aria-hidden="true" />
                </span>
                <p className="mt-4 text-base font-semibold text-[#082a1c]">
                  Belum ada mata kuliah
                </p>
                <p className="mt-1 text-sm text-[#64707a]">
                  Tambahkan mata kuliah pertama Anda di formulir sebelah kiri.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {subjects.map((subject) => (
                  <article
                    key={subject.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#dde3e7] bg-white p-6 shadow-[0_-4px_16px_rgba(8,42,28,0.03),0_8px_24px_rgba(8,42,28,0.05)] transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {subject.course_code && (
                            <span className="inline-block rounded-md bg-[#dde3e7] px-2.5 py-0.5 font-mono text-xs font-medium text-[#082a1c]">
                              {subject.course_code}
                            </span>
                          )}
                          <h3 className="mt-2 text-lg font-medium tracking-[-0.03em] text-[#082a1c]">
                            {subject.name}
                          </h3>
                        </div>
                        <button
                          type="button"
                          aria-label={`Hapus mata kuliah ${subject.name}`}
                          onClick={() => setDeleteTarget(subject)}
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-xl text-[#64707a] transition-colors hover:bg-[#fde8e6] hover:text-[#c3392b]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <ButtonLink
                      href={`/subjects/${subject.id}`}
                      variant="outline"
                      size="md"
                      className="mt-6 w-full"
                    >
                      Buka Ruang Belajar
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </ButtonLink>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Mata Kuliah?"
        description={`Semua materi, ringkasan topik, dan riwayat ujian untuk "${deleteTarget?.name ?? ""}" akan dihapus permanen.`}
        confirmLabel="Hapus Permanen"
        destructive
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
