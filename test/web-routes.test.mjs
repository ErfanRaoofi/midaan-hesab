import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { appRoutes, isAppRoute } from '../dist/api/http/web-routes.js';

test('legacy operational routes cover every catalog page and exclude API/static/foreign paths', async () => {
  const catalog = await readFile(new URL('../web/src/catalog/config.ts', import.meta.url), 'utf8');
  const pages = Array.from(catalog.matchAll(/^    id: '([^']+)',/gm), (match) => match[1]);
  assert.deepEqual(
    [...appRoutes].sort(),
    [...pages, 'login', 'organizations', 'years', 'owner', 'archive'].sort(),
  );
  for (const name of pages) assert.equal(isAppRoute(name + '/'), true);
  for (const value of [
    'api',
    'api/health',
    'index.html',
    'login.js',
    '//example.org',
    'unknown',
    '%2Flogin',
  ])
    assert.equal(isAppRoute(value), false);
});
test('build contains a production landing separate from the operational index', async () => {
  const dist = new URL('../dist/web/browser/', import.meta.url);
  const landing = await readFile(new URL('landing.html', dist), 'utf8');
  const app = await readFile(new URL('index.html', dist), 'utf8');
  assert.match(landing, /href="\/app\/login"/);
  assert.match(landing, /href="https:\/\/erfanraoofi.github.io\/midaan-hesab\/landing.html"/);
  assert.doesNotMatch(landing, /<script>/);
  assert.doesNotMatch(landing, /data-midaan-demo|<midaan-app>/);
  assert.match(app, /<base href="\/app\/"\s*\/?>/);
  assert.match(app, /<midaan-app>/);
  assert.doesNotMatch(app, /data-midaan-demo|training-banner/);
});
