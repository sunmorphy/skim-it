import { NextResponse } from "next/server";
import { getAuthenticatedContext } from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: subject, error: subjectError } = await admin
    .from("subjects")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (subjectError || !subject) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const [resourcesRes, chunksRes, summariesRes, attemptsRes] = await Promise.all([
    admin
      .from("resources")
      .select("*")
      .eq("subject_id", id)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    admin
      .from("resource_chunks")
      .select("topic_label")
      .eq("subject_id", id)
      .eq("user_id", user.id)
      .limit(2000),
    admin
      .from("topic_summaries")
      .select("*")
      .eq("subject_id", id)
      .eq("user_id", user.id)
      .order("topic_label", { ascending: true })
      .limit(200),
    admin
      .from("exam_attempts")
      .select(
        "id, subject_id, exam_type, duration_minutes, started_at, submitted_at, status, score, max_score, source"
      )
      .eq("subject_id", id)
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(100),
  ]);

  const topicCounts: Record<string, number> = {};
  for (const row of chunksRes.data ?? []) {
    topicCounts[row.topic_label] = (topicCounts[row.topic_label] || 0) + 1;
  }

  const topics = Object.entries(topicCounts).map(([topic_label, chunk_count]) => ({
    topic_label,
    chunk_count,
  }));

  return NextResponse.json(
    {
      subject,
      resources: resourcesRes.data ?? [],
      topics,
      summaries: summariesRes.data ?? [],
      attempts: attemptsRes.data ?? [],
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { supabase, user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data: resources } = await admin
    .from("resources")
    .select("storage_path")
    .eq("subject_id", id)
    .eq("user_id", user.id);

  const storagePaths = (resources ?? [])
    .map((r) => r.storage_path)
    .filter((p): p is string => Boolean(p));

  if (storagePaths.length > 0) {
    const { error: storageErr } = await supabase.storage
      .from("subject-resources")
      .remove(storagePaths);
    if (storageErr) {
      console.warn("[subjects/delete] Legacy storage cleanup failed:", storageErr);
    }
  }

  const { error: deleteError } = await admin
    .from("subjects")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (deleteError) {
    return NextResponse.json(
      { error: "Gagal menghapus mata kuliah." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
