import { Buffer } from 'node:buffer';
import { AppError } from './errors';

/**
 * Read a request body into memory behind a hard byte ceiling.
 *
 * `Content-Length` is only a hint: it is absent on chunked requests and is
 * attacker-supplied either way, so it can shortcut an obvious rejection but
 * can never be the actual limit. The cap is therefore enforced against bytes
 * genuinely received, and the stream is cancelled the moment it is exceeded —
 * before the oversized body is ever fully buffered.
 */
export async function readBodyCapped(req: Request, maxBytes: number): Promise<Buffer> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);

  const body = req.body;
  if (!body) return Buffer.alloc(0);

  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) throw tooLarge(maxBytes);
      chunks.push(Buffer.from(value));
    }
  } finally {
    // Releases the connection early on the rejection path; a no-op once the
    // stream has already ended normally.
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks);
}

function tooLarge(maxBytes: number): AppError {
  const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  return new AppError('payload_too_large', `Request body exceeds the ${mb} MB limit`);
}
