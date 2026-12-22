import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, writeFile, rm, stat, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';

// Deliberately standalone: no DB URL argument or use of the user's database.
// Supply a local bin directory of compatible PostgreSQL tools, otherwise use PATH.
const pgBin = process.env.MIDAAN_PG_BIN || '';
const pilot = process.env.MIDAAN_RECOVERY_PILOT === '1';
const appExport = process.env.MIDAAN_RECOVERY_APP_EXPORT === '1';
if (appExport && !pilot) throw Error('App backup is available only in the pilot.');
const pgPath = (name) => (pgBin ? join(resolve(pgBin), name) : name);
const runFile = promisify(execFile);
const toolEnv = { ...process.env };
delete toolEnv.MIDAAN_PILOT;
delete toolEnv.COOKIE_SECURE;
if (pgBin) toolEnv.PATH = resolve(pgBin) + ':' + toolEnv.PATH;
for (const name of Object.keys(toolEnv)) if (name.startsWith('PG')) delete toolEnv[name];
const run = async (name, args) =>
  runFile(pgPath(name), args, { env: toolEnv, timeout: 60000, maxBuffer: 1024 * 1024 });
for (const name of ['postgres', 'initdb', 'pg_ctl', 'pg_dump', 'pg_restore']) {
  try {
    await run(name, ['--version']);
  } catch (e) {
    throw Error(name + ' is unavailable. Set MIDAAN_PG_BIN to a PostgreSQL bin directory.', {
      cause: e,
    });
  }
}
const temporary = await mkdtemp(join(tmpdir(), 'midaan-recovery-'));
const dbUser = 'midaan_fixture',
  dbPass = randomBytes(24).toString('hex'),
  appPass = 'Midaan-test-' + randomBytes(12).toString('hex');
const dbName = 'midaan_fixture';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let servers = [],
  apps = [];
async function port() {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const p = server.address().port;
  await new Promise((ok) => server.close(ok));
  return p;
}
async function cluster(label) {
  const dir = join(temporary, label),
    p = await port(),
    pw = join(temporary, label + '-password');
  await writeFile(pw, dbPass + '\n', { mode: 0o600 });
  await run('initdb', [
    '-D',
    dir,
    '--username',
    dbUser,
    '--pwfile',
    pw,
    '-A',
    'scram-sha-256',
    '--no-locale',
    '--encoding',
    'UTF8',
  ]);
  servers.push(dir);
  await run('pg_ctl', [
    '-D',
    dir,
    '-l',
    join(temporary, label + '.log'),
    '-o',
    '-h 127.0.0.1 -p ' + p + " -c unix_socket_directories='' -c shared_buffers=24MB",
    '-w',
    'start',
  ]);
  const uri = 'postgresql://' + dbUser + ':' + dbPass + '@127.0.0.1:' + p;
  const c = new pg.Client({ connectionString: uri + '/postgres' });
  await c.connect();
  try {
    await c.query('CREATE DATABASE ' + dbName);
  } finally {
    await c.end();
  }
  return uri + '/' + dbName;
}
async function launch(uri) {
  const p = await port(),
    url = 'http://127.0.0.1:' + p + '/api/';
  const child = spawn(process.execPath, ['dist/api/main.js'], {
    env: {
      ...toolEnv,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(p),
      DATABASE_URL: uri,
      INIT_ADMIN_PASSWORD: appPass,
      ...(pilot ? { MIDAAN_PILOT: '1', COOKIE_SECURE: '1' } : {}),
    },
    stdio: 'ignore',
  });
  apps.push(child);
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('Isolated test API exited before health check.');
    try {
      if ((await fetch(url + 'health')).ok) return url;
    } catch {}
    await wait(100);
  }
  throw Error('Isolated test API failed its health check.');
}
async function checkPilotBrowser(api) {
  const { chromium } = await import('playwright-core');
  const { default: lambda } = await import('@sparticuz/chromium');
  const browser = await chromium.launch({
    executablePath: await lambda.executablePath(),
    headless: true,
    args: [...lambda.args, '--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 840 } });
    await page.goto(new URL('/', api).href);
    await page.getByText('حساب کاربری را سازندهٔ سامانه ایجاد می‌کند.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'ثبت‌نام', exact: true }).count(), 0);
    await page.getByRole('textbox', { name: 'نام کاربری', exact: true }).fill('admin');
    await page.getByLabel('رمز عبور', { exact: true }).fill(appPass);
    await page.getByRole('button', { name: 'ورود به میز کار', exact: true }).click();
    await page.locator('[data-org="local"]').click();
    await page.getByRole('button', { name: 'ورود برای تنظیم سال مالی', exact: true }).click();
    await page.getByRole('heading', { name: 'سال مالی', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'دفتر روزانه', exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'دفتر روزانه', exact: true }).count(), 0);
    console.log(
      'Pilot browser: private login and fiscal-year-only setup with no sales access before activation.',
    );
  } finally {
    await browser.close();
  }
}

async function exportInBrowser(api, member, admin, dump) {
  const exportUrl = api + 'owner/backup';
  const testKey = '123456-123456-123456-123456-123456-123456-123456-123456';
  const check = (headers, body = { password: appPass, recoveryCode: testKey }) =>
    fetch(exportUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Midaan-Backup': '1', ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await check({})).status, 401, 'Missing session');
  assert.equal((await check({ Cookie: member.cookie() })).status, 403, 'Ordinary member');
  const manager = session(api);
  await manager.post('login', { username: 'manager_restore', password: appPass });
  assert.equal((await check({ Cookie: manager.cookie() })).status, 403, 'Chamber manager');
  assert.equal(
    (await check({ Cookie: admin.cookie(), 'Sec-Fetch-Site': 'same-site' })).status,
    403,
    'Sibling origin',
  );
  assert.equal(
    (await check({ Cookie: admin.cookie(), 'X-Midaan-Backup': '0' })).status,
    403,
    'Explicit header required',
  );
  assert.equal(
    (await check({ Cookie: admin.cookie() }, { password: appPass, recoveryCode: 'short' })).status,
    400,
  );
  assert.equal(
    (await check({ Cookie: admin.cookie() }, { password: 'wrong-password', recoveryCode: testKey }))
      .status,
    401,
  );
  const { chromium } = await import('playwright-core');
  const { default: lambda } = await import('@sparticuz/chromium');
  const browser = await chromium.launch({
    executablePath: process.env.MIDAAN_BROWSER || (await lambda.executablePath()),
    headless: true,
    args: [...lambda.args, '--no-sandbox', '--disable-dev-shm-usage'],
  });
  let key = '',
    encrypted = join(temporary, 'app-backup.dump.gpg');
  try {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      acceptDownloads: true,
      isMobile: true,
      hasTouch: true,
    });
    await page.goto(new URL('/', api).href);
    await page.getByRole('textbox', { name: 'نام کاربری', exact: true }).fill('admin');
    await page.getByLabel('رمز عبور', { exact: true }).fill(appPass);
    await page.getByRole('button', { name: 'ورود به میز کار', exact: true }).tap();
    await page.locator('#onboarding-owner-entry').tap();
    await page.getByRole('button', { name: 'پشتیبان‌گیری', exact: true }).tap();
    await page.getByRole('heading', { name: 'پشتیبان‌گیری از پایگاه داده' }).waitFor();
    assert.equal(await page.getByLabel('حجرهٔ مورد مدیریت').count(), 0);
    await page.getByRole('button', { name: 'آماده‌سازی پشتیبان' }).tap();
    key = await page.locator('#backup-key').inputValue();
    assert.match(key, /^[a-f0-9]{6}(?:-[a-f0-9]{6}){7}$/);
    assert.notEqual(key, testKey);
    const submit = page.getByRole('button', { name: 'دانلود فایل رمزدار' });
    assert.equal(await submit.isEnabled(), false);
    await page.getByLabel('کد بازیابی را ذخیره کردم').check();
    await page.getByLabel('۲. رمز ورود سازنده').fill(appPass);
    const response = page.waitForResponse((r) => r.url() === exportUrl);
    const sent = page.waitForEvent('download');
    await submit.tap();
    const result = await response;
    assert.equal(result.status(), 200);
    assert.match(result.headers()['cache-control'], /no-store/);
    const file = await sent;
    assert.match(file.suggestedFilename(), /^hojrehban-.*[.]dump[.]gpg$/);
    await file.saveAs(encrypted);
    const archive = await readFile(encrypted);
    assert.equal(archive.length, Number(result.headers()['content-length']));
    assert.notEqual(archive.subarray(0, 5).toString(), 'PGDMP');
    await page.getByRole('status').filter({ hasText: 'فایل به مرورگر تحویل داده شد' }).waitFor();
    assert.equal(await page.locator('#backup-key').count(), 0);
    assert.equal(
      (await check({ Cookie: admin.cookie() })).status,
      409,
      'Repeated exports are throttled',
    );
  } finally {
    await browser.close();
  }
  const gpgHome = await mkdtemp(join(temporary, 'gpg-'));
  const decrypt = (pass, output) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        'gpg',
        [
          '--no-options',
          '--no-autostart',
          '--homedir',
          gpgHome,
          '--batch',
          '--no-symkey-cache',
          '--pinentry-mode',
          'loopback',
          '--passphrase-fd',
          '0',
          '--output',
          output,
          '--decrypt',
          encrypted,
        ],
        { stdio: ['pipe', 'ignore', 'ignore'] },
      );
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
      child.stdin.end(pass + '\n');
    });
  assert.notEqual(
    await decrypt(testKey, join(temporary, 'wrong.dump')),
    0,
    'Wrong key must not decrypt',
  );
  assert.equal(await decrypt(key, dump), 0, 'Browser download must decrypt');
  assert.equal((await readFile(dump)).subarray(0, 5).toString(), 'PGDMP');
  console.log(
    'Owner backup: browser downloaded encrypted full database; manager/member, bad password, cross-origin and repeat denied.',
  );
}

function session(url, originalCookie = '', originalContext = '') {
  let cookie = originalCookie,
    context = originalContext;
  const call = async (path, body, idem) => {
    const response = await fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(context ? { 'X-Midaan-Context': context } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(idem ? { 'Idempotency-Key': idem } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const token = response.headers.get('set-cookie');
    if (token) cookie = token.split(';')[0];
    return { status: response.status, data: await response.json(), cookieHeader: token };
  };
  async function checked(path, expect, body, key) {
    const res = await call(path, body, key);
    assert.equal(res.status, expect, path + ': ' + JSON.stringify(res.data));
    return res.data;
  }
  return {
    call,
    cookie: () => cookie,
    context: () => context,
    get: (path) => checked(path, 200),
    post: (path, b) => checked(path, 201, b),
    op: (op, b, key = randomUUID()) => checked('op/' + op, 201, b, key),
    async choose(org, year) {
      await checked('context/organization', 201, { id: org });
      context = '';
      const fresh = await checked('context/year', 201, { id: year });
      context = fresh.contextToken;
    },
  };
}
const minus = (iso, delta) =>
  new Date(Date.parse(iso + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
async function fixture(s, tag, price) {
  const image =
    'data:image/jpeg;base64,' +
    (await readFile(new URL('../test/fixtures/chamber-photo.jpg', import.meta.url))).toString(
      'base64',
    );
  const org = (
    await s.post('organizations', {
      name: 'حجرهٔ تمرینی ' + tag,
      hallNumber: '۰۲',
      boothNumber: tag,
      address: 'آدرس نمونه ' + tag,
      phones: [{ label: 'دفتر ' + tag, number: '۰۲۱۰۰۰۰۰۰۰۰' }],
      image,
    })
  ).id;
  await s.choose(org, null);
  const now = (await s.get('data/fiscalStatus'))[0].today;
  const y = (
    await s.op('fiscalCreate', {
      name: 'سال آزمایشی ' + tag,
      starts: minus(now, -10),
      ends: minus(now, 45),
    })
  ).id;
  await s.op('fiscalActivate', { year: y });
  await s.choose(org, String(y));
  const product = (await s.op('product', { code: 'PRODUCE', name: 'کالای حجرهٔ ' + tag })).id;
  const buyer = (await s.op('party', { name: 'خریدار ' + tag })).id,
    owner = (await s.op('party', { name: 'صاحب‌بار ' + tag })).id;
  const bank = (await s.op('bankAccountCreate', { code: 'BANK', label: 'بانک ' + tag })).id;
  const lot = (await s.op('lot', { kind: 'consignment', product, owner, grams: 12000 })).id;
  await s.op('open', { opening: 10000 });
  const saleBody = {
    buyer,
    bankAccount: bank,
    bankReceived: price,
    lines: [{ lot, grams: 6000, price }],
  };
  const saleKey = randomUUID(),
    sale = await s.op('sale', saleBody, saleKey);
  const note = await s.get('settlement-preview?owner=' + owner + '&lot=' + lot + '&rateBp=800');
  const settlement = (
    await s.op('settle', { owner, lot, rateBp: 800, previewKey: note.previewKey })
  ).id;
  await s.op('close', { counted: 10000 });
  return {
    org,
    y: String(y),
    buyer,
    owner,
    product,
    settlement,
    lot,
    sale,
    saleBody,
    saleKey,
    price,
  };
}
async function profile(s, fixture) {
  await s.choose(fixture.org, fixture.y);
  return {
    chamber: (await s.get('owner/organizations/' + fixture.org)).organization.profile,
    lots: await s.get('data/lots'),
    balances: await s.get('data/balances'),
    banks: await s.get('data/bankAccounts'),
    sale: await s.get('invoice/' + fixture.sale.id),
    settlement: await s.get('settlement/' + fixture.settlement),
    fiscal: await s.get('data/fiscalStatus'),
  };
}
async function snapshot(uri) {
  const client = new pg.Client({ connectionString: uri });
  await client.connect();
  try {
    const organizations = (
      await client.query(
        'SELECT id,name,schema_name,profile,profile_revision FROM midaan_identity.organization ORDER BY id',
      )
    ).rows;
    const membership = (
      await client.query(
        'SELECT org_id,account_id,role,local_actor FROM midaan_identity.member ORDER BY org_id,account_id',
      )
    ).rows;
    const identities = (
      await client.query(
        'SELECT id,username,active,platform_admin FROM midaan_identity.account ORDER BY id',
      )
    ).rows;
    const all = { organizations, membership, identities, schemas: [] };
    for (const row of organizations) {
      assert.match(row.schema_name, /^(public|midaan_org_[a-f0-9]{32})$/);
      const schema = '"' + row.schema_name + '"';
      const tables = [
        'app_user',
        'schema_migration',
        'fiscal_year',
        'party',
        'product',
        'lot',
        'stock_move',
        'invoice',
        'invoice_line',
        'settlement',
        'settlement_line',
        'journal',
        'journal_line',
        'request_log',
        'bank_account',
      ];
      const counts = {};
      for (const name of tables)
        counts[name] = (
          await client.query('SELECT count(*)::text AS n FROM ' + schema + '.' + name)
        ).rows[0].n;
      const applied = (
        await client.query(
          'SELECT name,checksum FROM ' + schema + '.schema_migration ORDER BY name',
        )
      ).rows;
      const check = (
        await client.query(
          'SELECT count(*)::text AS n FROM (SELECT journal_id FROM ' +
            schema +
            '.journal_line GROUP BY journal_id HAVING sum(debit)<>sum(credit)) bad',
        )
      ).rows[0].n;
      const stock = (
        await client.query(
          'SELECT count(*)::text AS n FROM ' +
            schema +
            '.lot l WHERE l.remaining_g<>COALESCE((SELECT sum(s.delta_g) FROM ' +
            schema +
            '.stock_move s WHERE s.lot_id=l.id),0)',
        )
      ).rows[0].n;
      assert.equal(check, '0');
      assert.equal(stock, '0');
      all.schemas.push({ schema: row.schema_name, counts, applied });
    }
    return all;
  } finally {
    await client.end();
  }
}

try {
  const source = await cluster('source'),
    dest = await cluster('destination');
  const sourceApi = await launch(source);
  if (pilot && process.env.MIDAAN_PILOT_BROWSER === '1') await checkPilotBrowser(sourceApi);
  const admin = session(sourceApi);
  await admin.post('login', { username: 'admin', password: appPass });
  const member = session(sourceApi),
    sellerName = 'seller_restore';
  if (pilot) {
    assert.equal((await admin.get('health')).mode, 'pilot');
    assert.match(
      (await admin.call('login', { username: 'admin', password: appPass })).cookieHeader,
      /; Secure/i,
    );
    assert.equal(
      (await member.call('register', { username: sellerName, password: appPass })).status,
      403,
    );
    await admin.choose('local', null);
    assert.equal(
      (
        await admin.call(
          'op/lot',
          { product: 1, owner: 1, kind: 'consignment', grams: 1000 },
          randomUUID(),
        )
      ).status,
      403,
    );
  } else await member.post('register', { username: sellerName, password: appPass });
  const a = await fixture(admin, 'الف', 100000);
  if (pilot) {
    await admin.op('user', { username: sellerName, password: appPass, role: 'seller' });
    await member.post('login', { username: sellerName, password: appPass });
  } else await admin.post('organizations/members', { username: sellerName, role: 'seller' });
  const b = await fixture(admin, 'ب', 250000);
  assert.equal(a.lot, b.lot, 'The fixture must exercise colliding local IDs across tenants.');
  await admin.choose(a.org, a.y);
  await admin.op('open', { opening: 0 });
  const creditA = (
    await admin.op('sale', { buyer: a.buyer, lines: [{ lot: a.lot, grams: 1000, price: 2000 }] })
  ).id;
  const creditB = (
    await admin.op('sale', { buyer: a.buyer, lines: [{ lot: a.lot, grams: 1000, price: 3000 }] })
  ).id;
  assert.equal((await admin.get('invoice/' + creditB)).prior_receivable, '502000');
  await admin.op('close', { counted: 0 });
  const expected = [await profile(admin, a), await profile(admin, b)];
  assert.notDeepEqual(expected[0].banks, expected[1].banks);
  assert.notDeepEqual(expected[0].settlement, expected[1].settlement);
  await member.choose(a.org, a.y);
  const oldMember = { cookie: member.cookie(), context: member.context() };
  if (appExport) {
    await admin.post('owner/accounts', { username: 'manager_restore', password: appPass });
    await admin.post('owner/organizations/' + a.org + '/members', {
      username: 'manager_restore',
      role: 'admin',
    });
  }
  const expectedDb = await snapshot(source);
  const dump = join(temporary, 'sample.dump');
  // Credentials stay in the local environment, not process arguments.
  const pgAccess = (uri) => {
    const u = new URL(uri);
    return {
      ...toolEnv,
      PGHOST: u.hostname,
      PGPORT: u.port,
      PGUSER: dbUser,
      PGPASSWORD: dbPass,
      PGDATABASE: dbName,
    };
  };
  const begin = performance.now();
  if (appExport) await exportInBrowser(sourceApi, member, admin, dump);
  else
    await runFile(
      pgPath('pg_dump'),
      [
        '-Fc',
        '--no-owner',
        '--no-privileges',
        '--exclude-table-data=midaan_identity.session',
        '--exclude-table-data=*.session_token',
        '--file',
        dump,
      ],
      { env: pgAccess(source), timeout: 90000, maxBuffer: 1024 * 1024 },
    );
  const archived = await stat(dump);
  assert(archived.size > 0);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(dump)) digest.update(chunk);
  assert.match(digest.digest('hex'), /^[a-f0-9]{64}$/);
  const dumped = performance.now();
  await runFile(
    pgPath('pg_restore'),
    [
      '--exit-on-error',
      '--single-transaction',
      '--no-owner',
      '--no-privileges',
      '--dbname',
      dbName,
      dump,
    ],
    { env: pgAccess(dest), timeout: 90000, maxBuffer: 1024 * 1024 },
  );
  const restored = performance.now();
  assert.deepEqual(
    await snapshot(dest),
    expectedDb,
    'Logical restore must preserve identities, schemas, migration checksums, and row counts.',
  );
  const destApi = await launch(dest);
  const stale = session(destApi, oldMember.cookie, oldMember.context);
  assert.equal(
    (await stale.call('me')).status,
    401,
    'Excluded session rows must force fresh login.',
  );
  const newAdmin = session(destApi);
  await newAdmin.post('login', { username: 'admin', password: appPass });
  assert.deepEqual(await profile(newAdmin, a), expected[0]);
  assert.deepEqual(await profile(newAdmin, b), expected[1]);
  const newSeller = session(destApi);
  await newSeller.post('login', { username: sellerName, password: appPass });
  await newSeller.choose(a.org, a.y);
  assert((await newSeller.get('data/lots')).every((x) => x.product === 'کالای حجرهٔ الف'));
  assert(
    [400, 401, 403, 404].includes(
      (await newSeller.call('context/organization', { id: b.org })).status,
    ),
  );
  await newAdmin.choose(a.org, a.y);
  assert.equal((await newAdmin.get('invoice/' + creditA)).prior_receivable, '500000');
  assert.equal((await newAdmin.get('invoice/' + creditB)).prior_receivable, '502000');
  const beforeReplay = (await newAdmin.get('data/invoices')).length;
  assert.deepEqual(await newAdmin.op('sale', a.saleBody, a.saleKey), a.sale);
  assert.equal((await newAdmin.get('data/invoices')).length, beforeReplay);
  await newAdmin.op('open', { opening: 0 });
  const next = await newAdmin.op('sale', {
    buyer: a.buyer,
    lines: [{ lot: a.lot, grams: 1000, price: a.price }],
  });
  assert(BigInt(next.id) > BigInt(a.sale.id), 'Invoice sequence must advance after restoration.');
  assert.equal((await newAdmin.get('data/lots')).find((x) => x.id === a.lot).remaining_g, '3000');
  console.log(
    'Backup recovery passed: two isolated organizations, stock, owner settlement, bank balances, session exclusion, credit snapshots and idempotent replay.',
  );
  console.log(
    'Synthetic archive ' +
      archived.size +
      ' bytes; export ' +
      Math.round(dumped - begin) +
      ' ms; restore ' +
      Math.round(restored - dumped) +
      ' ms (not a production recovery target).',
  );
} finally {
  for (const child of apps)
    if (child.exitCode === null) {
      child.kill();
      await Promise.race([new Promise((r) => child.once('exit', r)), wait(2000)]);
    }
  for (const dir of servers.reverse())
    await run('pg_ctl', ['-D', dir, '-m', 'fast', '-w', 'stop']).catch(() => {});
  await rm(temporary, { recursive: true, force: true });
}
