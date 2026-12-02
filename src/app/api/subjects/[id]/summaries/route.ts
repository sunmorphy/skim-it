import { NextResponse } from "next/server";
import {
  getAuthenticatedContext,
  readJsonWithLimit,
  refundPlatformCredit,
  resolveUserAiConfig,
} from "@/lib/api-helpers";
import { incrementRateLimit } from "@/lib/redis";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateTopicSummary, runWithFallback } from "@/lib/ai";
import { hashSummaryContent } from "@/lib/crypto";

const MAX_TOPICS_PER_REQUEST = 5;
const MAX_CACHE_SCAN_TOPICS = 25;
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

  const routeRate = await incrementRateLimit(`summaries:user:${user.id}`, 60);
  if (routeRate > 20) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan ringkasan dalam satu menit. Coba lagi sebentar." },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  const bodyRes = await readJsonWithLimit<{
    topic_label?: string;
    force?: boolean;
  }>(request, 4 * 1024, { allowEmpty: true });
  if (!bodyRes.ok) {
    return NextResponse.json(
      { error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE_HEADERS }
    );
  }
  const body = bodyRes.data;
  const forceRefresh = Boolean(body.force);

  const admin = createAdminClient();
  const { data: subject } = await admin
    .from("subjects")
    .select("id, name")
    .eq("id", subjectId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!subject) {
    return NextResponse.json(
      { error: "Mata kuliah tidak ditemukan." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data: chunks } = await admin
    .from("resource_chunks")
    .select("topic_label, content, chunk_index")
    .eq("subject_id", subjectId)
    .eq("user_id", user.id)
    .order("chunk_index", { ascending: true })
    .limit(500);

  if (!chunks || chunks.length === 0) {
    return NextResponse.json(
      { error: "Belum ada materi yang diunggah untuk mata kuliah ini." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const grouped = new Map<string, string[]>();
  for (const chunk of chunks) {
    const list = grouped.get(chunk.topic_label) ?? [];
    list.push(chunk.content);
    grouped.set(chunk.topic_label, list);
  }

  const targetTopics =
    typeof body.topic_label === "string" && body.topic_label.trim()
      ? [body.topic_label.trim()].filter((t) => grouped.has(t))
      : Array.from(grouped.keys());

  if (targetTopics.length === 0) {
    return NextResponse.json(
      { error: "Topik tidak ditemukan dalam materi." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data: existing } = await admin
    .from("topic_summaries")
    .select("topic_label")
    .eq("subject_id", subjectId)
    .eq("user_id", user.id)
    .limit(300);

  const existingSet = new Set((existing ?? []).map((e) => e.topic_label));
  const pendingTopics = targetTopics.filter(
    (topic) => forceRefresh || !existingSet.has(topic)
  );

  if (pendingTopics.length === 0) {
    return NextResponse.json({ generated: [] }, { headers: NO_STORE_HEADERS });
  }

  const candidateTopics = pendingTopics.slice(0, MAX_CACHE_SCAN_TOPICS).map((topic) => {
    const text = (grouped.get(topic) ?? []).join("\n\n");
    return { topic, text, contentHash: hashSummaryContent(text) };
  });

  const cacheMap = new Map<string, { summary_md: string; key_terms: string[] | null }>();
  if (!forceRefresh) {
    const hashes = Array.from(
      new Set(
        candidateTopics
          .map((item) => item.contentHash)
          .filter((h): h is string => Boolean(h))
      )
    );
    if (hashes.length > 0) {
      const { data: globalCachedRows } = await admin
        .from("global_summary_cache")
        .select("content_hash, summary_md, key_terms")
        .in("content_hash", hashes);

      for (const row of globalCachedRows ?? []) {
        cacheMap.set(row.content_hash, {
          summary_md: row.summary_md,
          key_terms: row.key_terms,
        });
      }
    }
  }

  const results = [];
  const topicsNeedingAi: { topic: string; text: string; contentHash: string | null }[] =
    [];

  for (const item of candidateTopics) {
    const globalCached =
      !forceRefresh && item.contentHash ? cacheMap.get(item.contentHash) : undefined;

    if (globalCached) {
      const { data: saved, error: saveError } = await admin
        .from("topic_summaries")
        .upsert(
          {
            subject_id: subjectId,
            user_id: user.id,
            topic_label: item.topic,
            summary_md: globalCached.summary_md,
            key_terms: globalCached.key_terms || [],
            source: "ai",
          },
          { onConflict: "subject_id,user_id,topic_label" }
        )
        .select()
        .single();

      if (saveError?.message?.includes("TOPIC_SUMMARY_LIMIT_REACHED")) {
        return NextResponse.json(
          { error: "Batas maksimal ringkasan untuk mata kuliah ini sudah tercapai." },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (!saveError && saved) {
        results.push(saved);
      }
      continue;
    }

    if (topicsNeedingAi.length < MAX_TOPICS_PER_REQUEST) {
      topicsNeedingAi.push(item);
    } else {
      break;
    }
  }

  if (topicsNeedingAi.length === 0) {
    return NextResponse.json(
      {
        generated: results,
        remaining_topics: Math.max(0, pendingTopics.length - results.length),
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const creditCost = topicsNeedingAi.length;
  const aiResolution = await resolveUserAiConfig(supabase, user.id, creditCost);
  if (aiResolution.configs.length === 0) {
    return NextResponse.json(
      { error: aiResolution.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let llmCallsStarted = 0;

  try {
    for (const item of topicsNeedingAi) {
      const canWriteSharedCache =
        !forceRefresh &&
        aiResolution.aiMode === "platform" &&
        item.contentHash !== null;

      llmCallsStarted += 1;
      const generated = await runWithFallback(aiResolution.configs, (cfg) =>
        generateTopicSummary(cfg, subject.name, item.topic, item.text, {
          omitUserMetadata: canWriteSharedCache,
        })
      );

      const { data: saved, error: saveError } = await admin
        .from("topic_summaries")
        .upsert(
          {
            subject_id: subjectId,
            user_id: user.id,
            topic_label: item.topic,
            summary_md: generated.summary_md,
            key_terms: generated.key_terms,
            source: "ai",
          },
          { onConflict: "subject_id,user_id,topic_label" }
        )
        .select()
        .single();

      if (saveError?.message?.includes("TOPIC_SUMMARY_LIMIT_REACHED")) {
        const unusedCredits = Math.max(0, aiResolution.creditsCharged - llmCallsStarted);
        if (unusedCredits > 0) {
          await refundPlatformCredit(user.id, unusedCredits);
        }
        return NextResponse.json(
          { error: "Batas maksimal ringkasan untuk mata kuliah ini sudah tercapai." },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      if (!saveError && saved) {
        results.push(saved);
        // Only populate shared cache after user save succeeds, never on force refresh, never overwrite.
        if (canWriteSharedCache && item.contentHash) {
          await admin.from("global_summary_cache").upsert(
            {
              content_hash: item.contentHash,
              summary_md: generated.summary_md,
              key_terms: generated.key_terms,
            },
            { onConflict: "content_hash", ignoreDuplicates: true }
          );
        }
      }
    }

    const unusedCredits = Math.max(0, aiResolution.creditsCharged - llmCallsStarted);
    if (unusedCredits > 0) {
      await refundPlatformCredit(user.id, unusedCredits);
    }

    return NextResponse.json(
      {
        generated: results,
        remaining_topics: Math.max(0, pendingTopics.length - results.length),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[subjects/summaries] Summary generation error:", err);
    const unusedCredits = Math.max(0, aiResolution.creditsCharged - llmCallsStarted);
    if (unusedCredits > 0) {
      await refundPlatformCredit(user.id, unusedCredits);
    }
    return NextResponse.json(
      { error: "Gagal membuat ringkasan topik. Silakan coba lagi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
