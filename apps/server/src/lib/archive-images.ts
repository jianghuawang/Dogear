import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeFetch, SafeFetchError } from './safe-fetch';

/**
 * Bounded image archiving (requirement 6):
 * - at most 20 raster images and 10 MB total per item
 * - MIME sniffing via magic bytes; SVG/HTML disguised as images rejected
 * - content-derived filenames, atomic writes, cleanup on failure
 */

const MAX_IMAGES_PER_ITEM = 20;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
const MAX_PER_FILE_BYTES = 5 * 1024 * 1024;

interface SniffedType {
  mime: string;
  ext: string;
}

/** Detect raster image type from magic bytes. Returns null for anything else. */
export function sniffRasterImage(buf: Buffer): SniffedType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return { mime: 'image/gif', ext: 'gif' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP')
    return { mime: 'image/webp', ext: 'webp' };
  if (buf.subarray(4, 12).toString('ascii') === 'ftypavif' || buf.subarray(4, 12).toString('ascii') === 'ftypavis')
    return { mime: 'image/avif', ext: 'avif' };
  if (buf[0] === 0x42 && buf[1] === 0x4d) return { mime: 'image/bmp', ext: 'bmp' };
  return null;
}

export interface ArchivedImage {
  originalUrl: string;
  filename: string;
  mime: string;
  bytes: number;
}

export interface ArchiveResult {
  archived: ArchivedImage[];
  /** URLs that could not be archived (kept as safe hyperlinks, never active content). */
  failed: string[];
}

/**
 * Download up to the caps into a temp dir, then atomically rename into the
 * item's asset directory. On any thrown error the temp dir is removed, so a
 * failed transaction never leaves partial assets.
 */
export async function archiveImages(
  urls: string[],
  itemAssetsDir: string,
  /** Page the images belong to — sent as Referer so hotlink-protected CDNs serve them. */
  refererUrl?: string
): Promise<ArchiveResult> {
  const unique = [...new Set(urls)].slice(0, MAX_IMAGES_PER_ITEM);
  const archived: ArchivedImage[] = [];
  const failed: string[] = [];
  let totalBytes = 0;

  const tmpDir = `${itemAssetsDir}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    for (const url of unique) {
      if (totalBytes >= MAX_TOTAL_BYTES) {
        failed.push(url);
        continue;
      }
      try {
        const res = await safeFetch(url, {
          maxCompressedBytes: Math.min(MAX_PER_FILE_BYTES, MAX_TOTAL_BYTES - totalBytes),
          maxDecompressedBytes: MAX_PER_FILE_BYTES,
          expectedMime: ['image/'],
          headers: refererUrl ? { referer: refererUrl } : {},
        });
        const sniffed = sniffRasterImage(res.body);
        if (!sniffed) {
          // SVG, HTML-disguised-as-image, or unknown format: reject.
          failed.push(url);
          continue;
        }
        const hash = crypto.createHash('sha256').update(res.body).digest('hex').slice(0, 24);
        const filename = `${hash}.${sniffed.ext}`;
        const tmpPath = path.join(tmpDir, filename);
        fs.writeFileSync(tmpPath, res.body);
        totalBytes += res.body.length;
        archived.push({ originalUrl: url, filename, mime: sniffed.mime, bytes: res.body.length });
      } catch (err) {
        if (err instanceof SafeFetchError) {
          failed.push(url);
          continue;
        }
        throw err;
      }
    }

    fs.mkdirSync(itemAssetsDir, { recursive: true });
    for (const img of archived) {
      // Atomic move into place (same filesystem).
      fs.renameSync(path.join(tmpDir, img.filename), path.join(itemAssetsDir, img.filename));
    }
    return { archived, failed };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Remove an item's asset directory entirely (used on failed ingestion transactions). */
export function removeItemAssets(itemAssetsDir: string): void {
  fs.rmSync(itemAssetsDir, { recursive: true, force: true });
}
