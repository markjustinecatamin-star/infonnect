/**
 * Infonnect — Web Crypto API SHA-256 Integrity Module
 *
 * Computes a deterministic SHA-256 digest of (title + content + author_id + published_at)
 * upon admin publication so readers can independently verify article integrity
 * against unauthorized database tampering.
 */

function buildCanonicalPayload({ title, content, author_id, published_at }) {
  const normalizedTitle = String(title ?? "").trim();
  const normalizedContent = String(content ?? "").replace(/\r\n/g, "\n").trim();
  const normalizedAuthor = String(author_id ?? "").trim();
  const normalizedTimestamp = published_at
    ? new Date(published_at).toISOString()
    : "";

  return [
    normalizedTitle,
    normalizedContent,
    normalizedAuthor,
    normalizedTimestamp,
  ].join("\n::INFONNECT_SEP::\n");
}

function bufferToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generates a lowercase 64-character SHA-256 hex digest for an article.
 */
export async function computeArticleHash(article) {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      "Web Crypto API is unavailable. Serve Infonnect over HTTPS or localhost."
    );
  }

  const payload = buildCanonicalPayload(article);
  const encoded = new TextEncoder().encode(payload);
  const digestBuffer = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  return bufferToHex(digestBuffer);
}

/**
 * Verifies an article's stored integrity_hash against its current fields.
 */
export async function verifyArticleIntegrity(article) {
  const storedHash = article?.integrity_hash ?? null;
  const computedHash = await computeArticleHash(article);

  return {
    valid: Boolean(storedHash) && computedHash === storedHash,
    computedHash,
    storedHash,
  };
}