export interface ParsedChunk {
  topicLabel: string;
  chunkIndex: number;
  content: string;
}

const MAX_CHUNK_CHARS = 2800;
const MIN_CHUNK_CHARS = 250;

function detectTopicHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return null;

  const utModuleMatch = trimmed.match(
    /^(modul\s+\d+(?:\s*[:\-–]\s*.+)?|bab\s+(?:[ivxlcdm]+|\d+)(?:\s*[:\-–]\s*.+)?|kegiatan\s+belajar\s+\d+(?:\s*[:\-–]\s*.+)?|pertemuan\s+\d+(?:\s*[:\-–]\s*.+)?|topik\s+\d+(?:\s*[:\-–]\s*.+)?)$/i
  );
  if (utModuleMatch) {
    return trimmed.replace(/\s+/g, " ");
  }

  const mdHeading = trimmed.match(/^#{1,2}\s+(.+)$/);
  if (mdHeading) {
    return mdHeading[1].trim();
  }

  return null;
}

export function compressModuleText(rawText: string): string {
  const normalized = rawText.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const lineFreq = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 4 && trimmed.length < 90) {
      lineFreq.set(trimmed, (lineFreq.get(trimmed) || 0) + 1);
    }
  }

  const cleanedLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    // Hentikan pemrosesan saat masuk Daftar Pustaka / Referensi di akhir modul
    if (/^(daftar\s+pustaka|referensi|bibliography)\s*$/i.test(trimmed)) {
      break;
    }
    // Buang nomor halaman berdiri sendiri
    if (
      /^(?:hal(?:aman)?\.?\s*\d+|\d+\s*\/\s*\d+|-\s*\d+\s*-|\d{1,4})$/i.test(
        trimmed
      )
    ) {
      continue;
    }
    // Buang header/footer yang berulang terlalu sering (>= 5 kali)
    if ((lineFreq.get(trimmed) ?? 0) >= 5) {
      continue;
    }
    cleanedLines.push(trimmed === "" ? "" : line);
  }

  return cleanedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function chunkTextByTopics(
  rawText: string,
  fallbackTopic = "Materi Umum"
): ParsedChunk[] {
  const normalized = compressModuleText(rawText);
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const sections: { topic: string; body: string }[] = [];
  let currentTopic = fallbackTopic;
  let currentLines: string[] = [];

  for (const line of lines) {
    const heading = detectTopicHeading(line);
    if (heading) {
      const body = currentLines.join("\n").trim();
      if (body.length >= MIN_CHUNK_CHARS) {
        sections.push({ topic: currentTopic, body });
      }
      currentTopic = heading.slice(0, 80);
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  const lastBody = currentLines.join("\n").trim();
  if (lastBody.length > 0) {
    sections.push({ topic: currentTopic, body: lastBody });
  }

  const chunks: ParsedChunk[] = [];
  let globalIndex = 0;

  for (const section of sections) {
    const text = section.body.replace(/\n{3,}/g, "\n\n").trim();
    if (!text) continue;

    if (text.length <= MAX_CHUNK_CHARS) {
      chunks.push({
        topicLabel: section.topic,
        chunkIndex: globalIndex++,
        content: text,
      });
      continue;
    }

    const paragraphs = text.split(/\n\n+/);
    let buffer = "";

    for (const rawPara of paragraphs) {
      const para = rawPara.trim();
      if (!para) continue;

      if (buffer.length > 0 && buffer.length + 2 + para.length > MAX_CHUNK_CHARS) {
        chunks.push({
          topicLabel: section.topic,
          chunkIndex: globalIndex++,
          content: buffer,
        });
        buffer = para;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }
    }

    if (buffer.length > 0) {
      chunks.push({
        topicLabel: section.topic,
        chunkIndex: globalIndex++,
        content: buffer,
      });
    }
  }

  return chunks;
}
