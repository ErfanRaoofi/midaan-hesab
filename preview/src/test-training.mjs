import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const root = new URL('../dist/', import.meta.url);
const { makeTraining, demoPassword } = await import(new URL('training.mjs', root));
const migrations = await Promise.all(
  (await readdir(new URL('schema/', root)))
    .sort()
    .map((f) => readFile(new URL('schema/' + f, root), 'utf8')),
);
const t = await makeTraining(migrations);
try {
  const call = async (path, body, status = 200, token = crypto.randomUUID()) => {
    const r = await t.api(
      path,
      body === undefined
        ? undefined
        : { body: JSON.stringify(body), headers: { 'Idempotency-Key': token } },
    );
    const a = await r.json();
    assert.equal(r.status, status, path + ': ' + JSON.stringify(a));
    return a;
  };
  const op = (k, d = {}, status = 201, token) => call('op/' + k, d, status, token);
  const list = (n) => call('data/' + n);
  const seed = t.seed;
  const ns = [
    'parties',
    'products',
    'warehouses',
    'lots',
    'invoices',
    'movements',
    'settlements',
    'shifts',
    'payments',
    'cheques',
    'shipments',
    'journal',
    'balances',
    'adjustments',
    'cashboxes',
    'transfers',
    'days',
    'users',
  ];
  for (const n of ns) assert(Array.isArray(await list(n)), n);
  const dash = (await list('dashboard'))[0];
  assert.equal(dash.gross, '7225000');
  assert.equal(dash.due, '5025000');
  assert.equal(dash.invoices, '1');
  assert.equal(dash.shift_open, true);
  assert.deepEqual(
    dash.trend.map((point) => point.amount),
    ['2600000', '4550000', '3250000', '7800000', '5850000', '7150000', '7225000'],
  );
  assert.equal(dash.trend.at(-1).day, dash.day);
  assert.equal(dash.recent[0].id, String(seed.sale.id));
  assert.equal(dash.recent.length, 4);
  assert.equal(dash.products[0].name, 'سیب قرمز');
  assert.equal(dash.products[0].grams, '276500');
  const p = await op('party', { name: 'خریدار تمرین' });
  const c = await op('product', { code: 'P03', name: 'کیوی' });
  const w = await op('warehouse', { name: 'انبار تست' });
  const l = await op('lot', {
    kind: 'consignment',
    product: c.id,
    owner: seed.owner.id,
    warehouse: w.id,
    grams: 25000,
  });
  await op('loss', { lot: l.id, grams: 1000 });
  const m = await op('move', { lot: l.id, warehouse: 0, grams: 2000 });
  assert.equal(Number((await list('lots')).find((i) => +i.id === +m.id).remaining_g), 2000);
  const b = {
    buyer: p.id,
    received: 0,
    bankReceived: 0,
    lines: [
      {
        lot: l.id,
        grams: 5000,
        price: 200000,
        weightMode: 'gross_tare',
        grossGrams: 5600,
        tareGrams: 600,
      },
    ],
  };
  const key = crypto.randomUUID();
  const sale = await op('sale', b, 201, key);
  assert.deepEqual(await op('sale', b, 201, key), sale);
  await op('sale', { ...b, received: 27 }, 409, key);
  const invoice = await call('invoice/' + sale.id);
  assert.equal(+invoice.total, 1_000_000);
  assert.deepEqual(
    [invoice.lines[0].weight_mode, +invoice.lines[0].gross_g, +invoice.lines[0].tare_g],
    ['gross_tare', 5600, 600],
  );
  await op('sale', { ...b, lines: [{ ...b.lines[0], tareGrams: 500 }] }, 400);
  await op('sale', { ...b, lines: [{ ...b.lines[0], grams: 40000, weightMode: 'net' }] }, 400);
  await op('return', { line: invoice.lines[0].id, grams: 1000 });
  await op('payment', {
    party: p.id,
    kind: 'receive',
    method: 'bank',
    amount: 100000,
    invoice: sale.id,
  });
  assert.equal(+(await list('invoices')).find((x) => +x.id === +sale.id).due, 700000);
  const billDay = (await list('fiscalStatus'))[0].today;
  const previewParams = new URLSearchParams({
    owner: seed.owner.id,
    rateBp: '800',
    charge: '100000',
  });
  const previewResponse = await t.api('settlement-preview', {}, previewParams);
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.gross, 8025000);
  const chosen = preview.rows[0];
  const picked = await (
    await t.api(
      'settlement-preview',
      {},
      new URLSearchParams({ ...Object.fromEntries(previewParams), lineIds: chosen.id }),
    )
  ).json();
  assert.equal(picked.rows.length, 1);
  assert.equal(picked.rows[0].id, chosen.id);
  await op('settle', { owner: seed.owner.id, rateBp: 800, charge: 100000 }, 400);
  await op(
    'settle',
    { owner: seed.owner.id, rateBp: 900, charge: 100000, previewKey: preview.previewKey },
    400,
  );
  const clear = await op('settle', {
    owner: seed.owner.id,
    rateBp: 800,
    charge: 100000,
    previewKey: preview.previewKey,
  });
  const confirmed = await call('settlement/' + clear.id);
  assert.equal(confirmed.net, String(preview.net));
  assert.equal(confirmed.lines[0].amount, chosen.amount);
  assert.equal(+clear.commission, 642000);
  const cheque = await op('cheque', {
    party: p.id,
    ref: 'demo-1',
    amount: 500000,
    due: new Date().toISOString().slice(0, 10),
    direction: 'in',
  });
  await op('chequeEvent', { cheque: cheque.id, state: 'collection' });
  await op('chequeEvent', { cheque: cheque.id, state: 'cleared' });
  const out = await op('cheque', {
    party: seed.owner.id,
    ref: 'demo-2',
    amount: 300000,
    due: new Date().toISOString().slice(0, 10),
    direction: 'out',
    bankName: 'بانک نمونه',
  });
  await op('chequeEvent', { cheque: out.id, state: 'paid' });
  const sent = await op('send', { lot: l.id, partner: p.id, kind: 'consignment', grams: 3000 });
  await op('sentResult', {
    shipment: sent.id,
    sold: 2400,
    returned: 600,
    proceeds: 444000,
    fee: 44000,
  });
  const next = await op('send', { lot: l.id, partner: p.id, kind: 'consignment', grams: 10000 });
  const step1 = await op('sentResult', {
    shipment: next.id,
    sold: 4000,
    returned: 0,
    proceeds: 400000,
    fee: 40000,
    expectedRemainingGrams: 10000,
  });
  assert.deepEqual([step1.remaining_g, step1.state], ['6000', 'open']);
  const step2 = await op('sentResult', {
    shipment: next.id,
    sold: 4000,
    returned: 2000,
    proceeds: 440000,
    fee: 40000,
    expectedRemainingGrams: 6000,
  });
  assert.deepEqual([step2.remaining_g, step2.state], ['0', 'closed']);
  const history = (await list('shipmentResults')).filter((r) => r.shipment_id === next.id);
  assert.deepEqual(
    history.map((x) => [String(x.remaining_g), String(x.net)]),
    [
      ['0', '400000'],
      ['6000', '360000'],
    ],
  );

  const manual = await op('manual', {
    note: 'سند آزمایشی',
    entries: [
      { account: 'cash', side: 'debit', amount: 200000 },
      { account: 'opening', side: 'credit', amount: 200000 },
    ],
  });
  const j = (await list('journal')).find((x) => x.source === 'manual' && +x.ref === +manual.id);
  assert.equal((await call('journal/' + j.id)).length, 2);
  await op('cashbox', { name: 'صندوق سوم' });
  await op('cashTransfer', { from: 0, to: seed.till.id, amount: 250000, note: 'انتقال تست' });
  const truck = {
    waybill: 'WB-۳۱',
    owner: seed.owner.id,
    warehouse: w.id,
    vehicle: 'خودرو تمرین',
    lines: [
      {
        product: c.id,
        kind: 'consignment',
        weightMode: 'gross_tare',
        grossGrams: 3250,
        tareGrams: 750,
      },
      { product: c.id, kind: 'owned', weightMode: 'net', grams: 100000, cost: 5000000 },
    ],
  };
  const manifest = await op('intakeManifest', truck);
  assert.equal(manifest.lot_ids.length, 2);
  const manifestReceipt = await call('intake-manifest/' + manifest.id);
  assert.deepEqual(
    manifestReceipt.lines.map((line) => [line.grams, line.gross_g, line.tare_g]),
    [
      ['2500', '3250', '750'],
      ['100000', null, null],
    ],
  );
  await op('intakeManifest', { ...truck, waybill: 'wb-31' }, 409);
  await op(
    'intakeManifest',
    { ...truck, waybill: 'bad', lines: [{ ...truck.lines[0], grams: 2500 }] },
    400,
  );
  const rule = await op('commissionRuleCreate', {
    owner: seed.owner.id,
    label: 'نسخهٔ امروز',
    effectiveOn: billDay,
    rateBp: 675,
  });
  assert.equal((await list('commissionRules')).find((r) => r.id === rule.id).status, 'active');
  await op(
    'commissionRuleCreate',
    { owner: seed.owner.id, label: 'نسخهٔ تکراری', effectiveOn: billDay, rateBp: 650 },
    409,
  );
  const bill = await op('storageService', {
    ref: 'SERVICE-17',
    lot: manifest.lot_ids[0],
    warehouse: w.id,
    starts: billDay,
    ends: billDay,
    rate: 425000,
    note: 'یک روز نگهداری',
  });
  assert.equal(String(bill.total), '425000');
  const savedBill = await call('storage-service/' + bill.id);
  assert.equal(String(savedBill.total), '425000');
  assert.equal(
    String((await list('lots')).find((row) => String(row.id) === manifest.lot_ids[0]).remaining_g),
    '2500',
    'fee never affects stock',
  );
  await op(
    'storageService',
    {
      ref: 'SERVICE-18',
      lot: manifest.lot_ids[0],
      warehouse: w.id,
      starts: billDay,
      ends: billDay,
      rate: 425000,
      note: 'قبض هم‌پوشان',
    },
    400,
  );
  const lotCount = (await list('lots')).length;
  await op(
    'intakeManifest',
    {
      ...truck,
      waybill: 'reject',
      lines: [truck.lines[0], { ...truck.lines[1], product: 999999 }],
    },
    400,
  );
  assert.equal((await list('lots')).length, lotCount);
  const firstCount = await op('inventoryCount', {
    lot: manifest.lot_ids[0],
    grams: 3100,
    expectedGrams: 2500,
    note: 'شمارش اضافه',
  });
  assert.equal(String(firstCount.difference_g), '600');
  await op(
    'inventoryCount',
    { lot: manifest.lot_ids[0], grams: 2500, expectedGrams: 2500, note: 'نسخهٔ قدیمی' },
    400,
  );
  const shortage = await op('inventoryCount', {
    lot: manifest.lot_ids[0],
    grams: 2700,
    expectedGrams: 3100,
    note: 'شمارش کسری',
  });
  assert.equal(String(shortage.difference_g), '-400');
  const unchanged = await op('inventoryCount', {
    lot: manifest.lot_ids[0],
    grams: 2700,
    note: 'شمارش برابر',
  });
  assert.equal(String(unchanged.difference_g), '0');
  await op(
    'inventoryCount',
    { lot: manifest.lot_ids[1], grams: 101000, note: 'اضافه بدون قیمت' },
    400,
  );
  const ownedLoss = await op('inventoryCount', {
    lot: manifest.lot_ids[1],
    grams: 90000,
    note: 'کسری بار ملکی',
  });
  assert.equal(String(ownedLoss.difference_g), '-10000');
  assert.equal(
    String((await list('lots')).find((l) => String(l.id) === manifest.lot_ids[1]).remaining_g),
    '90000',
  );
  await op('closeDay', { note: 'پایان آزمایشی' }, 400);
  await op('close', { counted: 5950000 });
  await call('logout', {}, 200);
  await call('data/invoices', undefined, 401);
  await call('login', { username: 'demo-seller', password: demoPassword });
  const sellerDash = (await list('dashboard'))[0];
  assert.equal(sellerDash.gross, '0');
  assert.deepEqual(sellerDash.recent, []);
  assert.equal(sellerDash.trend.length, 7);
  assert(sellerDash.trend.every((point) => point.amount === '0'));
  await op('settle', { owner: seed.owner.id, rateBp: 800 }, 403);
  await op('close', { counted: 3250000 });
  await call('login', { username: 'demo-admin', password: demoPassword });
  await op('user', { username: 'tester-d', role: 'warehouse', password: 'demo-testing-123456' });
  await op('closeDay', { note: 'پایان آزمایشی' });
  await op('open', { cashbox: 0, opening: 20 }, 400);
  await call('login', { username: 'tester-d', password: 'demo-testing-123456' });
  await call('data/journal', undefined, 403);
  const warehouseDash = (await list('dashboard'))[0];
  assert.equal(warehouseDash.gross, null);
  assert.equal(warehouseDash.recent, null);
  assert.equal(warehouseDash.trend, null);
  assert(warehouseDash.products.length > 0);
  assert.equal((await list('lots')).length, 6);
  await call('data/fiscalYears', undefined, 403);
  await call('op/fiscalCreate', { name: 'غیرمجاز', starts: '2026-01-01', ends: '2026-12-31' }, 403);
  await call('data/nearDueCheques', undefined, 403);
  await call('login', { username: 'demo-admin', password: demoPassword });
  const start = await list('fiscalStatus');
  const today = start[0].today;
  const dayOffset = (n) =>
    new Date(Date.parse(today + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const fy = await op('fiscalCreate', { name: 'سال آزمایشی', starts: dayOffset(-40), ends: today });
  await op('fiscalCreate', { name: 'هم‌پوشانی', starts: dayOffset(-1), ends: dayOffset(5) }, 400);
  const future = await op('fiscalCreate', {
    name: 'سال بعدی',
    starts: dayOffset(1),
    ends: dayOffset(300),
  });
  await op('fiscalActivate', { year: future.id }, 400);
  await op('fiscalActivate', { year: fy.id });
  assert.equal((await list('fiscalStatus'))[0].usable, true);
  const closePayload = { year: fy.id, reason: 'پایان سال تمرینی' };
  const fiscalKey = crypto.randomUUID();
  assert.equal((await op('fiscalClose', closePayload, 201, fiscalKey)).closed, true);
  assert.equal(
    (await op('fiscalClose', closePayload, 201, fiscalKey)).closed,
    true,
    'retry must not create another close',
  );
  assert.equal((await list('fiscalStatus'))[0].usable, false);
  await op('open', { opening: 0 }, 400);
  const report = await call('fiscal-year/' + fy.id);
  assert(report.period.length > 0);
  const snapshot = report.year.close_snapshot;
  assert.equal(snapshot.through, today);
  assert(snapshot.stock.some((row) => row.product === 'سیب قرمز'));
  assert.equal(
    snapshot.carry.reduce((sum, row) => sum + BigInt(row.debit) - BigInt(row.credit), 0n),
    0n,
  );
  assert.equal(report.events.filter((event) => event.action === 'close').length, 1);
  await op('fiscalReopen', { year: fy.id, reason: 'اصلاح کنترل آخر روز' });
  assert.equal((await list('fiscalStatus'))[0].usable, true);
  await op('open', { opening: 10 });
  await op('fiscalClose', { year: fy.id, reason: 'شیفت باز است' }, 400);
  await op('close', { counted: 10 });
  await op('fiscalClose', { year: fy.id, reason: 'روز هنوز باز است' }, 400);
  await op('closeDay', { note: 'پایان دوبارهٔ روز' });
  await op('fiscalClose', { year: fy.id, reason: 'بستن بعد از بازگشایی' });
  const audited = await call('fiscal-year/' + fy.id);
  assert.deepEqual(
    audited.events.map((x) => x.action),
    ['close', 'reopen', 'close', 'activate', 'create'],
  );
  console.log(
    '18 datasets and valid write workflows, roles, exact posting/idempotency, fiscal locking, snapshots and audited reopening passed in browser database engine.',
  );
} finally {
  await t.close();
}
