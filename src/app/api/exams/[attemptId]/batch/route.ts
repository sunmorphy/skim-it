import { NextResponse } from "next/server";
import {
  getAuthenticatedContext,
  readJsonWithLimit,
  resolveUserAiConfig,
  shuffleArray,
} from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashQuestion } from "@/lib/crypto";
import { generateMcqBatch, runWithFallback } from "@/lib/ai";

const MAX_MCQ_QUESTIONS = 50;
const MAX_MCQ_BATCHES = 6;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const { attemptId } = await context.params;
  const { supabase, user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const bodyRes = await readJsonWithLimit<{
    count?: number;
  }>(request, 4 * 1024, { allowEmpty: true });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const body = bodyRes.data;
  const requestedRaw = Number(body.count ?? 10);
  const requestedCount = Number.isFinite(requestedRaw)
    ? Math.min(10, Math.max(1, Math.floor(requestedRaw)))
    : 10;

  const admin = createAdminClient();
  const { data: attempt } = await admin
    .from("exam_attempts")
    .select(
      "id, subject_id, exam_type, status, submitted_at, source, billing_mode, subjects(name)"
    )
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!attempt || attempt.exam_type !== "mcq_50") {
    return NextResponse.json(
      { error: "Sesi ujian pilihan ganda tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  if (attempt.status !== "in_progress" || attempt.submitted_at) {
    return NextResponse.json(
      { error: "Ujian ini sudah dikumpulkan dan tidak dapat ditambah soal lagi." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (attempt.source !== "ai") {
    return NextResponse.json(
      { error: "Sesi kuis ini tidak mendukung penambahan soal otomatis." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const requiredMode = attempt.billing_mode === "byok" ? "byok" : "platform";
  const aiResolution = await resolveUserAiConfig(supabase, user.id, 0, {
    requiredMode,
  });
  if (aiResolution.configs.length === 0) {
    return NextResponse.json(
      { error: aiResolution.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: chunks } = await admin
    .from("resource_chunks")
    .select("topic_label, content")
    .eq("subject_id", attempt.subject_id)
    .eq("user_id", user.id);

  if (!chunks || chunks.length === 0) {
    return NextResponse.json(
      { error: "Materi mata kuliah tidak ditemukan." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: slotRows, error: slotError } = await admin.rpc(
    "claim_exam_batch_slot",
    {
      p_attempt_id: attemptId,
      p_user_id: user.id,
      p_requested_count: requestedCount,
      p_max_questions: MAX_MCQ_QUESTIONS,
      p_max_batches: MAX_MCQ_BATCHES,
    }
  );

  const slot = Array.isArray(slotRows) ? slotRows[0] : slotRows;
  if (slotError || !slot) {
    console.error("[exams/batch] claim_exam_batch_slot error:", slotError);
    return NextResponse.json(
      { error: "Gagal memeriksa batas soal untuk sesi ujian ini." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!slot.allowed) {
    const status = slot.reason === "not_found" ? 404 : 400;
    const msg =
      slot.reason === "already_submitted"
        ? "Ujian ini sudah dikumpulkan dan tidak dapat ditambah soal lagi."
        : slot.reason === "unsupported_source"
          ? "Sesi kuis ini tidak mendukung penambahan soal otomatis."
          : "Batas maksimal 50 soal untuk sesi ujian ini sudah tercapai.";
    return NextResponse.json({ error: msg }, { status, headers: NO_STORE_HEADERS });
  }

  const grantCount: number = slot.grant_count;
  const startIndex: number = slot.start_index;

  const { data: pastQuestions } = await admin
    .from("exam_questions")
    .select("question_text, question_hash")
    .eq("subject_id", attempt.subject_id)
    .eq("user_id", user.id);

  const seenHashes = new Set((pastQuestions ?? []).map((q) => q.question_hash));
  const previousStems = (pastQuestions ?? []).map((q) => q.question_text);
  const subjectName =
    (attempt.subjects as { name?: string } | null)?.name || "Mata Kuliah";

  let llmInvoked = false;

  try {
    const sampledChunks = shuffleArray(chunks).slice(0, 8);
    llmInvoked = true;
    const batch = await runWithFallback(aiResolution.configs, (cfg) =>
      generateMcqBatch(cfg, subjectName, sampledChunks, grantCount, previousStems)
    );

    const rows = [];

    for (const item of batch) {
      if (rows.length >= grantCount) break;
      const qHash = hashQuestion(item.question_text);
      if (seenHashes.has(qHash)) continue;
      seenHashes.add(qHash);
      rows.push({
        attempt_id: attemptId,
        subject_id: attempt.subject_id,
        user_id: user.id,
        question_index: startIndex + rows.length,
        topic_label: item.topic_label,
        question_text: item.question_text,
        question_hash: qHash,
        options_json: item.options,
        correct_answer: item.correct_answer,
        explanation: item.explanation,
      });
    }

    if (rows.length > 0) {
      const { error: insertError } = await admin
        .from("exam_questions")
        .insert(rows);
      if (insertError) {
        console.error("[exams/batch] insert error:", insertError);
        await admin.rpc("release_exam_batch_slot", {
          p_attempt_id: attemptId,
          p_user_id: user.id,
          p_unused_questions: grantCount,
          p_revert_batch: false,
        });
        const isClosed = insertError.message?.includes("EXAM_ALREADY_SUBMITTED");
        return NextResponse.json(
          {
            error: isClosed
              ? "Ujian sudah dikumpulkan sehingga soal baru tidak dapat ditambahkan."
              : "Gagal menyimpan batch soal.",
          },
          { status: isClosed ? 409 : 500, headers: NO_STORE_HEADERS }
        );
      }
    }

    const unused = grantCount - rows.length;
    if (unused > 0) {
      await admin.rpc("release_exam_batch_slot", {
        p_attempt_id: attemptId,
        p_user_id: user.id,
        p_unused_questions: unused,
        p_revert_batch: false,
      });
    }

    const { count: currentTotal } = await admin
      .from("exam_questions")
      .select("id", { count: "exact", head: true })
      .eq("attempt_id", attemptId)
      .eq("user_id", user.id);

    return NextResponse.json(
      {
        added: rows.length,
        total: currentTotal ?? startIndex + rows.length,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[exams/batch] AI batch error:", err);
    await admin.rpc("release_exam_batch_slot", {
      p_attempt_id: attemptId,
      p_user_id: user.id,
      p_unused_questions: grantCount,
      p_revert_batch: !llmInvoked,
    });
    return NextResponse.json(
      { error: "Gagal membuat batch soal AI. Silakan coba lagi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
