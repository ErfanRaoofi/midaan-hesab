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
const dbURL = 'postgresql://midaan:Test-db-only-pass@127.0.0.1:55329/midaan';
const appURL = 'http://127.0.0.1:55880',
  password = 'Test-only-1234';
const env = {
  ...process.env,
  DATABASE_URL: dbURL,
  INIT_ADMIN_PASSWORD: password,
  PORT: '55880',
  MIDAAN_TEST_URL: appURL,
  MIDAAN_TEST_DATABASE_URL: dbURL,
  MIDAAN_TEST_PASSWORD: password,
};
let serve;
try {
  await db.initialise();
  await appendFile(datadir + '/postgresql.conf', "\nunix_socket_directories = ''\n");
  await db.start();
  await db.createDatabase('midaan');
  serve = spawn(process.execPath, ['dist/api/main.js'], { env, stdio: 'inherit' });
  let ready = false;
  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 150));
    try {
      if ((await fetch(appURL + '/api/health')).ok) {
        ready = true;
        break;
      }
    } catch {}
  }
  if (!ready) throw Error('health check failed');
  console.log('API and PostgreSQL running');
  for (const command of process.env.MIDAAN_ONLY_DB_TEST === '1' ? ['test'] : ['test', 'browser']) {
    const sub = spawn(
      process.execPath,
      command === 'test'
        ? [
            '--test',
            'test/core.test.mjs',
            'test/integration.test.mjs',
            'test/organizations.integration.test.mjs',
          ]
        : ['test-db/browser.mjs'],
      { env, stdio: 'inherit' },
    );
    const result = await new Promise((r) => sub.once('close', r));
    if (result !== 0) {
      process.exitCode = Number(result) || 1;
      break;
    }
  }
} finally {
  serve?.kill();
  await db.stop().catch(() => {});
  await rm(parent, { recursive: true, force: true });
}
