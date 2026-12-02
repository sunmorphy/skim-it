import { NextResponse } from "next/server";
import { z } from "zod";
import {
  FREE_MAX_UPLOAD_CHARS,
  getAuthenticatedContext,
  readJsonWithLimit,
} from "@/lib/api-helpers";
import { incrementRateLimit } from "@/lib/redis";
import { createAdminClient } from "@/lib/supabase/admin";
import { chunkTextByTopics, compressModuleText } from "@/lib/parsers";

const FREE_MAX_PAGES = 30;
const FREE_MAX_RESOURCES_PER_SUBJECT = 10;
const PAID_MAX_UPLOAD_CHARS = 1_500_000;
const PAID_MAX_PAGES = 500;
const PAID_MAX_RESOURCES_PER_SUBJECT = 100;
const MAX_PAGE_CHARS = 15_000;
const MAX_RAW_PAGE_CHARS = 30_000;
const MAX_UPLOAD_BODY_BYTES = 4 * 1024 * 1024;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

const uploadSchema = z.object({
  title: z.string().max(160).optional(),
  file_name: z.string().max(200).optional(),
  file_type: z.string().max(20).optional(),
  content: z
    .string()
    .max(
      PAID_MAX_UPLOAD_CHARS,
      `Ukuran materi melebihi batas sistem (${PAID_MAX_UPLOAD_CHARS.toLocaleString("id-ID")} karakter).`
    )
    .optional(),
  pages: z
    .array(
      z.object({
        pageNumber: z.number().int().min(1).max(10000),
        content: z.string().max(MAX_RAW_PAGE_CHARS, "Satu halaman terlalu panjang."),
      })
    )
    .max(PAID_MAX_PAGES, `Maksimal ${PAID_MAX_PAGES} halaman per unggahan.`)
    .optional(),
  topic_hint: z.string().max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: subjectId } = await context.params;
  const { user, error } = await getAuthenticatedContext();
  if (!user) {
    return NextResponse.json({ error }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const uploadRate = await incrementRateLimit(`resources:upload:${user.id}`, 60);
  if (uploadRate > 20) {
    return NextResponse.json(
      { error: "Terlalu banyak unggahan materi dalam satu menit. Tunggu sebentar." },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createAdminClient();
  const { data: subject } = await admin
    .from("subjects")
    .select("id")
    .eq("id", subjectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!subject) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const bodyRes = await readJsonWithLimit(request, MAX_UPLOAD_BODY_BYTES, {
    tooLargeMessage: "Ukuran payload unggahan melebihi batas 4 MB.",
  });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const parsed = uploadSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Format materi tidak valid.";
    return NextResponse.json(
      { error: firstIssue },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = parsed.data;
  const rawText = body.content?.trim() || "";
  if (!rawText) {
    return NextResponse.json(
      {
        error:
          "Materi masih kosong atau tidak terbaca. Jika mengunggah PDF, pastikan berisi teks yang bisa disalin (bukan hasil foto/scan).",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const rawPages = body.pages ?? [];
  const rawPagesChars = rawPages.reduce((sum, p) => sum + p.content.length, 0);
  const effectiveChars = Math.max(rawText.length, rawPagesChars);

  const [{ data: profile }, { count: existingResourceCount }] = await Promise.all([
    admin
      .from("profiles")
      .select("plan_tier")
      .eq("id", user.id)
      .maybeSingle(),
    admin
      .from("resources")
      .select("id", { count: "exact", head: true })
      .eq("subject_id", subjectId)
      .eq("user_id", user.id),
  ]);

  const isPaid = profile?.plan_tier === "paid";
  const maxPages = isPaid ? PAID_MAX_PAGES : FREE_MAX_PAGES;
  const maxChars = isPaid ? PAID_MAX_UPLOAD_CHARS : FREE_MAX_UPLOAD_CHARS;
  const maxResources = isPaid
    ? PAID_MAX_RESOURCES_PER_SUBJECT
    : FREE_MAX_RESOURCES_PER_SUBJECT;

  if ((existingResourceCount ?? 0) >= maxResources) {
    return NextResponse.json(
      {
        error: isPaid
          ? `Maksimal ${maxResources} materi per mata kuliah tercapai.`
          : `Paket Free dibatasi maksimal ${maxResources} materi per mata kuliah. Hapus materi lama atau upgrade ke Pass Ujian.`,
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  // Enforce raw character and page counts BEFORE running compressModuleText / chunkTextByTopics.
  if (effectiveChars > maxChars || rawPages.length > maxPages) {
    return NextResponse.json(
      {
        error: isPaid
          ? `Ukuran materi melebihi batas sistem (${PAID_MAX_UPLOAD_CHARS.toLocaleString("id-ID")} karakter / ${PAID_MAX_PAGES} halaman). Pecah menjadi beberapa bagian.`
          : `Paket Free dibatasi maksimal ~15 halaman (${FREE_MAX_UPLOAD_CHARS.toLocaleString("id-ID")} karakter, maks ${FREE_MAX_PAGES} halaman) per unggahan. Pecah file atau upgrade ke Pass Ujian.`,
      },
      { status: isPaid ? 413 : 403, headers: NO_STORE_HEADERS }
    );
  }

  const normalizedPages = rawPages
    .map((p) => ({
      pageNumber: p.pageNumber,
      content: compressModuleText(p.content).slice(0, MAX_PAGE_CHARS),
    }))
    .filter((p) => p.content.length > 0);

  const fileName =
    (body.file_name?.trim() || body.title?.trim() || "Catatan Materi.md").slice(0, 200);
  const fileType =
    (body.file_type?.trim() || fileName.split(".").pop()?.toLowerCase() || "txt").slice(
      0,
      20
    );
  const fallbackTopic = (
    body.topic_hint?.trim() || fileName.replace(/\.[^/.]+$/, "")
  ).slice(0, 120);

  const chunks = chunkTextByTopics(rawText, fallbackTopic).slice(0, maxPages);
  if (chunks.length === 0) {
    return NextResponse.json(
      { error: "Tidak ada teks valid yang bisa diproses dari materi ini." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data: resource, error: resError } = await admin
    .from("resources")
    .insert({
      subject_id: subjectId,
      user_id: user.id,
      file_name: fileName,
      file_type: fileType,
      storage_path: null,
      status: "ready",
      chunk_count: chunks.length,
    })
    .select()
    .single();

  if (resError || !resource) {
    if (resError?.message?.includes("RESOURCE_LIMIT_REACHED")) {
      return NextResponse.json(
        {
          error: isPaid
            ? `Maksimal ${maxResources} materi per mata kuliah tercapai.`
            : `Paket Free dibatasi maksimal ${maxResources} materi per mata kuliah. Hapus materi lama atau upgrade ke Pass Ujian.`,
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: "Materi belum berhasil disimpan. Silakan coba unggah ulang." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const chunkRows = chunks.map((chunk) => ({
    resource_id: resource.id,
    subject_id: subjectId,
    user_id: user.id,
    topic_label: chunk.topicLabel.slice(0, 120),
    chunk_index: chunk.chunkIndex,
    content: chunk.content.slice(0, MAX_PAGE_CHARS),
  }));

  const { error: chunkError } = await admin
    .from("resource_chunks")
    .insert(chunkRows);

  if (chunkError) {
    await admin
      .from("resources")
      .delete()
      .eq("id", resource.id)
      .eq("user_id", user.id);
    return NextResponse.json(
      { error: "Materi belum berhasil disimpan. Silakan coba unggah ulang." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const pageRows =
    normalizedPages.length > 0
      ? normalizedPages.slice(0, maxPages).map((p) => ({
          resource_id: resource.id,
          subject_id: subjectId,
          user_id: user.id,
          page_number: p.pageNumber,
          topic_label: fallbackTopic,
          content: p.content,
        }))
      : chunks.slice(0, maxPages).map((chunk, idx) => ({
          resource_id: resource.id,
          subject_id: subjectId,
          user_id: user.id,
          page_number: idx + 1,
          topic_label: chunk.topicLabel.slice(0, 120),
          content: chunk.content.slice(0, MAX_PAGE_CHARS),
        }));

  if (pageRows.length > 0) {
    const { error: pageError } = await admin.from("module_pages").insert(pageRows);
    if (pageError) {
      console.error("[subjects/resources] module_pages insert error:", pageError);
      await admin
        .from("resources")
        .delete()
        .eq("id", resource.id)
        .eq("user_id", user.id);
      return NextResponse.json(
        { error: "Indeks halaman materi gagal disimpan. Silakan unggah ulang." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
  }

  return NextResponse.json(
    { resource, chunk_count: chunks.length, page_count: pageRows.length },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
