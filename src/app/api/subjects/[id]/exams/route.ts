import { NextResponse } from "next/server";
import {
  getAuthenticatedContext,
  readJsonWithLimit,
  refundPlatformCredit,
  resolveUserAiConfig,
  shuffleArray,
} from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashQuestion } from "@/lib/crypto";
import { generateEssayExam, runWithFallback } from "@/lib/ai";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: subjectId } = await context.params;
  const { supabase, user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: subject } = await admin
    .from("subjects")
    .select("*")
    .eq("id", subjectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!subject) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const bodyRes = await readJsonWithLimit<{
    exam_type?: unknown;
    duration_minutes?: number | null;
  }>(request, 4 * 1024, { allowEmpty: true });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const body = bodyRes.data;
  let examType: "mcq_50" | "essay_5" =
    subject.exam_type === "essay_5" ? "essay_5" : "mcq_50";
  if (body.exam_type !== undefined) {
    if (body.exam_type !== "mcq_50" && body.exam_type !== "essay_5") {
      return NextResponse.json(
        { error: "Pilih jenis ujian: Pilihan Ganda (50 soal) atau Esai (5 soal)." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    examType = body.exam_type;
  }
  const durationMinutes =
    typeof body.duration_minutes === "number" &&
    Number.isFinite(body.duration_minutes) &&
    body.duration_minutes > 0 &&
    body.duration_minutes <= 360
      ? Math.floor(body.duration_minutes)
      : null;

  const { data: chunks } = await admin
    .from("resource_chunks")
    .select("topic_label, content")
    .eq("subject_id", subjectId)
    .eq("user_id", user.id);

  if (!chunks || chunks.length === 0) {
    return NextResponse.json(
      { error: "Unggah minimal satu materi sebelum memulai latihan ujian." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const aiResolution = await resolveUserAiConfig(supabase, user.id, 2);
  if (aiResolution.configs.length === 0) {
    return NextResponse.json(
      { error: aiResolution.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const billingMode = aiResolution.creditReserved ? "platform" : "byok";
  let llmInvoked = false;

  const refundIfUnused = async () => {
    if (aiResolution.creditReserved && !llmInvoked) {
      await refundPlatformCredit(user.id, aiResolution.creditsCharged);
    }
  };

  if (examType === "mcq_50") {
    const { data: attempt, error: attemptError } = await admin
      .from("exam_attempts")
      .insert({
        subject_id: subjectId,
        user_id: user.id,
        exam_type: "mcq_50",
        duration_minutes: durationMinutes,
        max_score: 100,
        source: "ai",
        billing_mode: billingMode,
        status: "in_progress",
      })
      .select("id")
      .single();

    if (attemptError || !attempt) {
      await refundIfUnused();
      if (attemptError?.message?.includes("EXAM_ATTEMPT_LIMIT_REACHED")) {
        return NextResponse.json(
          { error: "Batas maksimal sesi ujian untuk mata kuliah ini telah tercapai." },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json(
        { error: "Gagal membuat sesi ujian." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        attempt_id: attempt.id,
        exam_type: "mcq_50",
        total_batches: 5,
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  }

  // Create attempt before invoking LLM so in-flight subject deletion cannot trigger a free refund.
  const { data: attempt, error: attemptError } = await admin
    .from("exam_attempts")
    .insert({
      subject_id: subjectId,
      user_id: user.id,
      exam_type: "essay_5",
      duration_minutes: durationMinutes,
      max_score: 100,
      source: "ai",
      billing_mode: billingMode,
      status: "in_progress",
    })
    .select("id")
    .single();

  if (attemptError || !attempt) {
    await refundIfUnused();
    if (attemptError?.message?.includes("EXAM_ATTEMPT_LIMIT_REACHED")) {
      return NextResponse.json(
        { error: "Batas maksimal sesi ujian untuk mata kuliah ini telah tercapai." },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: "Gagal membuat sesi ujian esai." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const { data: pastQuestions } = await admin
    .from("exam_questions")
    .select("question_text, question_hash")
    .eq("subject_id", subjectId)
    .eq("user_id", user.id);

  const seenHashes = new Set((pastQuestions ?? []).map((q) => q.question_hash));
  const previousStems = (pastQuestions ?? []).map((q) => q.question_text);

  try {
    const sampledChunks = shuffleArray(chunks).slice(0, 10);
    llmInvoked = true;
    const essays = await runWithFallback(aiResolution.configs, (cfg) =>
      generateEssayExam(
        cfg,
        subject.name,
        sampledChunks,
        5,
        previousStems
      )
    );

    const uniqueEssays = essays.filter((e) => {
      const h = hashQuestion(e.question_text);
      if (seenHashes.has(h)) return false;
      seenHashes.add(h);
      return true;
    });

    const finalEssays = shuffleArray(
      uniqueEssays.length > 0 ? uniqueEssays : essays
    ).slice(0, 5);

    if (finalEssays.length === 0) {
      await admin
        .from("exam_attempts")
        .delete()
        .eq("id", attempt.id)
        .eq("user_id", user.id);
      return NextResponse.json(
        { error: "AI tidak menghasilkan soal esai yang valid. Silakan coba lagi." },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    const rows = finalEssays.map((q, idx) => ({
      attempt_id: attempt.id,
      subject_id: subjectId,
      user_id: user.id,
      question_index: idx,
      topic_label: q.topic_label,
      question_text: q.question_text,
      question_hash: hashQuestion(q.question_text),
      options_json: null,
      correct_answer: q.model_answer,
      explanation: q.explanation,
    }));

    const { error: qError } = await admin.from("exam_questions").insert(rows);
    if (qError) {
      await admin
        .from("exam_attempts")
        .delete()
        .eq("id", attempt.id)
        .eq("user_id", user.id);
      return NextResponse.json(
        { error: "Gagal menyimpan soal esai." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { attempt_id: attempt.id, exam_type: "essay_5", total_batches: 0 },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[subjects/exams] Essay generation error:", err);
    await admin
      .from("exam_attempts")
      .delete()
      .eq("id", attempt.id)
      .eq("user_id", user.id);
    await refundIfUnused();
    return NextResponse.json(
      { error: "Terjadi kesalahan saat membuat soal esai. Silakan coba lagi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
