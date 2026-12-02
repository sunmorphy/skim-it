import { NextResponse } from "next/server";
import { z } from "zod";
import {
  FREE_MAX_SUBJECTS,
  getAuthenticatedContext,
  readJsonWithLimit,
} from "@/lib/api-helpers";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

const createSubjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Nama mata kuliah wajib diisi.")
    .max(120, "Nama mata kuliah terlalu panjang."),
  course_code: z.string().trim().max(30, "Kode mata kuliah terlalu panjang.").optional(),
  exam_type: z
    .enum(["mcq_50", "essay_5"], {
      message: "Pilih jenis ujian: Pilihan Ganda (50 soal) atau Esai (5 soal).",
    })
    .optional(),
});

export async function GET() {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();
  const { data, error: dbError } = await admin
    .from("subjects")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(200);

  if (dbError) {
    return NextResponse.json(
      { error: "Gagal memuat daftar mata kuliah." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ subjects: data ?? [] }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const bodyRes = await readJsonWithLimit(request, 8 * 1024);
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const parsed = createSubjectSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Data mata kuliah tidak valid.";
    return NextResponse.json(
      { error: firstIssue },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const name = parsed.data.name;
  const courseCode = parsed.data.course_code?.toUpperCase() || null;
  const examType = parsed.data.exam_type ?? "mcq_50";

  const admin = createAdminClient();
  const [{ data: profile }, { count: subjectCount }] = await Promise.all([
    admin
      .from("profiles")
      .select("plan_tier")
      .eq("id", user.id)
      .maybeSingle(),
    admin
      .from("subjects")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
  ]);

  const limitMessage = `Paket Free dibatasi maksimal ${FREE_MAX_SUBJECTS} mata kuliah. Upgrade ke Pass Ujian untuk mata kuliah tanpa batas.`;

  if (profile?.plan_tier !== "paid" && (subjectCount ?? 0) >= FREE_MAX_SUBJECTS) {
    return NextResponse.json(
      { error: limitMessage },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error: insertError } = await admin
    .from("subjects")
    .insert({
      user_id: user.id,
      name,
      course_code: courseCode,
      exam_type: examType,
    })
    .select()
    .single();

  if (insertError) {
    if (insertError.message?.includes("FREE_SUBJECT_LIMIT_REACHED")) {
      return NextResponse.json(
        { error: limitMessage },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: "Gagal membuat mata kuliah." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { subject: data },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
