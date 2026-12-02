import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const { attemptId } = await context.params;
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: attempt, error: attemptError } = await admin
    .from("exam_attempts")
    .select(
      "id, subject_id, exam_type, duration_minutes, started_at, submitted_at, status, score, max_score, source, subjects(id, name, course_code)"
    )
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .single();

  if (attemptError || !attempt) {
    return NextResponse.json(
      { error: "Sesi ujian tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const isFinalized =
    attempt.status === "submitted" &&
    Boolean(attempt.submitted_at) &&
    attempt.score !== null;

  const { data: questions } = await admin
    .from("exam_questions")
    .select(
      isFinalized
        ? "id, attempt_id, question_index, topic_label, question_text, options_json, correct_answer, explanation, user_answer, ai_feedback, points_earned, is_correct"
        : "id, attempt_id, question_index, topic_label, question_text, options_json, user_answer"
    )
    .eq("attempt_id", attemptId)
    .eq("user_id", user.id)
    .order("question_index", { ascending: true });

  return NextResponse.json(
    {
      attempt,
      questions: questions ?? [],
    },
    { headers: NO_STORE_HEADERS }
  );
}
