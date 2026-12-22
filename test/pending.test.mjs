import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function moduleUrl(file, substitute = (x) => x) {
  const text = await readFile(new URL('../web/src/core/' + file, import.meta.url), 'utf8');
  const js = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(substitute(js)).toString('base64');
}
const ledgerUrl = await moduleUrl('pending-ledger.ts');
const { PendingLedger } = await import(ledgerUrl);
const client = await import(
  await moduleUrl('api-client.ts', (s) =>
    s
      .replace("'./pending-ledger'", JSON.stringify(ledgerUrl))
      .replace("'@angular/core'", JSON.stringify(import.meta.resolve('@angular/core'))),
  )
);
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
test('concurrency, duplicate completion, independent keys, stale workspace scope', async () => {
  const l = new PendingLedger();
  const closeOld = l.begin('GET list'),
    close2 = l.begin('GET list'),
    close3 = l.begin('POST note');
  assert.equal(l.count(), 3);
  close2();
  close2();
  assert.equal(l.count('GET list'), 1);
  assert.equal(l.count('POST note'), 1);
  l.reset();
  const closeNew = l.begin('GET list');
  closeOld();
  close3();
  assert.equal(l.count(), 1);
  closeNew();
  await assert.rejects(
    l.run('GET list', async () => {
      throw new Error('test');
    }),
    /test/,
  );
  assert.equal(l.count(), 0);
});
test('client pending spans body decode, preserves scope and idempotency, and clears on failure', async () => {
  const original = globalThis.fetch;
  try {
    client.setRequestScope('old', 'org1');
    const headers = deferred(),
      body = deferred();
    globalThis.fetch = (_, options) => {
      assert.equal(options.headers['X-Midaan-Context'], 'old');
      assert.equal(options.headers['Idempotency-Key'], 'test-key');
      return headers.promise;
    };
    const old = client.api('op/sale', { test: true }, 'test-key');
    assert.equal(client.requestPending('op/sale', 'POST'), true);
    headers.resolve({ ok: true, json: () => body.promise });
    await Promise.resolve();
    assert.equal(client.requestPending('op/sale', 'POST'), true);
    client.setRequestScope('new', 'org2');
    assert.equal(client.requestPending(), false);
    const fresh = deferred();
    globalThis.fetch = (_, options) => {
      assert.equal(options.headers['X-Midaan-Organization'], 'org2');
      return fresh.promise;
    };
    const current = client.api('op/sale', { test: true });
    body.resolve({ old: true });
    await old;
    assert.equal(client.requestPending('op/sale', 'POST'), true);
    fresh.reject(new Error('offline'));
    await assert.rejects(current, (e) => e.status === 0);
    assert.equal(client.requestPending(), false);
    const end = client.beginRequest('owner/backup', 'POST');
    assert.equal(client.requestPending('owner/backup', 'POST'), true);
    end();
    assert.equal(client.requestPending(), false);
  } finally {
    globalThis.fetch = original;
    client.setRequestScope(null, null);
  }
});
