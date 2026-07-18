import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';
import yazl from 'yazl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createToken, json, register, type TestContext } from './helpers';
import { parseCsv, parseOmnivoreHighlights, safeFilename } from '../src/services/import-export';
import { readZip, ZipError, DEFAULT_ZIP_LIMITS } from '../src/lib/zip-reader';

function buildZip(entries: Array<{ path: string; data: string | Buffer; symlink?: boolean }>): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  for (const e of entries) {
    const buf = typeof e.data === 'string' ? Buffer.from(e.data, 'utf8') : e.data;
    zip.addBuffer(buf, e.path, e.symlink ? { mode: 0o120777 } : undefined);
  }
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
  });
}

/**
 * yazl (correctly) refuses to write malicious paths, so hostile archives are
 * forged by building with a same-length placeholder and patching the raw
 * bytes in both the local header and central directory.
 */
async function buildZipWithEvilPath(evilPath: string, data: string): Promise<Buffer> {
  const placeholder = 'Z'.repeat(evilPath.length);
  const zip = await buildZip([{ path: placeholder, data }]);
  const patched = Buffer.from(zip);
  const needle = Buffer.from(placeholder, 'utf8');
  const replacement = Buffer.from(evilPath, 'utf8');
  let idx = patched.indexOf(needle);
  while (idx !== -1) {
    replacement.copy(patched, idx);
    idx = patched.indexOf(needle, idx + 1);
  }
  return patched;
}

function omnivoreFixtureZip(): Promise<Buffer> {
  const meta = [
    {
      id: 'item-1',
      slug: 'great-article',
      title: 'A Great Imported Article',
      url: 'https://example.com/imported/great?utm_source=omnivore',
      savedAt: '2025-06-01T10:00:00.000Z',
      publishedAt: '2025-05-30T08:00:00.000Z',
      labels: [{ name: 'reading' }, { name: 'tech' }],
      state: 'Active',
    },
    {
      id: 'item-2',
      slug: 'archived-piece',
      title: 'An Archived Piece',
      url: 'https://example.com/imported/archived',
      savedAt: '2025-06-02T10:00:00.000Z',
      labels: [],
      state: 'Archived',
    },
    { id: 'item-3', slug: 'no-url', title: 'Broken record without URL' },
  ];
  return buildZip([
    { path: 'metadata_0_to_100.json', data: JSON.stringify(meta) },
    {
      path: 'content/great-article.html',
      data: '<div><p>The imported body text mentions bioluminescence prominently in its first paragraph.</p><p>A second paragraph exists for anchor testing purposes with plenty of words.</p></div>',
    },
    {
      path: 'highlights/great-article.md',
      data: '> The imported body text mentions bioluminescence\n\nMy note about glowing things.\n\n> some text that no longer exists in the article body at all\n',
    },
  ]);
}

let ctx: TestContext;
let token: string;

beforeEach(async () => {
  ctx = createTestApp();
  const cookie = await register(ctx.app, 'owner@example.com');
  token = await createToken(ctx.app, cookie);
});
afterEach(() => ctx.cleanup());

function upload(path: string, body: Buffer | string): Promise<Response> {
  return Promise.resolve(
    ctx.app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
      body: typeof body === 'string' ? body : new Uint8Array(body),
    })
  );
}

describe('Omnivore import', () => {
  it('imports articles, labels, content, and highlights; orphans unresolvable quotes; is idempotent', async () => {
    const zip = await omnivoreFixtureZip();
    const res = await upload('/api/import/omnivore', zip);
    expect(res.status).toBe(200);
    const report = await json(res);
    expect(report.imported).toBe(2);
    expect(report.failed).toBe(1); // record without URL

    const list = await json(await ctx.app.request('/api/items?view=inbox', { headers: { Authorization: `Bearer ${token}` } }));
    const inbox = list.items as Array<{ title: string; tags: string[]; id: number }>;
    expect(inbox.some((i) => i.title === 'A Great Imported Article')).toBe(true);
    const great = inbox.find((i) => i.title === 'A Great Imported Article')!;
    expect(great.tags.sort()).toEqual(['reading', 'tech']);

    // Archived state preserved.
    const archived = await json(await ctx.app.request('/api/items?view=archive', { headers: { Authorization: `Bearer ${token}` } }));
    expect((archived.items as Array<{ title: string }>).some((i) => i.title === 'An Archived Piece')).toBe(true);

    // Content preserved and searchable.
    const found = await json(await ctx.app.request('/api/search?q=bioluminescence', { headers: { Authorization: `Bearer ${token}` } }));
    expect((found.results as unknown[]).length).toBe(1);

    // Highlights: resolvable one attached, missing one orphaned for review.
    const anns = await json(await ctx.app.request(`/api/items/${great.id}/annotations`, { headers: { Authorization: `Bearer ${token}` } }));
    const annotations = anns.annotations as Array<{ orphaned: boolean; note: string | null }>;
    expect(annotations.length).toBe(2);
    expect(annotations.filter((a) => a.orphaned).length).toBe(1);
    expect(annotations.some((a) => a.note?.includes('glowing'))).toBe(true);

    // Idempotent re-import: everything skipped.
    const again = await json(await upload('/api/import/omnivore', zip));
    expect(again.imported).toBe(0);
    expect(again.skipped).toBe(2);
  });
});

describe('Pocket imports', () => {
  it('imports Pocket CSV with tags, timestamps, and archive state', async () => {
    const csv =
      'title,url,time_added,tags,status\n' +
      '"First, with comma",https://example.com/pocket/one,1718000000,tech|news,unread\n' +
      'Second,https://example.com/pocket/two,1718100000,,archive\n' +
      'BadUrl,not-a-url,1718200000,,unread\n';
    const report = await json(await upload('/api/import/pocket-csv', csv));
    expect(report.imported).toBe(2);
    expect(report.failed).toBe(1);

    const list = await json(await ctx.app.request('/api/items?view=inbox', { headers: { Authorization: `Bearer ${token}` } }));
    const first = (list.items as Array<{ title: string; tags: string[]; savedAt: string }>).find((i) => i.title.startsWith('First'));
    expect(first).toBeTruthy();
    expect(first!.tags.sort()).toEqual(['news', 'tech']);
    expect(first!.savedAt).toBe(new Date(1718000000 * 1000).toISOString());
  });

  it('imports Pocket HTML exports', async () => {
    const html =
      '<!DOCTYPE html><html><body><ul>' +
      '<li><a href="https://example.com/pocket/h1" time_added="1700000000" tags="essays">HTML Item One</a></li>' +
      '<li><a href="https://example.com/pocket/h2" time_added="1700000001" tags="">HTML Item Two</a></li>' +
      '</ul></body></html>';
    const report = await json(await upload('/api/import/pocket-html', html));
    expect(report.imported).toBe(2);
  });

  it('rejects non-Pocket files with a clear error', async () => {
    const res = await upload('/api/import/pocket-csv', 'just,some,random\ndata,here,ok\n');
    expect(res.status).toBe(422);
  });
});

describe('malicious archives', () => {
  it('rejects path traversal', async () => {
    const zip = await buildZipWithEvilPath('../../etc/passwd', 'x');
    const res = await upload('/api/import/omnivore', zip);
    expect(res.status).toBe(422);
    expect(String(((await json(res)).error as { message: string }).message)).toMatch(/traversal|rejected/i);
  });

  it('rejects absolute paths', async () => {
    const zip = await buildZipWithEvilPath('/etc/passwdXYZAB', 'x');
    expect((await upload('/api/import/omnivore', zip)).status).toBe(422);
  });

  it('rejects symlinks', async () => {
    const zip = await buildZip([{ path: 'link', data: '/etc/passwd', symlink: true }]);
    expect((await upload('/api/import/omnivore', zip)).status).toBe(422);
  });

  it('rejects duplicate paths', async () => {
    const zip = await buildZip([
      { path: 'metadata_1.json', data: '[]' },
      { path: 'metadata_1.json', data: '[]' },
    ]);
    expect((await upload('/api/import/omnivore', zip)).status).toBe(422);
  });

  it('rejects decompression bombs while streaming', async () => {
    // Highly compressible 100 MB entry; limits cap per-entry expansion.
    const zip = await buildZip([{ path: 'metadata_1.json', data: Buffer.alloc(30 * 1024 * 1024) }]);
    await expect(readZip(zip, { ...DEFAULT_ZIP_LIMITS, maxEntryBytes: 1024 * 1024 })).rejects.toThrowError(ZipError);
  });

  it('rejects archives with too many entries', async () => {
    const entries = Array.from({ length: 60 }, (_, i) => ({ path: `f${i}.json`, data: '[]' }));
    const zip = await buildZip(entries);
    await expect(readZip(zip, { ...DEFAULT_ZIP_LIMITS, maxEntries: 50 })).rejects.toThrowError(ZipError);
  });

  it('rejects excessive nesting', async () => {
    const zip = await buildZip([{ path: 'a/b/c/d/e/f/g/h/i/j/k/l/file.json', data: '[]' }]);
    await expect(readZip(zip)).rejects.toThrowError(ZipError);
  });

  it('rejects garbage that is not a ZIP', async () => {
    const res = await upload('/api/import/omnivore', Buffer.from('definitely not a zip file'));
    expect(res.status).toBe(422);
  });

  it('rejects gzip bombs disguised as zip', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(50 * 1024 * 1024));
    const res = await upload('/api/import/omnivore', bomb);
    expect(res.status).toBe(422);
  });
});

describe('export', () => {
  it('round-trips: import fixture -> export JSON preserves content, tags, highlights', async () => {
    await upload('/api/import/omnivore', await omnivoreFixtureZip());
    const res = await ctx.app.request('/api/export/json', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      format: string;
      version: number;
      items: Array<{ title: string; tags: string[]; blocks: Array<{ text: string }>; annotations: Array<{ note: string | null }>; savedAt: string }>;
    };
    expect(data.format).toBe('dogear-export');
    expect(data.version).toBe(1);
    const great = data.items.find((i) => i.title === 'A Great Imported Article')!;
    expect(great.tags.sort()).toEqual(['reading', 'tech']);
    expect(great.blocks.some((b) => b.text.includes('bioluminescence'))).toBe(true);
    expect(great.annotations.length).toBe(2);
    expect(great.savedAt).toBe('2025-06-01T10:00:00.000Z'); // timestamps preserved
  });

  it('exports an Obsidian-friendly Markdown ZIP with frontmatter and blockquoted highlights', async () => {
    await upload('/api/import/omnivore', await omnivoreFixtureZip());
    const res = await ctx.app.request('/api/export/markdown', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const zipBuf = Buffer.from(await res.arrayBuffer());
    const entries = await readZip(zipBuf);
    expect(entries.length).toBe(2);
    const great = entries.find((e) => e.path.startsWith('a-great-imported-article-'))!;
    const md = great.data.toString('utf8');
    expect(md).toContain('---\ntitle: "A Great Imported Article"');
    expect(md).toContain('tags: ["reading", "tech"]');
    expect(md).toContain('## Highlights');
    expect(md).toContain('> The imported body text mentions bioluminescence');
    expect(md).toContain('My note about glowing things.');
    expect(md).toContain('(orphaned — source text changed)');
  });

  it('export is user-isolated', async () => {
    ctx.config.allowSignups = true;
    await upload('/api/import/omnivore', await omnivoreFixtureZip());
    const otherCookie = await register(ctx.app, 'other@example.com');
    const res = await ctx.app.request('/api/export/json', { headers: { Cookie: otherCookie } });
    const data = (await res.json()) as { itemCount: number };
    expect(data.itemCount).toBe(0);
  });
});

describe('helpers', () => {
  it('parseCsv handles quoted fields with commas and escaped quotes', () => {
    const rows = parseCsv('a,b\n"x, y","he said ""hi"""\n');
    expect(rows[1]).toEqual(['x, y', 'he said "hi"']);
  });

  it('parseOmnivoreHighlights extracts quotes and notes', () => {
    const hl = parseOmnivoreHighlights('> quote one line 1\n> quote one line 2\n\na note\n\n> quote two\n');
    expect(hl.length).toBe(2);
    expect(hl[0]!.quote).toContain('line 2');
    expect(hl[0]!.note).toBe('a note');
    expect(hl[1]!.note).toBeNull();
  });

  it('safeFilename slugs are collision-resistant and filesystem-safe', () => {
    expect(safeFilename('Hello / World: A "Test"', 42)).toBe('hello-world-a-test-42.md');
    expect(safeFilename('中文标题', 7)).toMatch(/-7\.md$/);
    expect(safeFilename('', 9)).toBe('item-9.md');
  });
});
