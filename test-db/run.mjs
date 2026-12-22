import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { mkdtemp, appendFile, rm } from 'node:fs/promises';
const parent = await mkdtemp('/tmp/midaan-integration-');
const datadir = parent + '/pg';
const db = new EmbeddedPostgres({
  databaseDir: datadir,
  user: 'midaan',
  password: 'Test-db-only-pass',
  port: 55329,
  persistent: true,
  onLog: () => {},
  onError: console.error,
});
const password = 'Test-only-1234';
const services = [];
async function launch(database, port, extra = {}) {
  const dbURL = 'postgresql://midaan:Test-db-only-pass@127.0.0.1:55329/' + database;
  const appURL = 'http://127.0.0.1:' + port;
  const env = {
    ...process.env,
    ...extra,
    DATABASE_URL: dbURL,
    INIT_ADMIN_PASSWORD: password,
    PORT: String(port),
    MIDAAN_TEST_URL: appURL,
    MIDAAN_TEST_DATABASE_URL: dbURL,
    MIDAAN_TEST_PASSWORD: password,
  };
  await db.createDatabase(database);
  const server = spawn(process.execPath, ['dist/api/main.js'], { env, stdio: 'inherit' });
  services.push(server);
  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 150));
    try {
      if ((await fetch(appURL + '/api/health')).ok) return env;
    } catch {}
  }
  throw Error('health check failed for ' + database);
}
async function run(args, env) {
  const sub = spawn(process.execPath, args, { env, stdio: 'inherit' });
  const result = await new Promise((r) => sub.once('close', r));
  if (result !== 0) {
    process.exitCode = Number(result) || 1;
    return false;
  }
  return true;
}
try {
  await db.initialise();
  await appendFile(datadir + '/postgresql.conf', "\nunix_socket_directories = ''\n");
  await db.start();
  const env = await launch('midaan', 55880);
  console.log('API and PostgreSQL running');
  if (await run(['--test', 'test/core.test.mjs', 'test/integration.test.mjs', 'test/web-routing.integration.test.mjs'], env)) {
    // Share neither fixture data nor the real per-client authentication limiter with another suite.
    const ownerEnv = await launch('midaan_organizations', 55881);
    if (await run(['--test', 'test/organizations.integration.test.mjs'], ownerEnv)) {
      const releaseEnv=await launch('midaan_releases',55882,{MIDAAN_PILOT:'1',COOKIE_SECURE:'1',
        MIDAAN_RELEASE_TEST_URL:'http://127.0.0.1:55882'});
      if(await run(['--test','test/release-history.integration.test.mjs'],releaseEnv) &&
         process.env.MIDAAN_ONLY_DB_TEST !== '1')
        if(await run(['test-db/release-history-browser.mjs'], releaseEnv)) {
          const landingEnv=await launch('midaan_landing',55883);
          if(await run(['test-db/landing-browser.mjs'],landingEnv)) await run(['test-db/browser.mjs'], env);
        }
    }
  }
} finally {
  for (const service of services) service.kill();
  await db.stop().catch(() => {});
  await rm(parent, { recursive: true, force: true });
}
