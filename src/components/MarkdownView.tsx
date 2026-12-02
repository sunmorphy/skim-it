import type { ReactNode } from "react";

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#082a1c]">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      return (
        <em key={idx} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#f4f7f9] px-1.5 py-0.5 font-mono text-xs text-[#082a1c]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return token;
  });
}

export function MarkdownView({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let listType: "ul" | "ol" | null = null;

  function flushList(keyPrefix: number) {
    if (!listType || listItems.length === 0) return;
    if (listType === "ul") {
      blocks.push(
        <ul
          key={`list-${keyPrefix}`}
          className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#082a1c]"
        >
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ul>
      );
    } else {
      blocks.push(
        <ol
          key={`list-${keyPrefix}`}
          className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[#082a1c]"
        >
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ol>
      );
    }
    listItems = [];
    listType = null;
  }

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();

    if (!line) {
      flushList(idx);
      return;
    }

    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      flushList(idx);
      blocks.push(
        <h3
          key={`h1-${idx}`}
          className="text-base font-semibold tracking-[-0.02em] text-[#082a1c]"
        >
          {renderInline(h1[1])}
        </h3>
      );
      return;
    }

    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      flushList(idx);
      blocks.push(
        <h4
          key={`h2-${idx}`}
          className="pt-2 text-sm font-semibold text-[#082a1c]"
        >
          {renderInline(h2[1])}
        </h4>
      );
      return;
    }

    const h3 = line.match(/^#{3,4}\s+(.+)$/);
    if (h3) {
      flushList(idx);
      blocks.push(
        <h5
          key={`h3-${idx}`}
          className="pt-2 text-sm font-semibold text-[#082a1c]"
        >
          {renderInline(h3[1])}
        </h5>
      );
      return;
    }

    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType === "ol") flushList(idx);
      listType = "ul";
      listItems.push(ulMatch[1]);
      return;
    }

    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType === "ul") flushList(idx);
      listType = "ol";
      listItems.push(olMatch[1]);
      return;
    }

    flushList(idx);
    blocks.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-[#082a1c]">
        {renderInline(line)}
      </p>
    );
  });

  flushList(lines.length);

  return <div className="space-y-2.5">{blocks}</div>;
}
