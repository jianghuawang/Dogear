import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

// Externalize real npm dependencies (they live in node_modules at runtime),
// but bundle the workspace package @dogear/shared, which ships as TS source.
const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => d !== '@dogear/shared');

await build({
  entryPoints: ['src/index.ts', 'src/seed.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external,
  sourcemap: true,
  banner: {
    // import.meta.url-based dirname works natively in ESM; nothing needed,
    // but createRequire is required by some CJS interop paths.
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
console.log('server bundled to dist/');
