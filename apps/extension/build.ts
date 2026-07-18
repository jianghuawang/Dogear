import { build, context, type BuildOptions } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const outdir = 'dist';

const entries = fs
  .readdirSync('src/entries')
  .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
  .map((f) => path.join('src/entries', f));

const options: BuildOptions = {
  entryPoints: entries,
  outdir,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome110',
  sourcemap: false,
  logLevel: 'info',
};

fs.rmSync(outdir, { recursive: true, force: true });
fs.mkdirSync(outdir, { recursive: true });
fs.copyFileSync('src/manifest.json', path.join(outdir, 'manifest.json'));
for (const html of fs.readdirSync('src/static')) {
  fs.copyFileSync(path.join('src/static', html), path.join(outdir, html));
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
