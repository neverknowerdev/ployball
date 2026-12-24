// Parses the BOT_KEY secret. Error messages never include the key.

// PKCS#8 wraps an Ed25519 key as OCTET STRING { OCTET STRING (32 bytes) }.
const PKCS8_SEED_PREFIX = [0x04, 0x22, 0x04, 0x20];

function decodeBase64(text: string): Uint8Array {
  try {
    return Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  } catch {
    throw new Error('BOT_KEY is not valid base64');
  }
}

/**
 * The 32-byte Ed25519 secret key from either base64 of those 32 bytes (what
 * `npm run keygen` prints) or a PKCS#8 "PRIVATE KEY" PEM.
 */
export function parseSecretKey(value: string): Uint8Array {
  const text = value.trim().replace(/\\n/g, '\n');
  const pem = text.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
  if (pem) {
    const der = decodeBase64(pem[1]);
    const at = der.findIndex((_, i) => PKCS8_SEED_PREFIX.every((b, j) => der[i + j] === b));
    const start = at + PKCS8_SEED_PREFIX.length;
    if (at < 0 || der.length < start + 32) throw new Error('BOT_KEY PEM is not an Ed25519 private key');
    return der.slice(start, start + 32);
  }
  const bytes = decodeBase64(text);
  if (bytes.length !== 32) throw new Error('BOT_KEY must be 32 bytes in base64, or a PKCS#8 PEM');
  return bytes;
}
