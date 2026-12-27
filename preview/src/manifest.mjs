import { readFile, readdir, mkdir, copyFile, writeFile, cp } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? join(here, '..', '..'));
const out = resolve(process.argv[3] ?? join(here, '..', 'dist'));
const modules = resolve(process.argv[4] ?? join(here, '..', 'node_modules'));
const dep = join(modules, '@electric-sql', 'pglite');
const web = join(root, 'dist', 'web', 'browser');
for (const folder of ['', 'vendor', 'engine', 'schema'])
  await mkdir(join(out, folder), { recursive: true });
const entries = await readdir(web);
const main = entries.find((x) => /^main-.+\.js$/.test(x));
const engineRoot = join(root, 'dist', 'api');
const engineFiles = [];
async function collectEngine(dir, rel = '') {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const next = rel ? rel + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (!rel && ['http', 'platform'].includes(entry.name)) continue;
      await collectEngine(join(dir, entry.name), next);
    } else if (entry.name.endsWith('.js') && next !== 'main.js') engineFiles.push(next);
  }
}
await collectEngine(engineRoot);
engineFiles.sort();
const sum = createHash('sha256').update(main ?? '');
for (const f of engineFiles) sum.update(await readFile(join(engineRoot, f)));
for (const f of [
  'bootstrap.mjs',
  'training.mjs',
  'organization-demo.mjs',
  'compat.js',
  'training.css',
])
  sum.update(await readFile(join(here, f)));
const rev = sum.digest('hex').slice(0, 12);
const revisionize = (code) =>
  code.replace(/(['"])(\.\.?\/[^'"]+?\.(?:mjs|js))\1/g, (_, q, spec) => q + spec + '?v=' + rev + q);

if (!main) throw Error('Build Angular before preparing the training app.');
for (const folder of ['media', 'fonts', 'brand'])
  if (entries.includes(folder)) await cp(join(web, folder), join(out, folder), { recursive: true });
for (const file of entries)
  if (/\.(css|js)$/.test(file)) await copyFile(join(web, file), join(out, file));
for (const file of await readdir(join(dep, 'dist'))) {
  if (/^(index|pglite|chunk-[A-Z0-9]+)\.js$|^(pglite\.data|(pglite|initdb)\.wasm)$/.test(file))
    await copyFile(join(dep, 'dist', file), join(out, 'vendor', file));
}
await copyFile(
  join(root, 'dist', 'web', '3rdpartylicenses.txt'),
  join(out, '3rdpartylicenses.txt'),
);
await copyFile(join(dep, 'LICENSE'), join(out, 'vendor', 'PGlite-LICENSE.txt'));
await writeFile(join(out, 'vendor', 'package.json'), '{"type":"module"}\n');
for (const file of engineFiles) {
  const depth = file.split('/').length - 1,
    compat = depth ? '../'.repeat(depth) + 'compat.js' : './compat.js';
  await mkdir(join(out, 'engine', file, '..'), { recursive: true });
  const code = (await readFile(join(engineRoot, file), 'utf8')).replace(
    "'@nestjs/common'",
    JSON.stringify(compat),
  );
  await writeFile(join(out, 'engine', file), revisionize(code));
}
await writeFile(join(out, 'engine', 'package.json'), '{"type":"module"}\n');
await copyFile(join(here, 'compat.js'), join(out, 'engine', 'compat.js'));
for (const f of ['bootstrap.mjs', 'training.mjs', 'organization-demo.mjs'])
  await writeFile(join(out, f), revisionize(await readFile(join(here, f), 'utf8')));
for (const f of ['training.css', 'guide.html']) await copyFile(join(here, f), join(out, f));
const abarFonts = await readdir(join(out, 'fonts', 'abar'));
for (const family of ['AbarLowFaNum', 'AbarMidFaNum', 'AbarHighFaNum']) {
  for (const weight of ['Regular', 'SemiBold', 'Bold', 'ExtraBold', 'Black']) {
    const file = family + '-' + weight + '.woff2';
    if (!abarFonts.includes(file)) throw Error('Missing local ' + file + ' asset');
  }
}
const yekanFonts = await readdir(join(out, 'fonts', 'yekan-bakh'));
for (const weight of [
  'Thin',
  'Light',
  'Regular',
  'SemiBold',
  'Bold',
  'ExtraBold',
  'Black',
  'ExtraBlack',
]) {
  const file = 'YekanBakhFaNum-' + weight + '.woff2';
  if (!yekanFonts.includes(file)) throw Error('Missing local ' + file + ' asset');
}
const landingCss = await readFile(join(here, 'landing.css'), 'utf8');
await writeFile(join(out, 'landing.css'), landingCss);
await copyFile(join(root, 'web', 'src', 'theme.css'), join(out, 'theme.css'));
const landingRev = createHash('sha256').update(landingCss).digest('hex').slice(0, 12);
const landing = await readFile(join(here, 'landing.html'), 'utf8');
await writeFile(
  join(out, 'landing.html'),
  landing
    .replace('<html lang="fa" dir="rtl">', '<html lang="fa" dir="rtl" data-midaan-demo>')
    .replace('href="./landing.css"', `href="./landing.css?v=${landingRev}"`),
);
const migrations = (await readdir(join(root, 'sql')))
  .filter((x) => /^\d{3}.*\.sql$/.test(x))
  .sort();
for (const f of migrations) await copyFile(join(root, 'sql', f), join(out, 'schema', f));
let html = await readFile(join(web, 'index.html'), 'utf8');
html = html
  .replace(
    '<html lang="fa" dir="rtl">',
    '<html lang="fa" dir="rtl" data-midaan-demo data-midaan-training>',
  )
  .replace(/<base href="\/app\/"\s*\/?>/, '<base href="./">')
  .replace('</head>', `<link rel="stylesheet" href="training.css?v=${rev}"></head>`)
  .replace(
    '<midaan-app>',
    '<aside class="training-banner"><strong>محیط تمرین حجره‌بان</strong><span>فقط اطلاعات ساختگی وارد کنید؛ با تازه‌سازی صفحه، داده‌های تمرین پاک می‌شوند.</span><a href="guide.html" target="_blank" rel="noopener">راهنمای تست</a><a href="landing.html">معرفی حجره‌بان</a></aside><p id="training-status" role="status">در حال بارگیری پایگاه دادهٔ تمرین…</p><midaan-app>',
  )
  .replace(
    /<script src="main-[^"]+\.js" type="module"><\/script>/,
    `<script>window.midaanMigrations=${JSON.stringify(migrations)}</script><script type="module" src="bootstrap.mjs?v=${rev}" data-main-module="${main}"></script>`,
  );
if (!html.includes('data-main-module')) throw Error('Could not install training bootstrap.');
await writeFile(join(out, 'index.html'), html);
await writeFile(join(out, '.nojekyll'), '');
