function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function parseTlv(payload: string): { tag: string; value: string }[] {
  const items: { tag: string; value: string }[] = [];
  let idx = 0;

  while (idx + 4 <= payload.length) {
    const tag = payload.slice(idx, idx + 2);
    const len = parseInt(payload.slice(idx + 2, idx + 4), 10);
    if (Number.isNaN(len) || idx + 4 + len > payload.length) {
      throw new Error("Format string QRIS statis tidak valid.");
    }
    const value = payload.slice(idx + 4, idx + 4 + len);
    items.push({ tag, value });
    idx += 4 + len;
  }

  return items;
}

function formatTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${tag}${len}${value}`;
}

export function generateDynamicQris(
  staticQris: string,
  amountIdr: number
): string {
  const trimmed = staticQris.trim();
  const bodyWithoutCrc = trimmed.replace(/6304[0-9A-Fa-f]{4}$/, "");
  const tlv = parseTlv(bodyWithoutCrc);

  const amountStr = String(Math.round(amountIdr));
  const filtered = tlv.filter((item) => item.tag !== "54" && item.tag !== "63");

  const rebuilt: string[] = [];
  let amountInserted = false;

  for (const item of filtered) {
    if (item.tag === "01") {
      rebuilt.push(formatTlv("01", "12"));
      continue;
    }

    if (item.tag === "58" && !amountInserted) {
      rebuilt.push(formatTlv("54", amountStr));
      amountInserted = true;
    }

    rebuilt.push(formatTlv(item.tag, item.value));
  }

  if (!amountInserted) {
    rebuilt.push(formatTlv("54", amountStr));
  }

  const withoutChecksum = `${rebuilt.join("")}6304`;
  const crc = crc16Ccitt(withoutChecksum);
  return `${withoutChecksum}${crc}`;
}
