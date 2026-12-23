import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { PART_BYTES, partPath } from '../web/gesture-parts.mjs';
import { fileURLToPath } from 'node:url';

// Static assets stay on the Pages CDN. API and seekable media requests use the Worker.
const root = fileURLToPath(new URL('../', import.meta.url));
const databaseId = process.env.TEAMLINK_D1_ID;
if (databaseId !== undefined && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(databaseId)) {
  throw Error('Expected a D1 UUID in TEAMLINK_D1_ID.');
}
const target = resolve(root, databaseId ? 'build/cloudflare' : 'build/pages-local');
const assets = resolve(target, 'public');
await mkdir(target, { recursive: true });
await rm(assets, { recursive: true, force: true });
await cp(resolve(root, 'build/public'), assets, {
  recursive: true, filter: file => !file.split('/').at(-1).startsWith('.'),
});
// Keep the upstream files intact for older browsers. Each independently
// compressed part gets a content-addressed location on the static CDN.
for (const path of ['hand_landmarker.task', 'wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_nosimd_internal.wasm']) {
  const bytes = await readFile(resolve(assets, 'vendor/hand-vision', path));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await mkdir(resolve(assets, 'vision-parts', sha256), { recursive: true });
  for (let offset = 0; offset < bytes.length; offset += PART_BYTES) {
    const filename = resolve(assets, '.' + partPath(sha256, offset / PART_BYTES));
    await writeFile(filename, gzipSync(bytes.subarray(offset, offset + PART_BYTES)));
  }
}
for (const path of ['index.html', 'gesture/index.html']) {
  const file = resolve(assets, path);
  const html = await readFile(file, 'utf8');
  await writeFile(file, html.replace('<html ', '<html data-vision-parts '));
}
await build({
  absWorkingDir: root, entryPoints: ['worker/cloudflare.mjs'], bundle: true,
  platform: 'browser', target: 'es2022', format: 'esm', outfile: resolve(assets, '_worker.js'),
  minify: true, sourcemap: false,
});
const json = data => JSON.stringify(data, null, 2) + '\n';
const routes = ['/api/*'];
for (const file of await readdir(resolve(assets, 'media'))) {
  if (!/^[a-z0-9-]+\.(mp4|m4a)$/.test(file)) continue;
  if ((await stat(resolve(assets, 'media', file))).size > 4 * 1024 * 1024) {
    throw Error('Use a streaming handler for larger media before deploying ' + file);
  }
  routes.push('/media/' + file);
}
await writeFile(resolve(assets, '_routes.json'), json({ version: 1, include: routes, exclude: [] }));
await writeFile(resolve(assets, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(), geolocation=()
/*.mjs
  Content-Type: text/javascript; charset=utf-8
/vendor/hand-vision/wasm/*.wasm
  Content-Type: application/wasm
/media/*.m4a
  Content-Type: audio/mp4
/vision-parts/*
  Cache-Control: public, max-age=31536000, immutable
  Content-Type: application/octet-stream
`);
// Preserve pre-landscape entry points without routing missing assets to the home page.
const webFiles = new Set(await readdir(assets));
const aliases = (await readdir(resolve(assets, 'legacy'), { withFileTypes: true }))
  .filter(file => file.isFile() && /\.(css|m?js)$/.test(file.name) && !webFiles.has(file.name))
  .map(file => `/${file.name} /legacy/${file.name} 200`);
await writeFile(resolve(assets, '_redirects'), ['/app /legacy/app/ 302', '/app/ /legacy/app/ 302', ...aliases, ''].join('\n'));
await writeFile(resolve(assets, '404.html'), '<!doctype html><meta charset="utf-8"><title>TeamLink</title><a href="/">找不到此页面，返回 TeamLink</a>');

// Local builds have no remote inference binding. Deployment config stays out of the public tree.
await writeFile(resolve(target, 'wrangler.json'), json({
  name: databaseId ? 'teamlink-yaowenhu' : 'teamlink-local',
  pages_build_output_dir: './public', compatibility_date: '2026-04-01',
  d1_databases: [{ binding: 'DB', database_name: databaseId ? 'teamlink-rooms' : 'teamlink-local',
    database_id: databaseId ?? '00000000-0000-0000-0000-000000000001', migrations_dir: '../../drizzle' }],
  ...(databaseId ? { ai: { binding: 'AI' } } : {}),
}));
console.log(databaseId ? 'Built build/cloudflare with D1 and Workers AI' : 'Built build/pages-local with local D1 and commands only');
