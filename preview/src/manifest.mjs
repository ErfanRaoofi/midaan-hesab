import {readFile,readdir,mkdir,copyFile,writeFile,cp} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(process.argv[2]??join(here,'..','..'));
const out=resolve(process.argv[3]??join(here,'..','dist'));
const modules=resolve(process.argv[4]??join(here,'..','node_modules'));
const dep=join(modules,'@electric-sql','pglite');
const web=join(root,'dist','web','browser');
for(const folder of ['', 'vendor','engine','schema'])await mkdir(join(out,folder),{recursive:true});
const entries=await readdir(web);
const main=entries.find(x=>/^main-.+\.js$/.test(x));
const sum=createHash('sha256').update(main??'');
for(const file of entries.filter(name=>name.endsWith('.css')).sort())sum.update(await readFile(join(web,file)));
for(const f of ['ops.js','core.js','datasets.js','fiscal.js','cheque-report.js','party-statement.js','intake-manifest.js','inventory-count.js','storage-service.js','commission-rules.js','settlement-preview.js','bank-reconciliation.js','partnership-terms.js','bank-statement-matching.js','partnership-lot.js','opening-import.js','party-transfer.js','dashboard-planner.js','chamber-profile.js'])sum.update(await readFile(join(root,'dist','api',f)));
for(const f of ['bootstrap.mjs','training.mjs','organization-demo.mjs','compat.js','training.css'])sum.update(await readFile(join(here,f)));
const rev=sum.digest('hex').slice(0,12);
const revisionize=code=>code.replace(/(['"])(\.\/[^'"]+?\.(?:mjs|js))\1/g,(_,q,spec)=>q+spec+'?v='+rev+q);

if(!main)throw Error('Build Angular before preparing the training app.');
for(const folder of ['media','fonts','brand'])if(entries.includes(folder))await cp(join(web,folder),join(out,folder),{recursive:true});
for(const file of entries)if(/\.(css|js)$/.test(file))await copyFile(join(web,file),join(out,file));
for(const file of await readdir(join(dep,'dist'))){
 if(/^(index|pglite|chunk-[A-Z0-9]+)\.js$|^(pglite\.data|(pglite|initdb)\.wasm)$/.test(file))await copyFile(join(dep,'dist',file),join(out,'vendor',file));
}
await copyFile(join(root,'dist','web','3rdpartylicenses.txt'),join(out,'3rdpartylicenses.txt'));
await copyFile(join(dep,'LICENSE'),join(out,'vendor','PGlite-LICENSE.txt'));
await writeFile(join(out,'vendor','package.json'),'{"type":"module"}\n');
for(const file of ['ops.js','core.js','datasets.js','fiscal.js','cheque-report.js','party-statement.js','intake-manifest.js','inventory-count.js','storage-service.js','commission-rules.js','settlement-preview.js','bank-reconciliation.js','partnership-terms.js','bank-statement-matching.js','partnership-lot.js','opening-import.js','party-transfer.js','dashboard-planner.js','chamber-profile.js']){
 const code=(await readFile(join(root,'dist','api',file),'utf8')).replace("'@nestjs/common'","'./compat.js'");
 await writeFile(join(out,'engine',file),revisionize(code));
}
await writeFile(join(out,'engine','package.json'),'{"type":"module"}\n');
await copyFile(join(here,'compat.js'),join(out,'engine','compat.js'));
for(const f of ['bootstrap.mjs','training.mjs','organization-demo.mjs'])await writeFile(join(out,f),revisionize(await readFile(join(here,f),'utf8')));
await copyFile(join(here,'guide.html'),join(out,'guide.html'));
const media=await readdir(join(web,'media'));
let landingCss=await readFile(join(here,'landing.css'),'utf8');
let trainingCss=await readFile(join(here,'training.css'),'utf8');
for(const weight of ['Regular','Bold']){
 const actual=media.find(name=>name.startsWith('Vazir-'+weight+'-FD-')&&name.endsWith('.woff2'));
 if(!actual)throw Error('Missing local Vazir '+weight+' asset');
 landingCss=landingCss.replace('Vazir-'+weight+'-FD.woff2',actual);
 trainingCss=trainingCss.replace('Vazir-'+weight+'-FD.woff2',actual);
}
await writeFile(join(out,'landing.css'),landingCss);
await writeFile(join(out,'training.css'),trainingCss);
const landingRev=createHash('sha256').update(landingCss).digest('hex').slice(0,12);
const landing=await readFile(join(here,'landing.html'),'utf8');
await writeFile(join(out,'landing.html'),landing.replace('href="./landing.css"',`href="./landing.css?v=${landingRev}"`));
const migrations=(await readdir(join(root,'sql'))).filter(x=>/^\d{3}.*\.sql$/.test(x)).sort();
for(const f of migrations)await copyFile(join(root,'sql',f),join(out,'schema',f));
const declaredRelease=process.env.MIDAAN_PREVIEW_VERSION;
if(declaredRelease&&!/^[a-f0-9]{7,40}$/.test(declaredRelease))throw Error('MIDAAN_PREVIEW_VERSION must be a Git commit hash.');
const revisionLabel=declaredRelease?.slice(0,12)??rev;
let html=await readFile(join(web,'index.html'),'utf8');
html=html.replace('<html lang="fa" dir="rtl">','<html lang="fa" dir="rtl" data-midaan-demo data-midaan-training>')
 .replace('<base href="/">','<base href="./">')
 .replace('</head>',`<link rel="stylesheet" href="training.css?v=${rev}"></head>`)
 .replace('<midaan-app>',`<aside class="training-banner"><strong>محیط تمرین حجره‌بان</strong><span>نسخه <bdi dir="ltr" data-training-version>${revisionLabel}</bdi></span><span>فقط اطلاعات ساختگی وارد کنید؛ با تازه‌سازی صفحه، داده‌های تمرین پاک می‌شوند.</span><a href="guide.html" target="_blank" rel="noopener">راهنمای تست</a><a href="landing.html">معرفی حجره‌بان</a></aside><p id="training-status" role="status">در حال بارگیری پایگاه دادهٔ تمرین…</p><midaan-app>`)
 .replace(/<script src="main-[^"]+\.js" type="module"><\/script>/,`<script>window.midaanMigrations=${JSON.stringify(migrations)}</script><script type="module" src="bootstrap.mjs?v=${rev}" data-main-module="${main}"></script>`);
if(!html.includes('data-main-module'))throw Error('Could not install training bootstrap.');
await writeFile(join(out,'index.html'),html);
await writeFile(join(out,'.nojekyll'),'');
