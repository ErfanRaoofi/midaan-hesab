import test from 'node:test';
import assert from 'node:assert/strict';
import { n, prorate, total, post, row } from '../dist/api/shared/core.js';
test('exact integer and fraction rounding', () => {
  assert.equal(prorate(165000000, 800, 10000), 13200000);
  assert.equal(prorate(333, 500, 1000), 167);
  assert.throws(() => n(2.2));
  assert.throws(() => n('1e6'));
  assert.throws(() => total([Number.MAX_SAFE_INTEGER, 1]));
});
test('unbalanced postings are rejected before writes', async () => {
  await assert.rejects(
    post({ query: () => assert.fail('unexpected write') }, 1, 'test', 1, [
      row('cash', 100),
      row('sales', -90),
    ]),
    /متوازن/,
  );
});
