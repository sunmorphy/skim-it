"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock, XCircle } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button, Textarea } from "@/components/ui";

interface ExamAttempt {
  id: string;
  subject_id: string;
  exam_type: "mcq_50" | "essay_5";
  duration_minutes: number | null;
  started_at: string;
  submitted_at: string | null;
  score: number | null;
  subjects?: {
    id: string;
    name: string;
    course_code: string | null;
  };
}

interface ExamQuestion {
  id: string;
  question_index: number;
  topic_label: string | null;
  question_text: string;
  options_json: string[] | null;
  correct_answer?: string | null;
  explanation?: string | null;
  user_answer?: string | null;
  ai_feedback?: string | null;
  points_earned?: number | null;
  is_correct?: boolean | null;
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function formatSeconds(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0
    ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}`
    : `${pad(mins)}:${pad(secs)}`;
}

function ExamContent() {
  const params = useParams<{ attemptId: string }>();
  const router = useRouter();
  const attemptId = params.attemptId;

  const [attempt, setAttempt] = useState<ExamAttempt | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);

  const loadExam = useCallback(async () => {
    try {
      const res = await fetch(`/api/exams/${attemptId}`);
      if (!res.ok) {
        router.push("/dashboard");
        return;
      }
      const data = await res.json();
      setAttempt(data.attempt);
      setQuestions(data.questions || []);

      const initialAnswers: Record<string, string> = {};
      for (const q of data.questions || []) {
        if (q.user_answer) {
          initialAnswers[q.id] = q.user_answer;
        }
      }
      setAnswers(initialAnswers);

      if (data.attempt?.duration_minutes && !data.attempt?.submitted_at) {
        const startedMs = new Date(data.attempt.started_at).getTime();
        const deadlineMs =
          startedMs + data.attempt.duration_minutes * 60 * 1000;
        const remaining = Math.max(
          0,
          Math.floor((deadlineMs - Date.now()) / 1000)
        );
        setSecondsLeft(remaining);
      } else {
        setSecondsLeft(null);
      }
    } finally {
      setLoading(false);
    }
  }, [attemptId, router]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  const submitExam = useCallback(async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/exams/${attemptId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal mengumpulkan jawaban.");
        return;
      }
      await loadExam();
    } catch {
      setError("Terjadi kesalahan saat mengumpulkan ujian.");
    } finally {
      setSubmitting(false);
    }
  }, [attemptId, answers, loadExam, submitting]);

  useEffect(() => {
    if (secondsLeft === null || attempt?.submitted_at) return;

    if (secondsLeft <= 0 && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      submitExam();
      return;
    }

    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [secondsLeft, attempt?.submitted_at, submitExam]);

  const answeredCount = questions.filter(
    (q) => (answers[q.id] || "").trim().length > 0
  ).length;
  const isSubmitted = Boolean(attempt?.submitted_at);

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <Navbar userEmail="user" />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {loading || !attempt ? (
          <p className="text-sm text-[#64707a]">Memuat soal ujian...</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dde3e7] pb-6">
              <div>
                <Link
                  href={`/subjects/${attempt.subject_id}`}
                  className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-[#64707a] transition-colors hover:text-[#082a1c]"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Kembali ke {attempt.subjects?.name || "Mata Kuliah"}
                </Link>
                <h1 className="mt-2 text-2xl font-medium tracking-[-0.04em] text-[#082a1c] sm:text-3xl">
                  {isSubmitted ? "Hasil & Pembahasan Ujian" : "Simulasi Ujian"}
                </h1>
                <p className="mt-1 text-sm text-[#64707a]">
                  {attempt.exam_type === "mcq_50"
                    ? `${questions.length} Soal Pilihan Ganda`
                    : `${questions.length} Soal Esai`}
                </p>
              </div>

              {isSubmitted ? (
                <div className="rounded-2xl bg-[#082a1c] px-6 py-4 text-right text-white">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#cdff8c]">
                    Skor Akhir
                  </p>
                  <p className="mt-0.5 text-3xl font-medium tracking-[-0.04em] text-white">
                    {attempt.score ?? 0}{" "}
                    <span className="text-base font-normal text-white/70">
                      / 100
                    </span>
                  </p>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  {secondsLeft !== null && (
                    <div
                      aria-live="off"
                      className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 font-mono text-sm font-bold ${
                        secondsLeft < 300
                          ? "border-[#c3392b] bg-[#fde8e6] text-[#c3392b]"
                          : "border-[#dde3e7] bg-[#f4f7f9] text-[#082a1c]"
                      }`}
                    >
                      <Clock className="h-4 w-4" aria-hidden="true" />
                      {formatSeconds(secondsLeft)}
                    </div>
                  )}
                  <Button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmOpen(true)}
                  >
                    {submitting
                      ? "Menilai Jawaban..."
                      : `Kumpulkan (${answeredCount}/${questions.length})`}
                  </Button>
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="mt-5 rounded-xl border border-[#c3392b]/30 bg-[#fde8e6] px-4 py-3 text-sm text-[#c3392b]"
              >
                {error}
              </div>
            )}

            <div className="mt-8 grid gap-8 lg:grid-cols-4">
              <aside
                aria-label="Navigasi nomor soal"
                className="lg:col-span-1"
              >
                <div className="sticky top-20 rounded-2xl bg-[#f4f7f9] p-5">
                  <h2 className="text-sm font-semibold tracking-[-0.02em] text-[#082a1c]">
                    Daftar Soal ({answeredCount}/{questions.length} terjawab)
                  </h2>
                  <div className="mt-3.5 grid grid-cols-5 gap-2">
                    {questions.map((q, idx) => {
                      const hasAns = (answers[q.id] || "").trim().length > 0;
                      let pillStyle =
                        "border-[#dde3e7] bg-white text-[#082a1c] hover:bg-[#dde3e7]";
                      if (isSubmitted) {
                        pillStyle = q.is_correct
                          ? "border-[#082a1c] bg-[#cdff8c] text-[#082a1c] font-bold"
                          : "border-[#c3392b] bg-[#fde8e6] text-[#c3392b] font-bold";
                      } else if (hasAns) {
                        pillStyle =
                          "border-[#082a1c] bg-[#082a1c] text-white font-semibold";
                      }

                      return (
                        <a
                          key={q.id}
                          href={`#soal-${idx + 1}`}
                          className={`inline-flex min-h-9 items-center justify-center rounded-[10px] border text-xs transition-colors ${pillStyle}`}
                        >
                          {idx + 1}
                        </a>
                      );
                    })}
                  </div>
                </div>
              </aside>

              <div className="space-y-6 lg:col-span-3">
                {questions.map((q, idx) => (
                  <article
                    key={q.id}
                    id={`soal-${idx + 1}`}
                    className="scroll-mt-24 rounded-2xl border border-[#dde3e7] bg-white p-6 shadow-[0_-4px_16px_rgba(8,42,28,0.03),0_8px_24px_rgba(8,42,28,0.05)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-[#525e67]">
                        Soal {idx + 1}
                        {q.topic_label ? ` • ${q.topic_label}` : ""}
                      </span>

                      {isSubmitted && (
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            q.is_correct ? "text-[#082a1c]" : "text-[#a62619]"
                          }`}
                        >
                          {q.is_correct ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {attempt.exam_type === "mcq_50"
                            ? q.is_correct
                              ? "Benar"
                              : "Salah"
                            : `${q.points_earned ?? 0} / 20 Poin`}
                        </span>
                      )}
                    </div>

                    <p className="mt-4 text-base leading-relaxed font-medium text-[#082a1c]">
                      {q.question_text}
                    </p>

                    {attempt.exam_type === "mcq_50" && q.options_json ? (
                      <fieldset className="mt-4 space-y-2.5" disabled={isSubmitted}>
                        <legend className="sr-only">
                          Pilihan jawaban untuk soal {idx + 1}
                        </legend>
                        {q.options_json.map((optText, optIdx) => {
                          const letter = OPTION_LETTERS[optIdx];
                          const isSelected = answers[q.id] === letter;
                          const isKey = isSubmitted && q.correct_answer === letter;

                          let boxClass =
                            "border-[#dde3e7] bg-white hover:border-[#082a1c]";
                          if (isSubmitted) {
                            if (isKey) {
                              boxClass = "border-[#082a1c] bg-[#cdff8c]/45";
                            } else if (isSelected && !isKey) {
                              boxClass = "border-[#c3392b] bg-[#fde8e6]";
                            }
                          } else if (isSelected) {
                            boxClass = "border-[#082a1c] bg-[#f4f7f9]";
                          }

                          return (
                            <label
                              key={letter}
                              htmlFor={`${q.id}-${letter}`}
                              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm transition-colors ${boxClass}`}
                            >
                              <input
                                id={`${q.id}-${letter}`}
                                name={`question-${q.id}`}
                                type="radio"
                                value={letter}
                                checked={isSelected}
                                onChange={() =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: letter,
                                  }))
                                }
                                className="mt-0.5 h-4 w-4 accent-[#082a1c]"
                              />
                              <span className="text-[#082a1c]">
                                <strong className="mr-1.5">{letter}.</strong>
                                {optText}
                              </span>
                            </label>
                          );
                        })}
                      </fieldset>
                    ) : (
                      <div className="mt-4">
                        <label
                          htmlFor={`essay-${q.id}`}
                          className="block text-xs font-semibold text-[#082a1c]"
                        >
                          Jawaban Anda
                        </label>
                        <Textarea
                          id={`essay-${q.id}`}
                          rows={5}
                          disabled={isSubmitted}
                          value={answers[q.id] || ""}
                          onChange={(e) =>
                            setAnswers((prev) => ({
                              ...prev,
                              [q.id]: e.target.value,
                            }))
                          }
                          placeholder="Tulis jawaban esai Anda secara jelas dan terstruktur..."
                          className="mt-1.5"
                        />
                      </div>
                    )}

                    {isSubmitted && (
                      <div className="mt-4 space-y-2 rounded-xl bg-[#f4f7f9] p-4 text-sm">
                        {attempt.exam_type === "mcq_50" ? (
                          <p className="font-semibold text-[#082a1c]">
                            Kunci Jawaban: {q.correct_answer}
                          </p>
                        ) : (
                          <div>
                            <p className="font-semibold text-[#082a1c]">
                              Contoh Jawaban Ideal:
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-[#64707a]">
                              {q.correct_answer}
                            </p>
                          </div>
                        )}

                        {q.ai_feedback && (
                          <p className="text-[#082a1c]">
                            <strong>Umpan Balik Penilai:</strong>{" "}
                            {q.ai_feedback}
                          </p>
                        )}

                        {q.explanation && (
                          <p className="text-[#64707a]">
                            <strong className="text-[#082a1c]">Pembahasan:</strong>{" "}
                            {q.explanation}
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </>
        )}
      </main>

      <ConfirmDialog
        open={confirmOpen}
        title="Kumpulkan Jawaban Ujian?"
        description={`Anda telah menjawab ${answeredCount} dari ${questions.length} soal. Setelah dikumpulkan, jawaban tidak dapat diubah lagi.`}
        confirmLabel="Ya, Kumpulkan Sekarang"
        onConfirm={() => {
          setConfirmOpen(false);
          submitExam();
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

export default function ExamPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-sm text-[#64707a]">
          Memuat sesi ujian...
        </div>
      }
    >
      <ExamContent />
    </Suspense>
  );
}
