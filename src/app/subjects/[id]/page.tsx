"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FileText,
  Play,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MarkdownView } from "@/components/MarkdownView";
import { McpPromptCopy } from "@/components/McpPromptCopy";
import { Button, ButtonLink, Input, Textarea } from "@/components/ui";
import { extractPagesInBrowser } from "@/lib/client-parsers";

interface Subject {
  id: string;
  name: string;
  course_code: string | null;
}

interface ResourceItem {
  id: string;
  file_name: string;
  file_type: string;
  chunk_count: number;
  created_at: string;
}

interface TopicItem {
  topic_label: string;
  chunk_count: number;
}

interface SummaryItem {
  id: string;
  topic_label: string;
  summary_md: string;
  key_terms: string[];
  style_tag?: string | null;
  source?: string | null;
}

interface AttemptItem {
  id: string;
  exam_type: "mcq_50" | "essay_5";
  duration_minutes: number | null;
  started_at: string;
  submitted_at: string | null;
  score: number | null;
  source?: string | null;
}

function SubjectDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const subjectId = params.id;

  const [subject, setSubject] = useState<Subject | null>(null);
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [topics, setTopics] = useState<TopicItem[]>([]);
  const [summaries, setSummaries] = useState<SummaryItem[]>([]);
  const [attempts, setAttempts] = useState<AttemptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"resources" | "summaries" | "exam">(
    "resources"
  );

  // Upload state
  const [uploadMode, setUploadMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [topicHint, setTopicHint] = useState("");
  const [textTitle, setTextTitle] = useState("");
  const [textContent, setTextContent] = useState("");
  const [uploading, setUploading] = useState(false);

  // Summaries & Exam state
  const [generatingTopic, setGeneratingTopic] = useState<string | null>(null);
  const [collapsedTopics, setCollapsedTopics] = useState<Record<string, boolean>>({});
  const [startingExam, setStartingExam] = useState(false);
  const [examProgress, setExamProgress] = useState<string | null>(null);
  const [examType, setExamType] = useState<"mcq_50" | "essay_5">("mcq_50");
  const [useTimer, setUseTimer] = useState(true);
  const [hasMcpEnabled, setHasMcpEnabled] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadSubject = useCallback(async () => {
    try {
      const [res, mcpRes] = await Promise.all([
        fetch(`/api/subjects/${subjectId}`),
        fetch("/api/settings/mcp-keys"),
      ]);
      if (!res.ok) {
        router.push("/dashboard");
        return;
      }
      const data = await res.json();
      setSubject(data.subject);
      setResources(data.resources || []);
      setTopics(data.topics || []);
      setSummaries(data.summaries || []);
      setAttempts(data.attempts || []);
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
  }, [subjectId, router]);

  useEffect(() => {
    void loadSubject();
  }, [loadSubject]);

  async function handleUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatusMessage(null);
    setUploading(true);

    try {
      let payload: {
        file_name?: string;
        file_type?: string;
        title?: string;
        content: string;
        pages?: { pageNumber: number; content: string }[];
        topic_hint?: string;
      };

      if (uploadMode === "file") {
        if (!file) {
          setStatusMessage({ type: "error", text: "Pilih file terlebih dahulu." });
          return;
        }
        const pages = await extractPagesInBrowser(file);
        const extractedText = pages.map((p) => p.content).join("\n\n");
        payload = {
          file_name: file.name,
          file_type: file.name.split(".").pop()?.toLowerCase() || "txt",
          content: extractedText,
          pages,
          topic_hint: topicHint.trim() || undefined,
        };
      } else {
        payload = {
          title: textTitle,
          content: textContent,
          topic_hint: topicHint.trim() || undefined,
        };
      }

      const res = await fetch(`/api/subjects/${subjectId}/resources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Gagal mengunggah materi.",
        });
        return;
      }

      setFile(null);
      setTopicHint("");
      setTextTitle("");
      setTextContent("");
      setStatusMessage({
        type: "success",
        text: `Materi berhasil diproses menjadi ${data.chunk_count} bagian teks.`,
      });
      await loadSubject();
    } catch {
      setStatusMessage({
        type: "error",
        text: "Terjadi kesalahan saat mengunggah materi.",
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteResource(resourceId: string) {
    setStatusMessage(null);
    const res = await fetch(
      `/api/subjects/${subjectId}/resources/${resourceId}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      await loadSubject();
    }
  }

  async function handleGenerateSummary(topicLabel?: string) {
    setStatusMessage(null);
    setGeneratingTopic(topicLabel || "__all__");
    try {
      const res = await fetch(`/api/subjects/${subjectId}/summaries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(topicLabel ? { topic_label: topicLabel, force: true } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Gagal membuat ringkasan topik.",
        });
        return;
      }
      setStatusMessage({
        type: "success",
        text: "Ringkasan topik berhasil dibuat.",
      });
      await loadSubject();
    } catch {
      setStatusMessage({
        type: "error",
        text: "Terjadi kesalahan saat menghubungi layanan AI.",
      });
    } finally {
      setGeneratingTopic(null);
    }
  }

  async function handleStartExam() {
    setStatusMessage(null);
    setStartingExam(true);
    setExamProgress("Menyiapkan sesi ujian...");
    try {
      const res = await fetch(`/api/subjects/${subjectId}/exams`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exam_type: examType,
          duration_minutes: useTimer ? 90 : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({
          type: "error",
          text: data.error || "Gagal membuat sesi ujian.",
        });
        return;
      }

      if (data.exam_type === "mcq_50" && data.total_batches > 0) {
        let totalGenerated = 0;
        for (let b = 0; b < data.total_batches; b++) {
          setExamProgress(`Menyusun soal acak (${totalGenerated} / 50)...`);
          const batchRes = await fetch(`/api/exams/${data.attempt_id}/batch`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ count: 10 }),
          });
          const batchData = await batchRes.json();
          if (!batchRes.ok) {
            setStatusMessage({
              type: "error",
              text: batchData.error || "Gagal menyusun batch soal.",
            });
            return;
          }
          totalGenerated = batchData.total ?? totalGenerated + 10;
        }
      }

      router.push(`/exams/${data.attempt_id}`);
    } catch {
      setStatusMessage({
        type: "error",
        text: "Terjadi kesalahan saat membuat soal ujian.",
      });
    } finally {
      setStartingExam(false);
      setExamProgress(null);
    }
  }

  const summaryMap = new Map(summaries.map((s) => [s.topic_label, s]));

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <Navbar userEmail="user" />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        <Link
          href="/dashboard"
          className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-[#64707a] transition-colors hover:text-[#082a1c]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Mata Kuliah
        </Link>

        {loading || !subject ? (
          <p className="mt-6 text-sm text-[#64707a]">Memuat ruang belajar...</p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-b border-[#dde3e7] pb-6">
              <div>
                {subject.course_code && (
                  <span className="inline-block rounded-md bg-[#dde3e7] px-2.5 py-0.5 font-mono text-xs font-medium text-[#082a1c]">
                    {subject.course_code}
                  </span>
                )}
                <h1 className="mt-2 text-2xl font-medium tracking-[-0.04em] text-[#082a1c] sm:text-3xl">
                  {subject.name}
                </h1>
              </div>
            </div>

            {statusMessage && (
              <div
                role={statusMessage.type === "error" ? "alert" : "status"}
                aria-live="polite"
                className={`mt-5 rounded-xl border px-4 py-3 text-sm ${
                  statusMessage.type === "error"
                    ? "border-[#c3392b]/30 bg-[#fde8e6] text-[#c3392b]"
                    : "border-[#082a1c]/20 bg-[#cdff8c]/45 text-[#082a1c]"
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            <div
              role="tablist"
              aria-label="Menu ruang belajar"
              className="mt-6 flex flex-wrap gap-2.5 border-b border-[#dde3e7] pb-4"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "resources"}
                onClick={() => setActiveTab("resources")}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold tracking-[-0.02em] transition-colors cursor-pointer ${
                  activeTab === "resources"
                    ? "bg-[#082a1c] text-white hover:bg-[#cdff8c] hover:text-[#082a1c]"
                    : "bg-[#dde3e7] text-[#082a1c] hover:bg-[#cfd7dc]"
                }`}
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                Materi ({resources.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "summaries"}
                onClick={() => setActiveTab("summaries")}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold tracking-[-0.02em] transition-colors cursor-pointer ${
                  activeTab === "summaries"
                    ? "bg-[#082a1c] text-white hover:bg-[#cdff8c] hover:text-[#082a1c]"
                    : "bg-[#dde3e7] text-[#082a1c] hover:bg-[#cfd7dc]"
                }`}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Ringkasan Topik ({topics.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "exam"}
                onClick={() => setActiveTab("exam")}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold tracking-[-0.02em] transition-colors cursor-pointer ${
                  activeTab === "exam"
                    ? "bg-[#082a1c] text-white hover:bg-[#cdff8c] hover:text-[#082a1c]"
                    : "bg-[#dde3e7] text-[#082a1c] hover:bg-[#cfd7dc]"
                }`}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Latihan Ujian ({attempts.length})
              </button>
            </div>

            {activeTab === "resources" && (
              <div className="mt-6 grid gap-8 lg:grid-cols-3">
                <section className="rounded-2xl bg-[#f4f7f9] p-6 lg:col-span-1">
                  <h2 className="inline-flex items-center gap-2 text-base font-semibold tracking-[-0.02em] text-[#082a1c]">
                    <Upload className="h-4 w-4 text-[#082a1c]" aria-hidden="true" />
                    Tambah Materi Belajar
                  </h2>

                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setUploadMode("file")}
                      className={`min-h-9 flex-1 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        uploadMode === "file"
                          ? "bg-[#082a1c] text-white"
                          : "bg-[#dde3e7] text-[#082a1c] hover:bg-[#cfd7dc]"
                      }`}
                    >
                      Unggah File
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadMode("text")}
                      className={`min-h-9 flex-1 rounded-full px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        uploadMode === "text"
                          ? "bg-[#082a1c] text-white"
                          : "bg-[#dde3e7] text-[#082a1c] hover:bg-[#cfd7dc]"
                      }`}
                    >
                      Tempel Teks
                    </button>
                  </div>

                  <form onSubmit={handleUpload} className="mt-4 space-y-4">
                    {uploadMode === "file" ? (
                      <div>
                        <label
                          htmlFor="resource-file"
                          className="block text-sm font-medium text-[#082a1c]"
                        >
                          File Modul (PDF, DOCX, PPTX, MD, TXT)
                        </label>
                        <input
                          id="resource-file"
                          name="file"
                          type="file"
                          accept=".pdf,.docx,.pptx,.md,.txt"
                          required
                          onChange={(e) =>
                            setFile(e.target.files?.[0] ?? null)
                          }
                          className="mt-2 block w-full text-sm text-[#082a1c] file:mr-3 file:rounded-[10px] file:border-0 file:bg-[#082a1c] file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-[#cdff8c] hover:file:text-[#082a1c]"
                        />
                      </div>
                    ) : (
                      <>
                        <div>
                          <label
                            htmlFor="resource-title"
                            className="block text-sm font-medium text-[#082a1c]"
                          >
                            Judul Catatan
                          </label>
                          <Input
                            id="resource-title"
                            type="text"
                            required
                            value={textTitle}
                            onChange={(e) => setTextTitle(e.target.value)}
                            placeholder="Contoh: Rangkuman Modul 1"
                            className="mt-1.5"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="resource-content"
                            className="block text-sm font-medium text-[#082a1c]"
                          >
                            Isi Teks / Markdown
                          </label>
                          <Textarea
                            id="resource-content"
                            rows={6}
                            required
                            value={textContent}
                            onChange={(e) => setTextContent(e.target.value)}
                            placeholder="Tempel teks modul atau catatan kuliah di sini..."
                            className="mt-1.5"
                          />
                        </div>
                      </>
                    )}

                    <div>
                      <label
                        htmlFor="topic-hint"
                        className="block text-sm font-medium text-[#082a1c]"
                      >
                        Label Topik Default (Opsional)
                      </label>
                      <Input
                        id="topic-hint"
                        type="text"
                        value={topicHint}
                        onChange={(e) => setTopicHint(e.target.value)}
                        placeholder="Contoh: Modul 1"
                        className="mt-1.5"
                      />
                    </div>

                    <Button type="submit" disabled={uploading} className="w-full">
                      {uploading ? "Memproses Materi..." : "Simpan Materi"}
                    </Button>
                  </form>
                </section>

                <section className="lg:col-span-2">
                  <h2 className="text-base font-semibold tracking-[-0.02em] text-[#082a1c]">
                    Daftar Materi Tersimpan
                  </h2>
                  {resources.length === 0 ? (
                    <div className="mt-3 rounded-2xl border border-dashed border-[#dde3e7] bg-[#f4f7f9] p-8 text-center text-sm text-[#64707a]">
                      Belum ada materi. Unggah modul PDF, DOCX, PPTX, atau teks
                      catatan Anda di sebelah kiri.
                    </div>
                  ) : (
                    <ul className="mt-3 divide-y divide-[#dde3e7] overflow-hidden rounded-2xl border border-[#dde3e7] bg-[#f4f7f9]">
                      {resources.map((resItem) => (
                        <li
                          key={resItem.id}
                          className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#dde3e7]/50"
                        >
                          <div>
                            <p className="text-sm font-semibold text-[#082a1c]">
                              {resItem.file_name}
                            </p>
                            <p className="mt-0.5 text-xs text-[#64707a]">
                              Format: {resItem.file_type.toUpperCase()} •{" "}
                              {resItem.chunk_count} bagian teks
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Hapus materi ${resItem.file_name}`}
                            onClick={() => handleDeleteResource(resItem.id)}
                            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-xl text-[#64707a] transition-colors hover:bg-[#fde8e6] hover:text-[#c3392b]"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {hasMcpEnabled && (
                    <div className="mt-6">
                      <McpPromptCopy
                        items={[
                          {
                            label: "Baca Struktur & Halaman Modul",
                            toolName: "get_module_toc + get_module_pages",
                            prompt: `Gunakan get_module_toc untuk module_id "${subject.id}" (${subject.name}), lalu baca isi modulnya secara bertahap dengan get_module_pages (maksimal 10 halaman per panggilan) dan jelaskan poin utamanya kepada saya.`,
                          },
                          {
                            label: "Cari Topik Spesifik di Modul",
                            toolName: "search_module",
                            prompt: `Gunakan search_module untuk module_id "${subject.id}" (${subject.name}) dengan kata kunci "<TULIS_TOPIK>" dan rangkum penjelasan yang ditemukan.`,
                          },
                        ]}
                      />
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === "summaries" && (
              <div className="mt-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <p className="text-sm text-[#64707a]">
                    Ringkasan dibuat dari materi yang diunggah dan disimpan agar
                    hemat kuota API Anda.
                  </p>
                  {topics.length > 0 && (
                    <Button
                      type="button"
                      disabled={generatingTopic !== null}
                      onClick={() => handleGenerateSummary()}
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      {generatingTopic === "__all__"
                        ? "Membuat Ringkasan..."
                        : "Ringkas Semua Topik Baru"}
                    </Button>
                  )}
                </div>

                {topics.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-[#dde3e7] bg-[#f4f7f9] p-8 text-center text-sm text-[#64707a]">
                    Unggah materi terlebih dahulu untuk mendeteksi topik.
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    {topics.map((topic) => {
                      const cached = summaryMap.get(topic.topic_label);
                      const isGenerating = generatingTopic === topic.topic_label;
                      const isCollapsed = Boolean(collapsedTopics[topic.topic_label]);
                      return (
                        <article
                          key={topic.topic_label}
                          className="rounded-2xl border border-[#dde3e7] bg-white p-6 shadow-[0_-4px_16px_rgba(8,42,28,0.03),0_8px_24px_rgba(8,42,28,0.05)]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h2 className="text-lg font-medium tracking-[-0.03em] text-[#082a1c]">
                                {topic.topic_label}
                              </h2>
                              <p className="text-xs text-[#64707a]">
                                {topic.chunk_count} bagian materi
                                {cached?.source === "mcp" ? " • Via MCP Agent" : ""}
                                {cached?.style_tag ? ` (${cached.style_tag})` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={generatingTopic !== null}
                                onClick={() =>
                                  handleGenerateSummary(topic.topic_label)
                                }
                              >
                                {isGenerating
                                  ? "Membuat..."
                                  : cached
                                    ? "Buat Ulang Ringkasan"
                                    : "Buat Ringkasan"}
                              </Button>
                              <button
                                type="button"
                                aria-expanded={!isCollapsed}
                                aria-label={
                                  isCollapsed
                                    ? `Buka ringkasan ${topic.topic_label}`
                                    : `Tutup ringkasan ${topic.topic_label}`
                                }
                                onClick={() =>
                                  setCollapsedTopics((prev) => ({
                                    ...prev,
                                    [topic.topic_label]: !prev[topic.topic_label],
                                  }))
                                }
                                className="inline-flex min-h-9 min-w-11 items-center justify-center rounded-full bg-[#f4f7f9] px-3 text-[#082a1c] transition-colors hover:bg-[#dde3e7] cursor-pointer"
                              >
                                {isCollapsed ? (
                                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          </div>

                          {!isCollapsed && (
                            cached ? (
                              <div className="mt-4 border-t border-[#dde3e7] pt-4">
                                <MarkdownView content={cached.summary_md} />
                                {cached.key_terms.length > 0 && (
                                  <p className="mt-4 text-xs leading-relaxed text-[#525e67]">
                                    <strong className="text-[#082a1c]">Istilah Kunci:</strong>{" "}
                                    {cached.key_terms.join(" • ")}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className="mt-3 text-sm text-[#64707a]">
                                Belum ada ringkasan. Klik &ldquo;Buat
                                Ringkasan&rdquo; untuk membuat rangkuman cepat.
                              </p>
                            )
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}

                {hasMcpEnabled && (
                  <div className="mt-6">
                    <McpPromptCopy
                      items={[
                        {
                          label: "Buat & Simpan Ringkasan Pribadi",
                          toolName: "save_summary",
                          prompt: `Baca modul "${subject.name}" (module_id: "${subject.id}") menggunakan get_module_toc dan get_module_pages, lalu buatkan ringkasan Bahasa Indonesia dengan gaya belajar Cornell/poin padat dan simpan hasilnya ke akun saya memakai save_summary.`,
                        },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}

            {activeTab === "exam" && (
              <div className="mt-6 grid gap-8 lg:grid-cols-3">
                <section className="rounded-2xl bg-[#082a1c] p-6 text-white lg:col-span-1">
                  <h2 className="text-lg font-medium tracking-[-0.03em] text-white">
                    Mulai Latihan Baru
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-white/75">
                    Sistem akan mengacak materi dan membuat{" "}
                    <strong className="text-[#cdff8c]">
                      {examType === "mcq_50"
                        ? "50 soal pilihan ganda"
                        : "5 soal esai"}
                    </strong>{" "}
                    baru yang belum pernah keluar sebelumnya.
                  </p>

                  <fieldset className="mt-5 space-y-2.5">
                    <legend className="text-sm font-medium text-white">
                      Format Latihan Ujian
                    </legend>
                    <label
                      htmlFor="exam-type-mcq"
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/20 bg-white/5 p-3 transition-colors hover:border-[#cdff8c]"
                    >
                      <input
                        id="exam-type-mcq"
                        name="exam_type"
                        type="radio"
                        value="mcq_50"
                        checked={examType === "mcq_50"}
                        onChange={() => setExamType("mcq_50")}
                        className="mt-1 h-4 w-4 accent-[#cdff8c]"
                      />
                      <span className="text-sm text-white">
                        <span className="block font-semibold">
                          Pilihan Ganda (50 Soal)
                        </span>
                        <span className="text-xs text-white/75">
                          Ujian objektif 50 butir soal.
                        </span>
                      </span>
                    </label>
                    <label
                      htmlFor="exam-type-essay"
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/20 bg-white/5 p-3 transition-colors hover:border-[#cdff8c]"
                    >
                      <input
                        id="exam-type-essay"
                        name="exam_type"
                        type="radio"
                        value="essay_5"
                        checked={examType === "essay_5"}
                        onChange={() => setExamType("essay_5")}
                        className="mt-1 h-4 w-4 accent-[#cdff8c]"
                      />
                      <span className="text-sm text-white">
                        <span className="block font-semibold">
                          Esai (5 Soal)
                        </span>
                        <span className="text-xs text-white/75">
                          Ujian uraian dengan penilaian rubrik AI.
                        </span>
                      </span>
                    </label>
                  </fieldset>

                  <div className="mt-5 flex items-center gap-2.5">
                    <input
                      id="use-timer"
                      type="checkbox"
                      checked={useTimer}
                      onChange={(e) => setUseTimer(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#cdff8c]"
                    />
                    <label
                      htmlFor="use-timer"
                      className="text-sm font-medium text-white"
                    >
                      Gunakan timer simulasi UAS (90 menit)
                    </label>
                  </div>

                  <Button
                    type="button"
                    variant="heroPrimary"
                    disabled={startingExam || resources.length === 0}
                    onClick={handleStartExam}
                    className="mt-6 w-full"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    {startingExam
                      ? examProgress || "Menyusun Soal Acak..."
                      : "Mulai Ujian Sekarang"}
                  </Button>
                </section>

                <section className="lg:col-span-2">
                  <h2 className="text-base font-semibold tracking-[-0.02em] text-[#082a1c]">
                    Riwayat Latihan Ujian
                  </h2>
                  {attempts.length === 0 ? (
                    <div className="mt-3 rounded-2xl border border-dashed border-[#dde3e7] bg-[#f4f7f9] p-8 text-center text-sm text-[#64707a]">
                      Belum ada riwayat latihan ujian untuk mata kuliah ini.
                    </div>
                  ) : (
                    <ul className="mt-3 divide-y divide-[#dde3e7] overflow-hidden rounded-2xl border border-[#dde3e7] bg-[#f4f7f9]">
                      {attempts.map((att) => (
                        <li
                          key={att.id}
                          className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#dde3e7]/50"
                        >
                          <div>
                            <p className="text-sm font-semibold text-[#082a1c]">
                              {att.exam_type === "mcq_50"
                                ? "50 Pilihan Ganda"
                                : "5 Soal Esai"}{" "}
                              {att.duration_minutes
                                ? `• ${att.duration_minutes} menit`
                                : "• Tanpa batas waktu"}
                              {att.source === "mcp" ? " • Via MCP Agent" : ""}
                            </p>
                            <p className="mt-0.5 text-xs text-[#64707a]">
                              Dimulai:{" "}
                              {new Date(att.started_at).toLocaleString("id-ID")}
                            </p>
                          </div>

                          <div className="flex items-center gap-3">
                            {att.submitted_at ? (
                              <span className="text-sm font-semibold text-[#082a1c]">
                                Nilai: {att.score ?? 0} / 100
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-[#525e67]">
                                Belum Selesai
                              </span>
                            )}
                            <ButtonLink
                              href={`/exams/${att.id}`}
                              variant="outline"
                              size="sm"
                            >
                              {att.submitted_at ? "Lihat Pembahasan" : "Lanjutkan"}
                            </ButtonLink>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {hasMcpEnabled && (
                    <div className="mt-6">
                      <McpPromptCopy
                        items={[
                          {
                            label:
                              examType === "essay_5"
                                ? "Buat & Simpan Kuis Esai"
                                : "Buat & Simpan Kuis Pilihan Ganda",
                            toolName: "save_quiz",
                            prompt:
                              examType === "essay_5"
                                ? `Baca modul "${subject.name}" (module_id: "${subject.id}") via get_module_toc dan get_module_pages, buat 5 soal esai analitis beserta model_answer dan explanation, lalu simpan ke skim.it menggunakan save_quiz dengan quiz_type "essay".`
                                : `Baca modul "${subject.name}" (module_id: "${subject.id}") via get_module_toc dan get_module_pages, buat 20 soal pilihan ganda (4 opsi A-D) yang menantang beserta kunci dan pembahasan, lalu simpan ke skim.it menggunakan save_quiz dengan quiz_type "mcq".`,
                          },
                          {
                            label: "Latihan Remedial Topik Lemah",
                            toolName: "get_weak_topics",
                            prompt: `Panggil get_weak_topics untuk module_id "${subject.id}" (${subject.name}), baca ulang materi terkait lewat search_module, jelaskan konsep yang masih keliru, lalu simpan 10 soal latihan remedial baru menggunakan save_quiz.`,
                          },
                        ]}
                      />
                    </div>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default function SubjectDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-sm text-[#64707a]">
          Memuat ruang belajar...
        </div>
      }
    >
      <SubjectDetailContent />
    </Suspense>
  );
}
