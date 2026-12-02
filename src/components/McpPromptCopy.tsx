"use client";

import { useState } from "react";
import { Bot, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";

export interface McpPromptItem {
  label: string;
  toolName: string;
  prompt: string;
}

export function McpPromptCopy({
  heading = "Prompt Siap Pakai untuk AI Agent (MCP)",
  items,
}: {
  heading?: string;
  items: McpPromptItem[];
}) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  async function handleCopy(idx: number, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  }

  return (
    <section
      aria-label={heading}
      className="rounded-2xl border border-[#dde3e7] bg-[#f4f7f9] p-5"
    >
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-[#082a1c]" aria-hidden="true" />
        <h3 className="text-sm font-semibold tracking-[-0.02em] text-[#082a1c]">
          {heading}
        </h3>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {items.map((item, idx) => (
          <div
            key={item.toolName + idx}
            className="flex flex-col justify-between gap-3 rounded-xl border border-[#dde3e7] bg-white p-3.5"
          >
            <div>
              <p className="text-xs font-semibold text-[#082a1c]">
                {item.label}{" "}
                <code className="ml-1 rounded bg-[#f4f7f9] px-1.5 py-0.5 font-mono text-[11px] text-[#525e67]">
                  {item.toolName}
                </code>
              </p>
              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#525e67]">
                {item.prompt}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleCopy(idx, item.prompt)}
              className="w-full"
            >
              {copiedIdx === idx ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Prompt Tersalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Salin Prompt
                </>
              )}
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}
