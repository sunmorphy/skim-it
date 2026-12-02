import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hashQuestion } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";

const FREE_MAX_SUMMARIES_PER_SUBJECT = 30;
const PAID_MAX_SUMMARIES_PER_SUBJECT = 200;
const FREE_MAX_EXAMS_PER_SUBJECT = 20;
const PAID_MAX_EXAMS_PER_SUBJECT = 200;

export function createUserMcpServer(userId: string): McpServer {
  const server = new McpServer({
    name: "skim-it-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "list_modules",
    {
      description:
        "Daftar mata kuliah dan modul milik mahasiswa beserta jumlah halaman yang tersedia.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().default(20),
        offset: z.number().int().min(0).max(10000).optional().default(0),
        course_tag: z.string().max(50).optional(),
      },
    },
    async ({ limit, offset, course_tag }) => {
      const supabase = createAdminClient();
      let query = supabase
        .from("subjects")
        .select("id, name, course_code, exam_type, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (course_tag?.trim()) {
        query = query.ilike("course_code", `%${course_tag.trim()}%`);
      }

      const { data: subjects, error } = await query;
      if (error) {
        console.error("[mcp:list_modules] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal memuat daftar modul." }],
        };
      }

      const subjectList = subjects ?? [];
      const pageCountBySubject = new Map<string, number>();

      if (subjectList.length > 0) {
        const subjectIds = subjectList.map((s) => s.id);
        const { data: pageRows } = await supabase
          .from("module_pages")
          .select("subject_id")
          .eq("user_id", userId)
          .in("subject_id", subjectIds)
          .limit(5000);

        for (const row of pageRows ?? []) {
          pageCountBySubject.set(
            row.subject_id,
            (pageCountBySubject.get(row.subject_id) || 0) + 1
          );
        }
      }

      const modules = subjectList.map((sub) => ({
        module_id: sub.id,
        title: sub.name,
        course_code: sub.course_code,
        exam_type: sub.exam_type,
        total_pages: pageCountBySubject.get(sub.id) ?? 0,
      }));

      return {
        content: [{ type: "text", text: JSON.stringify(modules, null, 2) }],
      };
    }
  );

  server.registerTool(
    "get_module_toc",
    {
      description:
        "Mengembalikan struktur topik/bab dan rentang halaman dari sebuah modul.",
      inputSchema: {
        module_id: z.string().uuid(),
      },
    },
    async ({ module_id }) => {
      const supabase = createAdminClient();
      const { data: pages, error } = await supabase
        .from("module_pages")
        .select("page_number, topic_label")
        .eq("subject_id", module_id)
        .eq("user_id", userId)
        .order("page_number", { ascending: true })
        .limit(500);

      if (error) {
        console.error("[mcp:get_module_toc] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal membaca daftar isi modul." }],
        };
      }

      if (!pages || pages.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Modul tidak ditemukan atau belum memiliki halaman teks (jika PDF hasil scan, perlu OCR terlebih dahulu).",
            },
          ],
        };
      }

      const tocMap = new Map<
        string,
        { topic_label: string; start_page: number; end_page: number; page_count: number }
      >();

      for (const p of pages) {
        const existing = tocMap.get(p.topic_label);
        if (!existing) {
          tocMap.set(p.topic_label, {
            topic_label: p.topic_label,
            start_page: p.page_number,
            end_page: p.page_number,
            page_count: 1,
          });
        } else {
          existing.start_page = Math.min(existing.start_page, p.page_number);
          existing.end_page = Math.max(existing.end_page, p.page_number);
          existing.page_count += 1;
        }
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(Array.from(tocMap.values()), null, 2),
          },
        ],
      };
    }
  );

  server.registerTool(
    "get_module_pages",
    {
      description:
        "Mengambil teks modul pada rentang halaman tertentu (maksimal 10 halaman per panggilan).",
      inputSchema: {
        module_id: z.string().uuid(),
        start_page: z.number().int().min(1).max(10000),
        end_page: z.number().int().min(1).max(10000),
      },
    },
    async ({ module_id, start_page, end_page }) => {
      if (end_page < start_page) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "end_page harus lebih besar atau sama dengan start_page.",
            },
          ],
        };
      }
      if (end_page - start_page + 1 > 10) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Maksimal 10 halaman per panggilan untuk menjaga efisiensi context window.",
            },
          ],
        };
      }

      const supabase = createAdminClient();
      const { data: pages, error } = await supabase
        .from("module_pages")
        .select("page_number, topic_label, content")
        .eq("subject_id", module_id)
        .eq("user_id", userId)
        .gte("page_number", start_page)
        .lte("page_number", end_page)
        .order("page_number", { ascending: true })
        .limit(10);

      if (error) {
        console.error("[mcp:get_module_pages] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal mengambil halaman modul." }],
        };
      }

      return {
        content: [{ type: "text", text: JSON.stringify(pages ?? [], null, 2) }],
      };
    }
  );

  server.registerTool(
    "search_module",
    {
      description:
        "Mencari paragraf relevan di dalam modul menggunakan PostgreSQL Full-Text Search.",
      inputSchema: {
        module_id: z.string().uuid(),
        query: z.string().trim().min(2).max(200),
      },
    },
    async ({ module_id, query }) => {
      const supabase = createAdminClient();
      const { data: pages, error } = await supabase
        .from("module_pages")
        .select("page_number, topic_label, content")
        .eq("subject_id", module_id)
        .eq("user_id", userId)
        .textSearch("search_vector", query, { type: "websearch" })
        .limit(8);

      if (error) {
        console.error("[mcp:search_module] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal mencari di dalam modul." }],
        };
      }

      return {
        content: [{ type: "text", text: JSON.stringify(pages ?? [], null, 2) }],
      };
    }
  );

  server.registerTool(
    "save_summary",
    {
      description:
        "Menyimpan rangkuman Markdown hasil agent ke workspace pribadi pengguna (terisolasi dari cache publik).",
      inputSchema: {
        module_id: z.string().uuid(),
        title: z.string().trim().min(2).max(120),
        markdown_content: z.string().trim().min(20).max(100000),
        style_tag: z.string().trim().max(40).optional(),
        key_terms: z.array(z.string().trim().min(1).max(80)).max(15).optional(),
      },
    },
    async ({ module_id, title, markdown_content, style_tag, key_terms }) => {
      const supabase = createAdminClient();
      const { data: subject } = await supabase
        .from("subjects")
        .select("id")
        .eq("id", module_id)
        .eq("user_id", userId)
        .maybeSingle();

      if (!subject) {
        return {
          isError: true,
          content: [{ type: "text", text: "module_id tidak ditemukan di akun Anda." }],
        };
      }

      const [{ data: existingTopic }, { data: profile }, { count: summaryCount }] =
        await Promise.all([
          supabase
            .from("topic_summaries")
            .select("id")
            .eq("subject_id", module_id)
            .eq("user_id", userId)
            .eq("topic_label", title)
            .maybeSingle(),
          supabase
            .from("profiles")
            .select("plan_tier")
            .eq("id", userId)
            .maybeSingle(),
          supabase
            .from("topic_summaries")
            .select("id", { count: "exact", head: true })
            .eq("subject_id", module_id)
            .eq("user_id", userId),
        ]);

      const maxSummaries =
        profile?.plan_tier === "paid"
          ? PAID_MAX_SUMMARIES_PER_SUBJECT
          : FREE_MAX_SUMMARIES_PER_SUBJECT;

      if (!existingTopic && (summaryCount ?? 0) >= maxSummaries) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Batas maksimal ${maxSummaries} ringkasan per mata kuliah telah tercapai.`,
            },
          ],
        };
      }

      const { data: saved, error } = await supabase
        .from("topic_summaries")
        .upsert(
          {
            subject_id: module_id,
            user_id: userId,
            topic_label: title,
            summary_md: markdown_content,
            key_terms: key_terms ?? [],
            style_tag: style_tag || null,
            source: "mcp",
          },
          { onConflict: "subject_id,user_id,topic_label" }
        )
        .select("id, topic_label")
        .single();

      if (error || !saved) {
        if (error?.message?.includes("TOPIC_SUMMARY_LIMIT_REACHED")) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Batas maksimal ${maxSummaries} ringkasan per mata kuliah telah tercapai.`,
              },
            ],
          };
        }
        console.error("[mcp:save_summary] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal menyimpan ringkasan." }],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Ringkasan "${saved.topic_label}" berhasil disimpan ke workspace pribadi Anda.`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "save_quiz",
    {
      description:
        "Menyimpan paket soal pilihan ganda (maks 50 soal, 4 opsi A-D) atau esai (maks 5 soal dengan model_answer) ke ruang latihan interaktif mahasiswa.",
      inputSchema: {
        module_id: z.string().uuid(),
        title: z.string().trim().min(2).max(120).optional(),
        quiz_type: z.enum(["mcq", "essay"]).optional().default("mcq"),
        duration_minutes: z.number().int().min(5).max(180).optional(),
        questions: z
          .array(
            z.object({
              topic_label: z.string().trim().min(1).max(120).optional(),
              question_text: z.string().trim().min(10).max(2000),
              options: z.array(z.string().trim().min(1).max(600)).length(4).optional(),
              correct_answer: z.enum(["A", "B", "C", "D"]).optional(),
              model_answer: z.string().trim().min(10).max(4000).optional(),
              explanation: z.string().trim().min(5).max(2000),
            })
          )
          .min(1)
          .max(50),
      },
    },
    async ({ module_id, quiz_type, duration_minutes, questions }) => {
      if (quiz_type === "essay" && questions.length > 5) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Kuis esai dibatasi maksimal 5 soal per sesi latihan.",
            },
          ],
        };
      }

      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        if (quiz_type === "mcq") {
          if (!q.options || q.options.length !== 4 || !q.correct_answer) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `Soal #${i + 1} (mcq) wajib memiliki 4 options dan correct_answer ("A" | "B" | "C" | "D").`,
                },
              ],
            };
          }
        } else if (!q.model_answer) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Soal #${i + 1} (essay) wajib memiliki model_answer (contoh jawaban ideal minimal 10 karakter).`,
              },
            ],
          };
        }
      }

      const supabase = createAdminClient();
      const { data: subject } = await supabase
        .from("subjects")
        .select("id")
        .eq("id", module_id)
        .eq("user_id", userId)
        .maybeSingle();

      if (!subject) {
        return {
          isError: true,
          content: [{ type: "text", text: "module_id tidak ditemukan di akun Anda." }],
        };
      }

      const [{ data: profile }, { count: attemptCount }] = await Promise.all([
        supabase
          .from("profiles")
          .select("plan_tier")
          .eq("id", userId)
          .maybeSingle(),
        supabase
          .from("exam_attempts")
          .select("id", { count: "exact", head: true })
          .eq("subject_id", module_id)
          .eq("user_id", userId),
      ]);

      const maxExams =
        profile?.plan_tier === "paid"
          ? PAID_MAX_EXAMS_PER_SUBJECT
          : FREE_MAX_EXAMS_PER_SUBJECT;

      if ((attemptCount ?? 0) >= maxExams) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Batas maksimal ${maxExams} sesi latihan per mata kuliah telah tercapai.`,
            },
          ],
        };
      }

      const { data: attempt, error: attemptError } = await supabase
        .from("exam_attempts")
        .insert({
          subject_id: module_id,
          user_id: userId,
          exam_type: quiz_type === "essay" ? "essay_5" : "mcq_50",
          duration_minutes: duration_minutes ?? null,
          max_score: 100,
          source: "mcp",
          billing_mode: "mcp",
          status: "in_progress",
        })
        .select("id")
        .single();

      if (attemptError || !attempt) {
        if (attemptError?.message?.includes("EXAM_ATTEMPT_LIMIT_REACHED")) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Batas maksimal ${maxExams} sesi latihan per mata kuliah telah tercapai.`,
              },
            ],
          };
        }
        console.error("[mcp:save_quiz] Attempt insert error:", attemptError);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal membuat sesi kuis." }],
        };
      }

      const rows = questions.map((q, idx) => ({
        attempt_id: attempt.id,
        subject_id: module_id,
        user_id: userId,
        question_index: idx,
        topic_label: q.topic_label || "Materi Umum",
        question_text: q.question_text,
        question_hash: hashQuestion(q.question_text),
        options_json: quiz_type === "essay" ? null : (q.options ?? null),
        correct_answer:
          quiz_type === "essay" ? q.model_answer! : q.correct_answer!,
        explanation: q.explanation,
      }));

      const { error: qError } = await supabase.from("exam_questions").insert(rows);
      if (qError) {
        console.error("[mcp:save_quiz] Questions insert error:", qError);
        await supabase
          .from("exam_attempts")
          .delete()
          .eq("id", attempt.id)
          .eq("user_id", userId);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal menyimpan soal kuis." }],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Berhasil menyimpan ${rows.length} soal ${quiz_type === "essay" ? "esai" : "pilihan ganda"} ke latihan ujian. Mahasiswa dapat langsung mengerjakannya di /exams/${attempt.id}`,
          },
        ],
      };
    }
  );

  server.registerTool(
    "get_weak_topics",
    {
      description:
        "Mengambil daftar topik dari soal yang sering dijawab salah oleh mahasiswa untuk membuat soal remedial.",
      inputSchema: {
        module_id: z.string().uuid(),
      },
    },
    async ({ module_id }) => {
      const supabase = createAdminClient();
      const { data: wrongQuestions, error } = await supabase
        .from("exam_questions")
        .select("topic_label, question_text, exam_attempts!inner(status)")
        .eq("subject_id", module_id)
        .eq("user_id", userId)
        .eq("is_correct", false)
        .eq("exam_attempts.status", "submitted")
        .limit(50);

      if (error) {
        console.error("[mcp:get_weak_topics] Supabase error:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Gagal memuat daftar topik lemah." }],
        };
      }

      const counts = new Map<string, number>();
      for (const q of wrongQuestions ?? []) {
        const label = q.topic_label || "Materi Umum";
        counts.set(label, (counts.get(label) || 0) + 1);
      }

      const summary = Array.from(counts.entries())
        .map(([topic_label, wrong_count]) => ({ topic_label, wrong_count }))
        .sort((a, b) => b.wrong_count - a.wrong_count);

      const sampleMissedQuestions = (wrongQuestions ?? []).slice(0, 8).map((q) => ({
        topic_label: q.topic_label,
        question_text: q.question_text,
      }));

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                weak_topics: summary,
                sample_missed_questions: sampleMissedQuestions,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.registerPrompt(
    "generate_study_pack",
    {
      description:
        "Panduan untuk membaca modul per bagian, membuat rangkuman terstruktur, dan menyimpan paket latihan soal.",
      argsSchema: {
        module_id: z.string().uuid(),
        style: z.string().max(100).optional(),
      },
    },
    ({ module_id, style }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Baca modul dengan module_id "${module_id}" menggunakan get_module_toc dan get_module_pages (maksimal 10 halaman per panggilan).
1. Buat rangkuman terstruktur dalam Bahasa Indonesia${style ? ` dengan gaya ${style}` : ""} lalu simpan via save_summary.
2. Buat minimal 10 soal pilihan ganda (4 opsi A-D) beserta kunci jawaban dan pembahasan, lalu simpan via save_quiz.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "remedial_drill",
    {
      description:
        "Panduan untuk mengecek topik yang masih lemah dan membuat 10 soal latihan remedial.",
      argsSchema: {
        module_id: z.string().uuid(),
      },
    },
    ({ module_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Panggil get_weak_topics untuk module_id "${module_id}".
Gunakan search_module untuk membaca ulang materi terkait topik yang sering salah, jelaskan konsep intinya secara singkat, lalu simpan 10 soal latihan remedial baru menggunakan save_quiz.`,
          },
        },
      ],
    })
  );

  return server;
}
