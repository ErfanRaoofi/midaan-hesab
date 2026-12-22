import test from 'node:test';
import assert from 'node:assert/strict';
const base = process.env.MIDAAN_TEST_URL;
test(
  'HTTP landing, canonical app deep links, static media and API isolation',
  { skip: !base },
  async () => {
    const get = (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options });
    const landing = await get('/');
    assert.equal(landing.status, 200);
    assert.match(landing.headers.get('content-security-policy'), /script-src|default-src 'self'/);
    assert.match(await landing.text(), /href="\/app\/login"/);
    for (const [from, to] of [
      ['/landing.html', '/'],
      ['/index.html', '/app/'],
      ['/app', '/app/'],
      ['/login?from=old', '/app/login?from=old'],
      ['/invoices', '/app/invoices'],
    ]) {
      const response = await get(from);
      assert.equal(response.status, 308, from);
      assert.equal(response.headers.get('location'), to);
    }
    for (const path of ['/app/', '/app/login', '/app/invoices', '/app/owner', '/app/years']) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.match(html, /<base href="\/app\/"\s*\/?>/);
      assert.match(html, /<midaan-app>/);
      assert.doesNotMatch(html, /data-midaan-demo|training-banner/);
    }
    for (const path of [
      '/landing.css',
      '/landing-navigation.js',
      '/brand/arch-compact.svg',
      '/app/brand/arch-compact.svg',
      '/app/fonts/yekan-bakh/YekanBakhFaNum-Regular.woff2',
    ]) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      assert.doesNotMatch(response.headers.get('content-type'), /text\/html/);
    }
    for (const path of [
      '/api/unknown',
      '/app/not-a-route',
      '/not-a-route',
      '/app/api/health',
      '/app/not-found.js',
    ]) {
      const response = await get(path);
      assert.equal(response.status, 404, path);
      assert.doesNotMatch(await response.text(), /<midaan-app>/);
    }
    const health = await get('/api/health');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'ok');
    const unauth = await get('/api/data/invoices');
    assert.equal(unauth.status, 401);
    const rejected = await get('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: '{}',
    });
    assert.equal(rejected.status, 403);
  },
);
