import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_HEX_PATTERN = /^[0-9a-fA-F]{24}$/;
const TAG_HEX_PATTERN = /^[0-9a-fA-F]{32}$/;
const CIPHER_HEX_PATTERN = /^[0-9a-fA-F]{2,2048}$/;
const EXAMPLE_PLACEHOLDER_SECRET =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function getSecretKey(): Buffer {
  const raw = process.env.API_KEY_ENCRYPTION_SECRET?.trim();
  if (!raw || !/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      "API_KEY_ENCRYPTION_SECRET wajib diatur sebagai 64 karakter hex yang valid."
    );
  }
  if (
    raw.toLowerCase() === EXAMPLE_PLACEHOLDER_SECRET ||
    /^(.)\1{63}$/.test(raw)
  ) {
    throw new Error(
      "API_KEY_ENCRYPTION_SECRET tidak boleh menggunakan nilai placeholder atau pola berulang."
    );
  }
  return Buffer.from(raw, "hex");
}

function buildAad(userId: string): Buffer {
  return Buffer.from(`v2:${userId}`, "utf8");
}

export function encryptApiKey(plainText: string, userId: string): string {
  const key = getSecretKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: 16 });
  cipher.setAAD(buildAad(userId));
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v2:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptApiKey(payload: string, userId: string): string {
  const parts = payload.split(":");
  const isV2 = parts.length === 4 && parts[0] === "v2";
  const isLegacy = parts.length === 3;

  if (!isV2 && !isLegacy) {
    throw new Error("Format kunci API terenkripsi tidak valid.");
  }

  const [ivHex, tagHex, dataHex] = isV2 ? parts.slice(1) : parts;
  if (
    !IV_HEX_PATTERN.test(ivHex) ||
    !TAG_HEX_PATTERN.test(tagHex) ||
    !CIPHER_HEX_PATTERN.test(dataHex) ||
    dataHex.length % 2 !== 0
  ) {
    throw new Error("Format parameter enkripsi kunci API tidak valid.");
  }

  const key = getSecretKey();
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(ivHex, "hex"),
    { authTagLength: 16 }
  );
  if (isV2) {
    decipher.setAAD(buildAad(userId));
  }
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function hashQuestion(text: string): string {
  const normalized = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s+\-*/=<>^%()]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

// Preserves full UTF-8/math content for shared global_summary_cache; returns null for too-short text.
export function hashSummaryContent(text: string): string | null {
  const normalized = text
    .slice(0, 28000)
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length < 80) {
    return null;
  }
  return crypto
    .createHash("sha256")
    .update(`summary-v2:${normalized}`)
    .digest("hex");
}
