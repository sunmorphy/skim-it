import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getAuthenticatedContext,
  readJsonWithLimit,
  refundPlatformCredit,
  resolveUserAiConfig,
} from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  gradeEssayExam,
  MAX_ESSAY_ANSWER_CHARS,
  runWithFallback,
} from "@/lib/ai";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const MAX_SUBMIT_BODY_BYTES = 128 * 1024;
const MAX_ESSAY_GRADING_ATTEMPTS = 1;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MCQ_ANSWER_PATTERN = /^[ABCD]?$/;

const submitSchema = z.object({
  answers: z
    .record(
      z
        .string()
        .min(1)
        .max(64)
        .refine((k) => !k.includes("\u0000"), "Kunci jawaban tidak valid."),
      z
        .string()
        .max(MAX_ESSAY_ANSWER_CHARS, "Jawaban terlalu panjang.")
        .refine((v) => !v.includes("\u0000"), "Jawaban mengandung karakter tidak valid.")
    )
    .refine((obj) => Object.keys(obj).length <= 50, "Jumlah jawaban melebihi batas.")
    .default({}),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const { attemptId } = await context.params;
  const { supabase, user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  if (!UUID_PATTERN.test(attemptId)) {
    return NextResponse.json(
      { error: "ID sesi ujian tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const bodyRes = await readJsonWithLimit(request, MAX_SUBMIT_BODY_BYTES, {
    tooLargeMessage: "Ukuran payload jawaban terlalu besar.",
  });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = submitSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Format jawaban tidak valid.";
    return NextResponse.json(
      { error: firstIssue },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const answersMap = parsed.data.answers;

  const admin = createAdminClient();
  const lockTimestamp = new Date().toISOString();

  const { data: claimRows, error: claimErr } = await admin.rpc(
    "claim_exam_grading_lock",
    {
      p_attempt_id: attemptId,
      p_user_id: user.id,
      p_lock_ts: lockTimestamp,
      p_max_essay_attempts: MAX_ESSAY_GRADING_ATTEMPTS,
    }
  );

  const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
  if (claimErr || !claim) {
    console.error("[exams/submit] claim_exam_grading_lock error:", claimErr);
    return NextResponse.json(
      { error: "Gagal mengunci sesi ujian untuk penilaian." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!claim.allowed) {
    if (claim.reason === "not_found") {
      return NextResponse.json(
        { error: "Sesi ujian tidak ditemukan." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: "Ujian ini sudah dikumpulkan atau sedang dinilai." },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  const { data: subjectRow } = await admin
    .from("subjects")
    .select("name")
    .eq("id", claim.subject_id)
    .eq("user_id", user.id)
    .maybeSingle();

  const releaseClaim = async (revertAttempt: boolean) => {
    await admin.rpc("release_exam_grading_lock", {
      p_attempt_id: attemptId,
      p_user_id: user.id,
      p_lock_ts: lockTimestamp,
      p_revert_attempt: revertAttempt,
    });
  };

  let reservedEssayCredit = 0;
  let llmInvoked = false;

  try {
    const { data: questions } = await admin
      .from("exam_questions")
      .select("*")
      .eq("attempt_id", attemptId)
      .eq("user_id", user.id)
      .order("question_index", { ascending: true });

    if (!questions || questions.length === 0) {
      await releaseClaim(true);
      return NextResponse.json(
        { error: "Daftar soal ujian tidak ditemukan." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    let totalScore = 0;
    const gradeUpdates: {
      id: string;
      user_answer: string | null;
      is_correct: boolean;
      points_earned: number;
      ai_feedback: string | null;
    }[] = [];

    if (claim.exam_type === "mcq_50") {
      for (const q of questions) {
        const normalized = (answersMap[q.id] || "").trim().toUpperCase();
        if (!MCQ_ANSWER_PATTERN.test(normalized)) {
          await releaseClaim(true);
          return NextResponse.json(
            { error: "Jawaban pilihan ganda harus berupa A, B, C, D, atau kosong." },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
      }

      const pointsPerQuestion = 100 / questions.length;
      for (const q of questions) {
        const userAnswer = (answersMap[q.id] || "").trim().toUpperCase();
        const isCorrect =
          userAnswer.length > 0 && userAnswer === q.correct_answer;
        const points = isCorrect ? pointsPerQuestion : 0;
        totalScore += points;

        gradeUpdates.push({
          id: q.id,
          user_answer: userAnswer || null,
          is_correct: isCorrect,
          points_earned: Number(points.toFixed(2)),
          ai_feedback: null,
        });
      }
    } else {
      if (questions.length > 5) {
        await releaseClaim(true);
        return NextResponse.json(
          { error: "Jumlah soal esai melebihi batas maksimal 5 soal." },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const creditCost = claim.billing_mode === "platform" ? 0 : 1;
      const aiResolution = await resolveUserAiConfig(supabase, user.id, creditCost, {
        requiredMode: claim.billing_mode === "byok" ? "byok" : undefined,
      });
      if (aiResolution.configs.length === 0) {
        await releaseClaim(true);
        return NextResponse.json(
          {
            error:
              aiResolution.error ||
              "Konfigurasi AI diperlukan untuk menilai jawaban esai.",
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      reservedEssayCredit = aiResolution.creditsCharged;

      const subjectName = subjectRow?.name || "Mata Kuliah";

      const gradeInputs = questions.map((q) => ({
        question_index: q.question_index,
        question_text: q.question_text,
        model_answer: q.correct_answer || "",
        user_answer: (answersMap[q.id] || "").trim().slice(0, MAX_ESSAY_ANSWER_CHARS),
      }));

      llmInvoked = true;
      const graded = await runWithFallback(aiResolution.configs, (cfg) =>
        gradeEssayExam(cfg, subjectName, gradeInputs)
      );
      const gradeByIdx = new Map(graded.map((g) => [g.question_index, g]));
      const maxPointsPerQuestion = questions.length > 0 ? 100 / questions.length : 20;

      for (const q of questions) {
        const result = gradeByIdx.get(q.question_index);
        const rawPoints = Number(result?.points_earned);
        const earned = Number.isFinite(rawPoints)
          ? Math.max(0, Math.min(20, rawPoints))
          : 0;
        const normalizedPoints =
          questions.length === 5 ? earned : (earned / 20) * maxPointsPerQuestion;
        totalScore += normalizedPoints;

        const feedback =
          typeof result?.ai_feedback === "string" && result.ai_feedback.trim()
            ? result.ai_feedback.replace(/\u0000/g, "").trim().slice(0, 4000)
            : "Penilaian selesai.";

        gradeUpdates.push({
          id: q.id,
          user_answer:
            (answersMap[q.id] || "").trim().slice(0, MAX_ESSAY_ANSWER_CHARS) ||
            null,
          points_earned: Number(earned.toFixed(2)),
          ai_feedback: feedback,
          is_correct: earned >= 12,
        });
      }
    }

    const safeTotal = Number.isFinite(totalScore)
      ? Math.max(0, Math.min(100, totalScore))
      : 0;
    const finalScore = Number(safeTotal.toFixed(2));
    const submittedAt = new Date().toISOString();

    const { error: finalErr } = await admin.rpc("finalize_exam_submission", {
      p_attempt_id: attemptId,
      p_user_id: user.id,
      p_lock_ts: lockTimestamp,
      p_score: finalScore,
      p_submitted_at: submittedAt,
      p_grades: gradeUpdates,
    });

    if (finalErr) {
      throw new Error(`Gagal memfinalisasi skor ujian: ${finalErr.message}`);
    }

    return NextResponse.json(
      {
        ok: true,
        score: finalScore,
        submitted_at: submittedAt,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[exams/submit] Grading error:", err);
    if (!llmInvoked) {
      await releaseClaim(true);
      if (reservedEssayCredit > 0) {
        await refundPlatformCredit(user.id, reservedEssayCredit);
      }
    }
    return NextResponse.json(
      { error: "Gagal menilai jawaban ujian. Silakan coba lagi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
