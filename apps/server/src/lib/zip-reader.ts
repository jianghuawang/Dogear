import { Buffer } from 'node:buffer';
import yauzl from 'yauzl';

/**
 * Hardened ZIP reading (requirement 13). Enforced limits:
 * - entry count, per-entry expanded size, total expanded size
 * - path nesting depth; path traversal / absolute paths rejected
 * - symlinks, duplicate paths, and encrypted entries rejected
 * - total processing time cap
 * Decompression bombs are stopped by the per-entry and total caps applied
 * WHILE streaming (never after full extraction).
 */

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxDepth: number;
  maxProcessingMs: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 5000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxDepth: 10,
  maxProcessingMs: 60_000,
};

export class ZipError extends Error {
  constructor(
    message: string,
    public readonly reason:
      | 'too_many_entries'
      | 'entry_too_large'
      | 'total_too_large'
      | 'bad_path'
      | 'symlink'
      | 'duplicate_path'
      | 'encrypted'
      | 'timeout'
      | 'corrupt'
  ) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntryData {
  path: string;
  data: Buffer;
}

function validatePath(path: string, seen: Set<string>, limits: ZipLimits): void {
  if (path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path)) throw new ZipError(`Absolute path: ${path}`, 'bad_path');
  const segments = path.split(/[\\/]/);
  if (segments.includes('..')) throw new ZipError(`Path traversal: ${path}`, 'bad_path');
  if (segments.length > limits.maxDepth) throw new ZipError(`Nesting too deep: ${path}`, 'bad_path');
  const norm = path.replace(/\\/g, '/');
  if (seen.has(norm)) throw new ZipError(`Duplicate path: ${path}`, 'duplicate_path');
  seen.add(norm);
}

/** Read all file entries of a ZIP buffer under the given limits. */
export function readZip(buffer: Buffer, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<ZipEntryData[]> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + limits.maxProcessingMs;
    const out: ZipEntryData[] = [];
    const seenPaths = new Set<string>();
    let totalBytes = 0;
    let entryCount = 0;

    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(new ZipError(`Not a valid ZIP archive: ${err?.message ?? ''}`, 'corrupt'));

      const fail = (e: ZipError) => {
        zip.close();
        reject(e);
      };

      zip.on('entry', (entry: yauzl.Entry) => {
        if (Date.now() > deadline) return fail(new ZipError('Archive processing timed out', 'timeout'));
        entryCount++;
        if (entryCount > limits.maxEntries) return fail(new ZipError('Too many entries', 'too_many_entries'));

        // Encrypted entries: general purpose bit 0.
        if ((entry.generalPurposeBitFlag & 0x1) !== 0) return fail(new ZipError('Encrypted archives are not supported', 'encrypted'));

        // Symlinks: unix mode in the high 16 bits of externalFileAttributes.
        const unixMode = entry.externalFileAttributes >>> 16;
        if ((unixMode & 0xf000) === 0xa000) return fail(new ZipError(`Symlink entry: ${entry.fileName}`, 'symlink'));

        if (entry.fileName.endsWith('/')) {
          zip.readEntry();
          return; // directory
        }

        try {
          validatePath(entry.fileName, seenPaths, limits);
        } catch (e) {
          return fail(e as ZipError);
        }

        if (entry.uncompressedSize > limits.maxEntryBytes) {
          return fail(new ZipError(`Entry too large: ${entry.fileName}`, 'entry_too_large'));
        }

        zip.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) return fail(new ZipError(`Cannot read ${entry.fileName}`, 'corrupt'));
          const chunks: Buffer[] = [];
          let entryBytes = 0;
          stream.on('data', (chunk: Buffer) => {
            entryBytes += chunk.length;
            totalBytes += chunk.length;
            // Enforce WHILE streaming: header sizes can lie.
            if (entryBytes > limits.maxEntryBytes) {
              stream.destroy();
              return fail(new ZipError(`Entry exceeds size limit: ${entry.fileName}`, 'entry_too_large'));
            }
            if (totalBytes > limits.maxTotalBytes) {
              stream.destroy();
              return fail(new ZipError('Archive expands beyond the total size limit', 'total_too_large'));
            }
            chunks.push(chunk);
          });
          stream.on('end', () => {
            out.push({ path: entry.fileName.replace(/\\/g, '/'), data: Buffer.concat(chunks) });
            if (Date.now() > deadline) return fail(new ZipError('Archive processing timed out', 'timeout'));
            zip.readEntry();
          });
          stream.on('error', () => fail(new ZipError(`Stream error in ${entry.fileName}`, 'corrupt')));
        });
      });
      zip.on('end', () => resolve(out));
      zip.on('error', (e: Error) => reject(new ZipError(`ZIP error: ${e.message}`, 'corrupt')));
      zip.readEntry();
    });
  });
}
