import JSZip from "jszip";
import mammoth from "mammoth";

export interface ExtractedPage {
  pageNumber: number;
  content: string;
}

const LOGICAL_PAGE_CHARS = 2500;

function splitTextIntoLogicalPages(text: string): ExtractedPage[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n\n+/);
  const pages: ExtractedPage[] = [];
  let buffer = "";
  let pageNum = 1;

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;

    if (buffer.length > 0 && buffer.length + 2 + para.length > LOGICAL_PAGE_CHARS) {
      pages.push({ pageNumber: pageNum++, content: buffer });
      buffer = para;
    } else {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
  }

  if (buffer.length > 0) {
    pages.push({ pageNumber: pageNum, content: buffer });
  }

  return pages;
}

export async function extractPagesInBrowser(file: File): Promise<ExtractedPage[]> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";

  if (ext === "txt" || ext === "md" || ext === "markdown" || ext === "csv") {
    const text = await file.text();
    return splitTextIntoLogicalPages(text);
  }

  if (ext === "docx") {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    return splitTextIntoLogicalPages(result.value || "");
  }

  if (ext === "pptx") {
    const arrayBuffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const slidePaths = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
        const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
        return numA - numB;
      });

    const pages: ExtractedPage[] = [];
    for (let i = 0; i < slidePaths.length; i++) {
      const xml = await zip.files[slidePaths[i]].async("string");
      const matches = xml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) ?? [];
      const text = matches
        .map((tag) =>
          tag
            .replace(/<[^>]+>/g, "")
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"')
            .trim()
        )
        .filter(Boolean)
        .join(" ");

      if (text) {
        pages.push({ pageNumber: i + 1, content: text });
      }
    }
    return pages;
  }

  if (ext === "pdf") {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

    const arrayBuffer = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: arrayBuffer }).promise;
    const pages: ExtractedPage[] = [];

    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .trim();
      if (pageText) {
        pages.push({ pageNumber: i, content: pageText });
      }
    }

    return pages;
  }

  throw new Error(
    `Format file .${ext} belum didukung. Gunakan PDF, DOCX, PPTX, MD, atau TXT.`
  );
}

export async function extractTextInBrowser(file: File): Promise<string> {
  const pages = await extractPagesInBrowser(file);
  return pages.map((p) => p.content).join("\n\n");
}
