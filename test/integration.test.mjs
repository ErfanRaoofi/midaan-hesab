import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
const url = process.env.MIDAAN_TEST_URL;
const secret = process.env.MIDAAN_TEST_PASSWORD;
const db = process.env.MIDAAN_TEST_DATABASE_URL;
const id = () => randomUUID();
function client() {
  let session = '',
    scope = '';
  return async (path, body, key) => {
    const r = await fetch(url + '/api/' + path, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: {
        ...(session ? { Cookie: session } : {}),
        ...(scope ? { 'X-Midaan-Context': scope } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (r.headers.get('Set-Cookie')) session = r.headers.get('Set-Cookie').split(';')[0];
    const data = await r.json();
    if (path === 'context/year' && r.ok) scope = data.contextToken;
    return { status: r.status, data };
  };
}
test(
  'real PostgreSQL, authentication, sale, stock, accounting, idempotency, settlement and roles',
  { skip: !url || !secret || !db },
  async (t) => {
    const pg = new Pool({ connectionString: db });
    t.after(() => pg.end());
    const c = client(),
      alien = client();
    assert.equal((await alien('data/invoices')).status, 401);
    const login = await c('login', { username: 'admin', password: secret });
    assert.equal(login.status, 201, JSON.stringify(login.data));
    const actor = login.data.id;
    assert.equal((await c('context/organization', { id: 'local' })).status, 201);
    assert.equal((await c('context/year', { id: null })).status, 201);
    const op = async (k, b, key = id()) => {
      const r = await c('op/' + k, b, key);
      assert.equal(r.status, 201, k + ': ' + JSON.stringify(r.data));
      return r.data;
    };
    await pg.query('UPDATE shift_state SET closed_at=now() WHERE actor=$1 AND closed_at IS NULL', [
      actor,
    ]);
    const suffix = id().slice(0, 8),
      owner = (await op('party', { name: 'صاحب تست ' + suffix })).id,
      buyer = (await op('party', { name: 'خریدار تست ' + suffix })).id,
      holder = (await op('party', { name: 'بارکن تست ' + suffix })).id;
    const product = (await op('product', { code: 'T-' + suffix, name: 'سیب تست' })).id;
    await op('open', { opening: 0 });
    const lot = (await op('lot', { product, owner, kind: 'consignment', grams: 950000 })).id;
    const body = {
      buyer,
      received: 120000000,
      lines: [
        { lot, grams: 600000, price: 200000 },
        { lot, grams: 250000, price: 180000 },
      ],
    };
    const key = id();
    const first = await op('sale', body, key),
      second = await op('sale', body, key);
    assert.equal(first.id, second.id);
    assert.equal((await c('op/sale', { ...body, received: 1 }, key)).status, 409);
    await op('loss', { lot, grams: 100000 });
    const table = await c('data/lots');
    assert.equal(table.data.find((x) => x.id === lot).remaining_g, '0');
    const receipt = await c('invoice/' + first.id);
    assert.equal(receipt.data.total, '165000000');
    assert.equal(receipt.data.lines.length, 2);
    await op('payment', { party: owner, kind: 'pay', method: 'bank', amount: 20000000 });
    const dayForRule = (await c('data/fiscalStatus')).data[0].today;
    const priorDay = new Date(Date.parse(dayForRule + 'T12:00:00Z') - 86400000)
      .toISOString()
      .slice(0, 10);
    const oldRule = await op('commissionRuleCreate', {
      owner,
      label: 'نسخهٔ قدیمی',
      effectiveOn: priorDay,
      rateBp: 725,
    });
    const rule = await op('commissionRuleCreate', {
      owner,
      label: 'نسخهٔ جاری',
      effectiveOn: dayForRule,
      rateBp: 800,
    });
    const previewUrl = (ruleId, extra = '') =>
      'settlement-preview?owner=' + owner + '&charge=5000000&commissionRule=' + ruleId + extra;
    assert.equal((await c(previewUrl(oldRule.id))).status, 400);
    const part = (await c(previewUrl(rule.id, '&lineIds=' + receipt.data.lines[0].id))).data;
    assert.equal(part.rows.length, 1);
    assert.equal(part.gross, 120000000);
    const preview = await c(previewUrl(rule.id));
    assert.equal(preview.status, 200);
    assert.equal(preview.data.commission, 13200000);
    assert.equal(
      (
        await c(
          'op/settle',
          { owner, commissionRule: rule.id, charge: 5000010, previewKey: preview.data.previewKey },
          id(),
        )
      ).status,
      400,
    );
    const s = await op('settle', {
      owner,
      commissionRule: rule.id,
      charge: 5000000,
      previewKey: preview.data.previewKey,
    });
    assert.equal(String(s.commission_rule_id), rule.id);
    const immutable = (await c('settlement/' + s.id)).data;
    assert.equal(immutable.rule_label, 'نسخهٔ جاری');
    assert.equal(immutable.lines.length, 2);
    assert.equal(s.commission, '13200000');
    assert.equal(s.net, '146800000');
    const balances = (await c('data/balances')).data;
    assert.equal(
      balances.find((x) => x.party_id === owner && x.account === 'payable').balance,
      '-126800000',
    );
    assert.equal(
      balances.find((x) => x.party_id === buyer && x.account === 'receivable').balance,
      '45000000',
    );
    assert.equal(
      (await c('op/sale', { buyer, lines: [{ lot, grams: 1000, price: 200000 }] }, id())).status,
      400,
    );
    const tiny = (await op('lot', { product, owner, kind: 'consignment', grams: 20000 })).id;
    const other = client();
    const seller = 'pos-' + suffix;
    await op('user', { username: seller, password: secret + '-op', role: 'seller' });
    assert.equal(
      (await other('login', { username: seller, password: secret + '-op' })).status,
      201,
    );
    assert.equal((await other('context/organization', { id: 'local' })).status, 201);
    assert.equal((await other('context/year', { id: null })).status, 201);
    const otherBox = (await op('cashbox', { name: 'صندوق ' + suffix })).id;
    assert.equal((await other('op/open', { opening: 0, cashbox: otherBox }, id())).status, 201);
    const twin = { buyer, received: 0, lines: [{ lot: tiny, grams: 20000, price: 50000 }] };
    const concurrent = await Promise.all([c('op/sale', twin, id()), other('op/sale', twin, id())]);
    assert.deepEqual(concurrent.map((x) => x.status).sort(), [201, 400]);
    assert.notEqual((await other('data/balances')).status, 200);
    assert.notEqual(
      (await other('op/user', { username: 'bad', password: secret, role: 'admin' }, id())).status,
      201,
    );
    const q = await op('cheque', {
      party: buyer,
      ref: 'C-' + suffix,
      amount: 5000000,
      due: '2027-01-30',
    });
    assert.equal((await c('op/chequeEvent', { cheque: q.id, state: 'cleared' }, id())).status, 400);
    await op('chequeEvent', { cheque: q.id, state: 'collection' });
    await op('chequeEvent', { cheque: q.id, state: 'cleared' });
    const extra = (await op('lot', { product, owner, kind: 'consignment', grams: 500000 })).id;
    const ship = await op('send', {
      lot: extra,
      partner: holder,
      kind: 'consignment',
      grams: 200000,
    });
    await op('sentResult', {
      shipment: ship.id,
      sold: 150000,
      returned: 50000,
      proceeds: 20000000,
      fee: 2000000,
    });
    const after = (await c('data/lots')).data.find((x) => x.id === extra);
    assert.equal(after.remaining_g, '350000');
    // Two workers reporting against the same snapshot cannot both consume it.
    const countDocuments = async () =>
      (
        await pg.query(
          "SELECT (SELECT count(*) FROM invoice) invoices,(SELECT count(*) FROM journal WHERE source IN ('sale','purchase')) direct",
        )
      ).rows[0];
    const directBefore = await countDocuments();
    const progressiveLot = (await op('lot', { product, owner, kind: 'consignment', grams: 10000 }))
      .id;
    const progressive = await op('send', {
      lot: progressiveLot,
      partner: holder,
      kind: 'consignment',
      grams: 10000,
    });
    const firstPart = {
      shipment: progressive.id,
      sold: 4000,
      returned: 0,
      expectedRemainingGrams: 10000,
      proceeds: 400000,
      fee: 40000,
    };
    const firstKeys = [id(), id()];
    const attempts = await Promise.all(firstKeys.map((k) => c('op/sentResult', firstPart, k)));
    assert.deepEqual(attempts.map((x) => x.status).sort(), [201, 400]);
    const success = attempts.findIndex((r) => r.status === 201),
      partOne = attempts[success].data;
    assert.equal(partOne.remaining_g, '6000');
    assert.equal(partOne.state, 'open');
    assert.deepEqual(await op('sentResult', firstPart, firstKeys[success]), partOne);
    assert.equal(
      (await c('op/sentResult', { ...firstPart, expectedRemainingGrams: 6000, sold: 7000 }, id()))
        .status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/sentResult',
          { ...firstPart, expectedRemainingGrams: 6000, sold: 0, loss: 500, proceeds: 0, fee: 0 },
          id(),
        )
      ).status,
      400,
    );
    assert.notEqual(
      (await other('op/sentResult', { ...firstPart, expectedRemainingGrams: 6000 }, id())).status,
      201,
    );
    const partTwo = await op('sentResult', {
      shipment: progressive.id,
      expectedRemainingGrams: 6000,
      sold: 4000,
      returned: 2000,
      proceeds: 450000,
      fee: 50000,
    });
    assert.equal(partTwo.remaining_g, '0');
    assert.equal(partTwo.state, 'closed');
    assert.equal((await c('op/sentResult', firstPart, id())).status, 400);
    const rows = (await c('data/shipmentResults')).data.filter(
      (row) => String(row.shipment_id) === String(progressive.id),
    );
    assert.deepEqual(
      rows.map((row) => [row.remaining_g, row.net]),
      [
        ['0', '400000'],
        ['6000', '360000'],
      ],
    );
    assert.notEqual((await other('data/shipmentResults')).status, 200);
    const progressed = (await c('data/shipments')).data.find(
      (x) => String(x.id) === String(progressive.id),
    );
    assert.deepEqual(
      [
        progressed.sold_g,
        progressed.returned_g,
        progressed.remaining_g,
        progressed.proceeds,
        progressed.fee,
      ],
      ['8000', '2000', '0', '850000', '90000'],
    );
    const docs = await pg.query(
      `SELECT j.ref, l.account,l.party_id,l.debit,l.credit FROM journal j JOIN journal_line l
  ON l.journal_id=j.id WHERE j.source='shipment_result' AND j.ref=ANY($1::bigint[]) ORDER BY j.ref,l.id`,
      [[partOne.report_id, partTwo.report_id]],
    );
    assert.deepEqual(
      docs.rows.map((x) => [x.account, String(x.party_id), x.debit, x.credit]),
      [
        ['receivable', String(holder), '360000', '0'],
        ['payable', String(owner), '0', '360000'],
        ['receivable', String(holder), '400000', '0'],
        ['payable', String(owner), '0', '400000'],
      ],
    );
    const effects = await pg.query(
      'SELECT reason,delta_g,ref FROM stock_move WHERE lot_id=$1 ORDER BY id',
      [progressiveLot],
    );
    assert.deepEqual(
      effects.rows.map((x) => [x.reason, x.delta_g]),
      [
        ['intake', '10000'],
        ['consignment_out', '-10000'],
        ['consignment_report_back', '2000'],
      ],
    );
    assert.equal(String(effects.rows[2].ref), String(partTwo.report_id));
    // One dispatch covers multiple origins atomically; extending an existing open
    // group does not replace posted rows, change owner, or create a journal.
    const newGroupLot = async (who = owner) =>
      (await op('lot', { product, owner: who, kind: 'consignment', grams: 5000 })).id;
    const groupLotA = await newGroupLot(),
      groupLotB = await newGroupLot(),
      groupLotC = await newGroupLot(),
      wrongOwner = await newGroupLot(holder);
    const groupInput = {
      kind: 'consignment',
      partner: holder,
      vehiclePlate: 'پلاک آزمایشی',
      lines: [
        { lot: groupLotA, grams: 2000 },
        { lot: groupLotB, grams: 3000 },
      ],
    };
    const stockNow = async () =>
      Object.fromEntries(
        (
          await pg.query('SELECT id,remaining_g FROM lot WHERE id=ANY($1::bigint[])', [
            [groupLotA, groupLotB, groupLotC],
          ])
        ).rows.map((r) => [r.id, r.remaining_g]),
      );
    const beforeGroupJournals = (await pg.query('SELECT count(*) n FROM journal')).rows[0].n;
    const beforeGroupStock = await stockNow();
    assert.equal(
      (
        await c(
          'op/send',
          { ...groupInput, lines: [groupInput.lines[0], { lot: groupLotB, grams: 9000 }] },
          id(),
        )
      ).status,
      400,
    );
    assert.deepEqual(await stockNow(), beforeGroupStock);
    assert.equal((await other('op/send', groupInput, id())).status, 400);
    const groupKey = id();
    const group = await op('send', groupInput, groupKey);
    assert.deepEqual(await op('send', groupInput, groupKey), group);
    assert.equal(group.shipment_ids.length, 2);
    assert.equal(
      (await c('op/send', { group: group.id, lines: [{ lot: wrongOwner, grams: 1000 }] }, id()))
        .status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/send',
          { group: group.shipment_ids[1], lines: [{ lot: groupLotC, grams: 1000 }] },
          id(),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/send',
          { group: group.id, partner: buyer, lines: [{ lot: groupLotC, grams: 1000 }] },
          id(),
        )
      ).status,
      400,
    );
    const composed = await op('send', {
      group: group.id,
      lines: [{ lot: groupLotC, grams: 1000 }],
    });
    assert.equal(String(composed.id), String(group.id));
    assert.deepEqual(await stockNow(), {
      [groupLotA]: '3000',
      [groupLotB]: '2000',
      [groupLotC]: '4000',
    });
    assert.equal((await pg.query('SELECT count(*) n FROM journal')).rows[0].n, beforeGroupJournals);
    const readGroup = async () =>
      (await c('data/shipments')).data.filter((row) => String(row.group_no) === String(group.id));
    assert.deepEqual(
      (await readGroup()).map((row) => [row.remaining_g, row.group_open, row.vehicle_plate]),
      [
        ['2000', true, 'پلاک آزمایشی'],
        ['3000', true, 'پلاک آزمایشی'],
        ['1000', true, 'پلاک آزمایشی'],
      ],
    );
    for (const [shipment, grams] of [...group.shipment_ids, ...composed.shipment_ids].map(
      (x, i) => [x, [2000, 3000, 1000][i]],
    ))
      await op('sentResult', {
        shipment,
        expectedRemainingGrams: grams,
        sold: 0,
        returned: grams,
        proceeds: 0,
      });
    assert.deepEqual(await stockNow(), beforeGroupStock);
    assert((await readGroup()).every((row) => row.group_open === false));
    assert.equal(
      (await c('op/send', { group: group.id, lines: [{ lot: groupLotC, grams: 1000 }] }, id()))
        .status,
      400,
    );

    // If the last existing row closes at the same time as an append, the root
    // lock must make the outcome equivalent to appending before or after closure.
    const raceRoot = await op('send', {
      lot: groupLotA,
      partner: holder,
      kind: 'consignment',
      grams: 1000,
    });
    const [lastResult, extension] = await Promise.all([
      c(
        'op/sentResult',
        {
          shipment: raceRoot.id,
          expectedRemainingGrams: 1000,
          sold: 0,
          returned: 1000,
          proceeds: 0,
        },
        id(),
      ),
      c('op/send', { group: raceRoot.id, lines: [{ lot: groupLotB, grams: 1000 }] }, id()),
    ]);
    assert.equal(lastResult.status, 201);
    assert([201, 400].includes(extension.status));
    const raced = (await c('data/shipments')).data.filter(
      (row) => String(row.group_no) === String(raceRoot.id),
    );
    if (extension.status === 201) {
      assert.equal(raced.length, 2);
      assert(raced.every((row) => row.group_open === true));
      assert.equal((await stockNow())[groupLotB], '4000');
      await op('sentResult', {
        shipment: extension.data.shipment_ids[0],
        expectedRemainingGrams: 1000,
        sold: 0,
        returned: 1000,
        proceeds: 0,
      });
    } else {
      assert.equal(raced.length, 1);
      assert.equal(raced[0].group_open, false);
    }
    assert.deepEqual(await stockNow(), beforeGroupStock);

    const lossLot = (await op('lot', { product, owner, kind: 'consignment', grams: 1000 })).id;
    const lossShipment = await op('send', {
      lot: lossLot,
      partner: holder,
      kind: 'consignment',
      grams: 1000,
    });
    const lost = await op('sentResult', {
      shipment: lossShipment.id,
      expectedRemainingGrams: 1000,
      sold: 0,
      returned: 0,
      loss: 1000,
      proceeds: 0,
      note: 'آسیب در راه',
    });
    assert.equal(lost.state, 'closed');
    assert.equal(
      (
        await pg.query("SELECT 1 FROM journal WHERE source='shipment_result' AND ref=$1", [
          lost.report_id,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (await pg.query('SELECT count(*) n FROM stock_move WHERE lot_id=$1', [lossLot])).rows[0].n,
      '2',
    );
    assert.deepEqual(await countDocuments(), directBefore);

    // Direct cash and credit purchases ship together, but retain each seller and basis.
    const buy = {
      kind: 'consignment',
      partner: holder,
      warehouse: 0,
      vehiclePlate: 'بار مستقیم',
      purchaseLines: [
        { seller: owner, product, grams: 3000, price: 1001, mode: 'cash' },
        { seller: buyer, product, grams: 2000, price: 4000, mode: 'credit' },
      ],
    };
    const stockBeforeBuy = (await pg.query('SELECT count(*) n FROM lot')).rows[0].n;
    const paymentBefore = (
      await pg.query("SELECT count(*) n FROM payment WHERE method='cash' AND kind='pay'")
    ).rows[0].n;
    const invoiceBefore = (await pg.query('SELECT count(*) n FROM invoice')).rows[0].n;
    assert.equal(
      (
        await c(
          'op/send',
          {
            ...buy,
            purchaseLines: [buy.purchaseLines[0], { ...buy.purchaseLines[1], product: 999999999 }],
          },
          id(),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/send',
          { ...buy, purchaseLines: [{ ...buy.purchaseLines[0], price: 1e12 }] },
          id(),
        )
      ).status,
      400,
    );
    assert.equal((await pg.query('SELECT count(*) n FROM lot')).rows[0].n, stockBeforeBuy);
    const dock = client(),
      dockName = 'dock-' + suffix;
    await op('user', { username: dockName, password: secret + '-dock', role: 'warehouse' });
    assert.equal(
      (await dock('login', { username: dockName, password: secret + '-dock' })).status,
      201,
    );
    assert.equal((await dock('context/organization', { id: 'local' })).status, 201);
    assert.equal((await dock('context/year', { id: null })).status, 201);
    assert.equal((await dock('op/send', buy, id())).status, 400);
    const buyKey = id(),
      direct = await op('send', buy, buyKey);
    assert.deepEqual(await op('send', buy, buyKey), direct);
    const sent = (await c('data/shipments')).data.filter(
      (row) => String(row.group_no) === String(direct.id),
    );
    assert.deepEqual(
      sent.map((row) => [row.purchase_type, row.direct_cost, row.remaining_g]),
      [
        ['خرید مستقیم', '3003', '3000'],
        ['خرید مستقیم', '8000', '2000'],
      ],
    );
    assert.equal(
      (await pg.query("SELECT count(*) n FROM payment WHERE method='cash' AND kind='pay'")).rows[0]
        .n,
      String(+paymentBefore + 1),
    );
    assert.equal(
      (
        await pg.query(
          'SELECT amount FROM payment WHERE method=$1 AND kind=$2 ORDER BY id DESC LIMIT 1',
          ['cash', 'pay'],
        )
      ).rows[0].amount,
      '3003',
    );
    assert.equal(
      (await c('op/send', { group: direct.id, lines: [{ lot: groupLotC, grams: 1000 }] }, id()))
        .status,
      400,
    );
    assert.equal(
      (await pg.query('SELECT remaining_g FROM lot WHERE id=$1', [sent[0].lot_id])).rows[0]
        .remaining_g,
      '0',
    );
    const reportKey = id(),
      directInput = {
        shipment: sent[0].id,
        expectedRemainingGrams: 3000,
        sold: 1000,
        returned: 1000,
        loss: 1000,
        proceeds: 9000,
        fee: 500,
        note: 'افت حمل آزمایشی',
      };
    const directReport = await op('sentResult', directInput, reportKey);
    assert.deepEqual(await op('sentResult', directInput, reportKey), directReport);
    const reportRow = (await c('data/shipmentResults')).data.find(
      (r) => String(r.id) === String(directReport.report_id),
    );
    assert.deepEqual(
      [
        reportRow.sold_cost,
        reportRow.loss_cost,
        reportRow.returned_cost,
        reportRow.purchase_result,
      ],
      ['1001', '1001', '1001', '6498'],
    );
    assert.deepEqual(
      (
        await pg.query('SELECT cost,remaining_g,kind FROM lot WHERE parent_lot_id=$1', [
          sent[0].lot_id,
        ])
      ).rows,
      [{ cost: '1001', remaining_g: '1000', kind: 'owned' }],
    );
    const directJournal = (
      await pg.query(
        "SELECT l.account,l.debit,l.credit FROM journal_line l JOIN journal j ON j.id=l.journal_id WHERE j.source='shipment_result' AND j.ref=$1 ORDER BY l.id",
        [directReport.report_id],
      )
    ).rows;
    assert.deepEqual(
      directJournal.map((r) => [r.account, r.debit, r.credit]),
      [
        ['receivable', '8500', '0'],
        ['sales', '0', '9000'],
        ['expense', '500', '0'],
        ['cogs', '1001', '0'],
        ['loss', '1001', '0'],
        ['inventory', '0', '2002'],
      ],
    );
    const dockShipment = (await dock('data/shipments')).data.find(
      (r) => String(r.id) === String(sent[0].id),
    );
    assert.equal(dockShipment.direct_cost, null);
    assert.equal(dockShipment.proceeds, null);
    assert.notEqual((await dock('data/shipmentResults')).status, 200);
    assert.equal((await pg.query('SELECT count(*) n FROM invoice')).rows[0].n, invoiceBefore);

    const balance = await pg.query(
      'SELECT journal_id FROM journal_line GROUP BY journal_id HAVING sum(debit)<>sum(credit)',
    );
    assert.equal(balance.rowCount, 0);
    const moved = await pg.query(
      'SELECT l.id FROM lot l LEFT JOIN stock_move m ON m.lot_id=l.id GROUP BY l.id HAVING coalesce(sum(m.delta_g),0)<>l.remaining_g',
    );
    assert.equal(moved.rowCount, 0);
    const line = receipt.data.lines[1].id;
    const fix = await op('return', { line, grams: 25000, note: 'مرجوعی بعد از صافی' });
    assert.equal(fix.refund, 4500000);
    assert.equal(fix.commission, 360000);
    const corrected = (await c('data/invoices')).data.find((x) => x.id === first.id);
    assert.equal(corrected.due, '40500000');
    assert.deepEqual(
      (await c('settlement/' + s.id)).data,
      immutable,
      'returns do not alter saved printed settlement values',
    );
    await op('payment', {
      invoice: first.id,
      party: buyer,
      amount: 5000000,
      kind: 'receive',
      method: 'bank',
    });
    const assigned = (await c('data/invoices')).data.find((x) => x.id === first.id);
    assert.equal(assigned.due, '35500000');
    const issued = await op('cheque', {
      direction: 'out',
      party: owner,
      ref: 'OUT-' + suffix,
      amount: 1000000,
      due: '2027-02-01',
      bankName: 'بانک آزمایشی',
    });
    await op('chequeEvent', { cheque: issued.id, state: 'paid' });
    const w = (await op('warehouse', { name: 'سردخانه ' + suffix })).id;
    const movedPart = await op('move', { lot: extra, warehouse: w, grams: 50000 });
    const afterMove = (await c('data/lots')).data;
    assert.equal(afterMove.find((x) => x.id === extra).remaining_g, '300000');
    assert.equal(afterMove.find((x) => x.id === movedPart.id).parent_lot_id, extra);
    await op('cashTransfer', { from: 0, to: otherBox, amount: 2000000, note: 'انتقال آزمایشی' });
    const closing = await op('close', { counted: 117996997 });
    assert.equal(closing.expected, '117996997');
    const finishOther = await other('op/close', { counted: 2000000 }, id());
    assert.equal(finishOther.status, 201);
    assert.equal(finishOther.data.expected, '2000000');
    const receiptBody = {
      waybill: 'TRUCK-' + suffix,
      owner,
      warehouse: w,
      vehicle: 'آزمایشی',
      lines: [
        {
          product,
          kind: 'consignment',
          weightMode: 'gross_tare',
          grossGrams: 3250,
          tareGrams: 750,
        },
        { product, kind: 'owned', weightMode: 'net', grams: 100000, cost: 5000000 },
      ],
    };
    const receiptKey = id();
    const truck = await op('intakeManifest', receiptBody, receiptKey);
    assert.deepEqual(await op('intakeManifest', receiptBody, receiptKey), truck);
    assert.equal((await c('op/intakeManifest', receiptBody, id())).status, 409);
    const manifest = (await c('intake-manifest/' + truck.id)).data;
    assert.deepEqual(
      manifest.lines.map((row) => String(row.grams)),
      ['2500', '100000'],
    );
    const consReceipt = {
      ...receiptBody,
      waybill: 'CON-TRUCK-' + suffix,
      truckGrossGrams: 6_000_000,
      truckTareGrams: 5_100_000,
      declaredFreight: 125_000,
      lines: receiptBody.lines.slice(0, 1),
    };
    const noMoneyBefore = (await pg.query('SELECT count(*)::text AS count FROM journal')).rows[0]
      .count;
    assert.equal(
      (await c('op/consignmentManifest', { ...consReceipt, lines: receiptBody.lines }, id()))
        .status,
      400,
    );
    assert.equal(
      (await c('op/consignmentManifest', { ...consReceipt, truckTareGrams: null }, id())).status,
      400,
    );
    assert.equal(
      (await c('op/consignmentManifest', { ...consReceipt, truckGrossGrams: 1 }, id())).status,
      400,
    );
    assert.equal(
      (await c('op/consignmentManifest', { ...consReceipt, declaredFreight: -1 }, id())).status,
      400,
    );
    const consTruckKey = id(),
      consTruck = await op('consignmentManifest', consReceipt, consTruckKey);
    assert.deepEqual(await op('consignmentManifest', consReceipt, consTruckKey), consTruck);
    const consSlip = (await c('intake-manifest/' + consTruck.id)).data;
    assert.deepEqual(
      [consSlip.grams, consSlip.truck_net_g, consSlip.declared_freight_rial],
      ['2500', '900000', '125000'],
    );
    assert.equal(
      (await pg.query('SELECT count(*)::text AS count FROM journal')).rows[0].count,
      noMoneyBefore,
    );

    const consignmentLots = await c('data/consignmentLots'),
      fullLots = await c('data/lots');
    assert.equal(consignmentLots.status, 200);
    assert(consignmentLots.data.some((row) => String(row.id) === String(truck.lot_ids[0])));
    assert(consignmentLots.data.every((row) => row.kind === 'consignment'));
    assert(
      fullLots.data.some(
        (row) => String(row.id) === String(truck.lot_ids[1]) && row.kind === 'owned',
      ),
    );

    const surplus = await op('inventoryCount', {
      lot: truck.lot_ids[0],
      grams: 3000,
      note: 'شمارش مثبت',
      expectedGrams: 2500,
    });
    assert.equal(String(surplus.difference_g), '500');
    assert.equal(
      (
        await c(
          'op/inventoryCount',
          { lot: truck.lot_ids[0], grams: 2000, note: 'موجودی قدیمی', expectedGrams: 2500 },
          id(),
        )
      ).status,
      400,
    );
    await op('inventoryCount', { lot: truck.lot_ids[0], grams: 2300, note: 'شمارش منفی' });
    assert.equal(
      (
        await c(
          'op/inventoryCount',
          { lot: truck.lot_ids[1], grams: 101000, note: 'بار ملکی اضافه' },
          id(),
        )
      ).status,
      400,
    );
    await op('inventoryCount', { lot: truck.lot_ids[1], grams: 90000, note: 'کسری بار ملکی' });
    const service = await op('storageService', {
      ref: 'SERV-' + suffix,
      lot: truck.lot_ids[1],
      warehouse: w,
      starts: dayForRule,
      ends: dayForRule,
      rate: 400000,
      note: 'قبض یک روز',
    });
    const fee = (await c('storage-service/' + service.id)).data;
    assert.deepEqual([fee.total, fee.rate, fee.days], ['400000', '400000', 1]);
    assert.equal(
      (
        await c(
          'op/storageService',
          {
            ref: 'DOUBLE-' + suffix,
            lot: truck.lot_ids[1],
            warehouse: w,
            starts: dayForRule,
            ends: dayForRule,
            rate: 400000,
            note: 'هم‌پوشان',
          },
          id(),
        )
      ).status,
      400,
    );
    const storageJournal = (await c('data/journal')).data.find(
      (x) => x.source === 'storage_service' && String(x.ref) === String(service.id),
    );
    const postings = (await c('journal/' + storageJournal.id)).data.map((x) => [
      x.account,
      String(x.debit),
      String(x.credit),
    ]);
    assert.deepEqual(postings, [
      ['receivable', '400000', '0'],
      ['storage_revenue', '0', '400000'],
    ]);
    const reconciled = await pg.query(
      'SELECT l.id FROM lot l LEFT JOIN stock_move m ON m.lot_id=l.id GROUP BY l.id HAVING coalesce(sum(m.delta_g),0)<>l.remaining_g',
    );
    assert.equal(reconciled.rowCount, 0);
    const ownerCon = (await op('party', { name: 'صاحب‌بار چندخریدار ' + suffix })).id;
    const cn = (await op('lot', { product, owner: ownerCon, kind: 'consignment', grams: 12000 }))
      .id;
    const sibling = (
      await op('lot', { product, owner: ownerCon, kind: 'consignment', grams: 1000 })
    ).id;
    await op('open', { opening: 10000 });
    const saleLine = (lot, grams) => [{ lot, grams, price: 100000 }];
    const cashBody = { consignmentLot: cn, anonymousCash: true, lines: saleLine(cn, 3000) },
      cashKey = id();
    assert.equal(
      (await c('op/sale', { ...cashBody, lines: saleLine(sibling, 1000) }, id())).status,
      400,
    );
    assert.equal((await c('op/sale', { ...cashBody, buyer }, id())).status, 400);
    const quickCash = await op('sale', cashBody, cashKey);
    assert.deepEqual(await op('sale', cashBody, cashKey), quickCash);
    const namedA = await op('sale', { buyer, consignmentLot: cn, lines: saleLine(cn, 4000) });
    const namedB = await op('sale', {
      buyer: holder,
      consignmentLot: cn,
      lines: saleLine(cn, 3000),
    });
    const elsewhere = await op('sale', {
      buyer,
      consignmentLot: sibling,
      lines: saleLine(sibling, 1000),
    });
    const file = (await c('consignment-lot/' + cn)).data;
    assert.equal(file.remaining_g, '2000');
    assert.deepEqual(
      file.sales.map((x) => [x.invoice_id, x.payment_type]),
      [
        [namedB.id, 'on_credit'],
        [namedA.id, 'on_credit'],
        [quickCash.id, 'full_cash'],
      ],
    );
    const cashReceipt = (await c('invoice/' + quickCash.id)).data;
    assert.equal(cashReceipt.buyer, 'نقدی بدون نام');
    assert.equal(cashReceipt.received, '300000');
    assert(!(await c('data/parties')).data.some((x) => x.id === cashReceipt.buyer_id));
    const receiptEntries = await pg.query(
      `SELECT l.account FROM journal_line l JOIN journal j ON j.id=l.journal_id
 WHERE j.source='sale' AND j.ref=$1 ORDER BY l.id`,
      [quickCash.id],
    );
    assert.deepEqual(
      receiptEntries.rows.map((x) => x.account),
      ['cash', 'payable'],
    );
    const salesPayable = await pg.query(
      "SELECT sum(credit)-sum(debit) AS amount FROM journal_line WHERE account='payable' AND party_id=$1",
      [ownerCon],
    );
    assert.equal(salesPayable.rows[0].amount, '1100000');
    const conQuery = 'settlement-preview?owner=' + ownerCon + '&lot=' + cn + '&rateBp=750';
    assert.equal(
      (await c('settlement-preview?owner=' + owner + '&lot=' + cn + '&rateBp=750')).status,
      400,
    );
    const split = (await c(conQuery)).data;
    assert.deepEqual([split.gross, split.commission, split.net], [1000000, 75000, 925000]);
    assert(!split.rows.some((x) => x.invoice_id === elsewhere.id));
    assert.equal(
      (await c('op/settle', { owner: ownerCon, rateBp: 750, previewKey: split.previewKey }, id()))
        .status,
      400,
    );
    const conSettle = await op('settle', {
      owner: ownerCon,
      lot: cn,
      rateBp: 750,
      previewKey: split.previewKey,
    });
    const conReceipt = (await c('settlement/' + conSettle.id)).data;
    assert.equal(conReceipt.consignment_lot_id, cn);
    assert.equal(conReceipt.lines.length, 3);
    assert(conReceipt.lines.some((line) => line.buyer === 'نقدی بدون نام'));
    const outsider = (
      await c('settlement-preview?owner=' + ownerCon + '&lot=' + sibling + '&rateBp=750')
    ).data;
    assert.equal(outsider.gross, 100000);
    const cashRefund = await op('return', {
      line: cashReceipt.lines[0].id,
      grams: 1000,
      note: 'استرداد آزمایشی',
    });
    assert.equal(cashRefund.refund, 100000);
    assert.equal(cashRefund.commission, 7500);
    const dueCash = (await c('data/invoices')).data.find((x) => x.id === quickCash.id);
    assert.equal(dueCash.due, '0');
    assert.equal((await op('close', { counted: 210000 })).expected, '210000');
    assert.equal((await other('consignment-lot/' + cn)).data.sales.length, 0);
    await op('open', { opening: 10000 });
    const batchLot = (
      await op('lot', { product, owner: ownerCon, kind: 'consignment', grams: 10000 })
    ).id;
    const groupBody = {
      lot: batchLot,
      rows: [
        { mode: 'cash', grams: 3000, price: 100000 },
        { mode: 'named', buyer, grams: 4000, price: 100000 },
        {
          mode: 'named',
          buyer: holder,
          grams: 1000,
          price: 100000,
          received: 10000,
          bankReceived: 20000,
        },
      ],
    };
    // Row 1 would post successfully on its own. A late row 2 validation error rolls back each write.
    const broken = {
      ...groupBody,
      rows: [groupBody.rows[0], { ...groupBody.rows[1], buyer: 987654321 }, groupBody.rows[2]],
    };
    const groupsBefore = await countDocuments(),
      badGroup = await c('op/consignmentBatch', broken, id());
    assert.equal(badGroup.status, 400);
    assert.match(badGroup.data.message, /ردیف ۲/);
    assert.equal((await c('consignment-lot/' + batchLot)).data.remaining_g, '10000');
    assert.deepEqual(await countDocuments(), groupsBefore);
    assert.equal(
      (await pg.query('SELECT 1 FROM consignment_sale_batch WHERE lot_id=$1', [batchLot])).rowCount,
      0,
    );
    const tooHeavy = {
      ...groupBody,
      rows: [...groupBody.rows, { mode: 'cash', grams: 3000, price: 100000 }],
    };
    assert.equal((await c('op/consignmentBatch', tooHeavy, id())).status, 400);
    const oneKey = id(),
      shots = await Promise.all([
        op('consignmentBatch', groupBody, oneKey),
        op('consignmentBatch', groupBody, oneKey),
      ]);
    assert.deepEqual(shots[0], shots[1]);
    const batch = shots[0];
    assert.equal(batch.remaining_g, '2000');
    assert.equal(batch.invoice_ids.length, 3);
    assert.equal((await c('op/consignmentBatch', tooHeavy, oneKey)).status, 409);
    const batchSales = (await c('consignment-lot/' + batchLot)).data.sales;
    assert.deepEqual(
      batchSales.map((x) => [x.consignment_batch_id, x.payment_type]),
      [
        [batch.id, 'part_paid'],
        [batch.id, 'on_credit'],
        [batch.id, 'full_cash'],
      ],
    );
    const grouping = await pg.query(
      'SELECT buyer_id,received,bank_received,total,consignment_batch_row FROM invoice WHERE consignment_batch_id=$1 ORDER BY consignment_batch_row',
      [batch.id],
    );
    assert.deepEqual(
      grouping.rows.map((x) => [x.consignment_batch_row, x.received, x.bank_received, x.total]),
      [
        [1, '300000', '0', '300000'],
        [2, '0', '0', '400000'],
        [3, '10000', '20000', '100000'],
      ],
    );
    assert.equal(grouping.rows[1].buyer_id, buyer);
    assert.equal(grouping.rows[2].buyer_id, holder);
    assert.equal((await op('close', { counted: 320000 })).expected, '320000');
    const batchPreview = (
      await c('settlement-preview?owner=' + ownerCon + '&lot=' + batchLot + '&rateBp=750')
    ).data;
    assert.deepEqual(
      [batchPreview.rows.length, batchPreview.gross, batchPreview.net],
      [3, 800000, 740000],
    );
    const orange = (await op('product', { code: 'OR-' + suffix, name: 'پرتقال تست' })).id;
    const multi = await op('intakeManifest', {
      waybill: 'MULTI-' + suffix,
      owner: ownerCon,
      warehouse: 0,
      lines: [
        { product, kind: 'consignment', weightMode: 'net', grams: 6000 },
        { product: orange, kind: 'consignment', weightMode: 'net', grams: 4000 },
        { product: orange, kind: 'owned', weightMode: 'net', grams: 1000, cost: 30000 },
      ],
    });
    const descendant = await op('move', { lot: multi.lot_ids[0], warehouse: w, grams: 2000 });
    const multiBefore = await c('consignment-case/' + multi.id);
    assert.equal(multiBefore.status, 200);
    assert.equal(multiBefore.data.remaining_g, '10000');
    assert.deepEqual(
      multiBefore.data.lots.map((x) => String(x.id)),
      [...multi.lot_ids.slice(0, 2), String(descendant.id)],
    );
    await op('open', { opening: 0 });
    const mixedBody = {
      manifest: multi.id,
      rows: [
        { lot: descendant.id, mode: 'cash', grams: 1000, price: 200000 },
        { lot: multi.lot_ids[1], mode: 'named', buyer, grams: 3000, price: 100000 },
      ],
    };
    for (const lotOutside of [multi.lot_ids[2], batchLot]) {
      const rejected = await c(
        'op/consignmentBatch',
        { ...mixedBody, rows: [mixedBody.rows[0], { ...mixedBody.rows[1], lot: lotOutside }] },
        id(),
      );
      assert.equal(rejected.status, 400);
    }
    assert.equal((await c('consignment-case/' + multi.id)).data.sales.length, 0);
    const mixedKey = id(),
      write = await op('consignmentBatch', mixedBody, mixedKey);
    assert.deepEqual(await op('consignmentBatch', mixedBody, mixedKey), write);
    assert.deepEqual(write.remaining_by_lot, {
      [descendant.id]: '1000',
      [multi.lot_ids[1]]: '1000',
    });
    const groupedCase = (await c('consignment-case/' + multi.id)).data;
    assert.equal(groupedCase.remaining_g, '6000');
    assert.equal(groupedCase.sales.length, 2);
    assert.deepEqual([groupedCase.open_sale_lines, groupedCase.settled_sale_lines], ['2', '0']);
    assert.equal((await other('consignment-case/' + multi.id)).data.open_sale_lines, undefined);
    assert.equal((await other('consignment-case/' + multi.id)).data.sales.length, 0);
    const mQuery = 'settlement-preview?owner=' + ownerCon + '&manifest=' + multi.id + '&rateBp=800';
    const mPreview = (await c(mQuery)).data;
    assert.deepEqual([mPreview.rows.length, mPreview.gross, mPreview.net], [2, 500000, 460000]);
    assert.equal(
      (
        await c(
          'op/settle',
          { owner: ownerCon, lot: batchLot, rateBp: 800, previewKey: mPreview.previewKey },
          id(),
        )
      ).status,
      400,
    );
    const mClosed = await op('settle', {
      owner: ownerCon,
      manifest: multi.id,
      rateBp: 800,
      previewKey: mPreview.previewKey,
    });
    assert.equal(
      String((await c('settlement/' + mClosed.id)).data.consignment_manifest_id),
      multi.id,
    );
    const settledCase = (await c('consignment-case/' + multi.id)).data;
    assert.deepEqual(
      [settledCase.open_sale_lines, settledCase.settled_sale_lines, settledCase.remaining_g],
      ['0', '2', '6000'],
    );
    assert((await c('data/consignmentSettlements')).data.some((x) => x.id === mClosed.id));
    assert.notEqual((await other('data/consignmentSettlements')).status, 200);
    const priorOutput = (
      await pg.query('SELECT count(*)::text AS count FROM settlement_output_batch')
    ).rows[0].count;
    const priorJ = (await pg.query('SELECT count(*)::text AS count FROM journal')).rows[0].count;
    const output = { settlementIds: [mClosed.id], channel: 'pdf' };
    assert.notEqual((await other('op/confirmSettlementOutput', output, id())).status, 201);
    assert.equal(
      (
        await c(
          'op/confirmSettlementOutput',
          { ...output, settlementIds: [mClosed.id, 999999999] },
          id(),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/confirmSettlementOutput',
          { ...output, settlementIds: [mClosed.id, mClosed.id] },
          id(),
        )
      ).status,
      400,
    );
    assert.equal(
      (await c('op/confirmSettlementOutput', { ...output, channel: 'sent' }, id())).status,
      400,
    );
    assert.equal(
      (await pg.query('SELECT count(*)::text AS count FROM settlement_output_batch')).rows[0].count,
      priorOutput,
    );
    const receiptKeyOutput = id(),
      confirmedPdf = await op('confirmSettlementOutput', output, receiptKeyOutput);
    assert.deepEqual(await op('confirmSettlementOutput', output, receiptKeyOutput), confirmedPdf);
    assert.equal(
      (await c('op/confirmSettlementOutput', { ...output, channel: 'paper' }, receiptKeyOutput))
        .status,
      409,
    );
    await op('confirmSettlementOutput', { ...output, channel: 'paper' });
    const outputListed = (await c('data/consignmentSettlements')).data.find(
      (x) => x.id === mClosed.id,
    );
    assert.deepEqual(
      [outputListed.output_channel, outputListed.output_by, outputListed.output_count],
      ['paper', 'admin', '2'],
    );
    assert(outputListed.output_at);
    assert.equal(
      (await pg.query('SELECT count(*)::text AS count FROM journal')).rows[0].count,
      priorJ,
    );

    assert.equal(
      (await c('settlement-preview?owner=' + ownerCon + '&lot=' + batchLot + '&rateBp=750')).data
        .gross,
      800000,
    );
    assert.equal((await op('close', { counted: 200000 })).expected, '200000');
    const comparison = {
      scope: 'aggregate_bank',
      statementBasis: 'aggregate_all_accounts',
      from: dayForRule,
      through: dayForRule,
      statementOpening: '0',
      statementDeposits: '0',
      statementWithdrawals: '0',
      statementClosing: '0',
    };
    const reconcile = (await c('bank-reconciliation', comparison)).data;
    assert.equal(reconcile.status, 'differences_found');
    assert(BigInt(reconcile.book.withdrawals) > 0n);
    assert.notEqual((await other('bank-reconciliation', comparison)).status, 200);
    const snapshotBefore = await countDocuments();
    const contract = await op('partnershipTermsCreate', {
      code: 'TERMS-' + suffix,
      title: 'قرارداد آزمایشی',
      effectiveOn: dayForRule,
      termsNote: 'بدون ثبت مالی',
      shares: [
        { party: owner, shareBp: 4000 },
        { party: holder, shareBp: 6000 },
      ],
    });
    assert.deepEqual(
      contract.shares.map((x) => x.share_bp),
      [4000, 6000],
    );
    assert.equal(
      (await c('data/partnershipTerms')).data.find((x) => x.id === contract.id).status,
      'active',
    );
    assert.notEqual((await other('data/partnershipTerms')).status, 200);
    assert.deepEqual(await countDocuments(), snapshotBefore);
    const partnershipRoot = (await op('lot', { kind: 'partnership', product, owner, grams: 10000 }))
      .id;
    const initialRule = await c('partnership-lot/' + partnershipRoot);
    assert.equal(initialRule.data.assignment, null);
    await op('partnershipLotAssign', { lot: partnershipRoot, terms: contract.id });
    const afterLink = (await c('partnership-lot/' + partnershipRoot)).data;
    assert.equal(String(afterLink.assignment.terms_id), String(contract.id));
    const teamTransfer = await op('move', { lot: partnershipRoot, warehouse: w, grams: 1000 });
    const inherited = (await c('partnership-lot/' + teamTransfer.id)).data;
    assert.equal(String(inherited.root_lot_id), String(partnershipRoot));
    assert.equal(String(inherited.assignment.terms_id), String(contract.id));
    assert.equal(
      (await c('op/partnershipLotAssign', { lot: teamTransfer.id, terms: contract.id }, id()))
        .status,
      400,
    );
    assert.notEqual((await other('partnership-lot/' + partnershipRoot)).status, 200);
    assert.deepEqual(await countDocuments(), snapshotBefore);

    const bA = (
      await op('bankAccountCreate', {
        code: 'BA-' + suffix,
        label: 'حساب آزمایشی الف',
        bankName: 'بانک نمونه',
      })
    ).id;
    const bB = (await op('bankAccountCreate', { code: 'BB-' + suffix, label: 'حساب آزمایشی ب' }))
      .id;
    const bC = (await op('bankAccountCreate', { code: 'BC-' + suffix, label: 'حساب آزمایشی ج' }))
      .id;
    assert.equal(
      (
        await c(
          'op/bankAccountCreate',
          { code: 'BA-' + suffix.toUpperCase(), label: 'تکراری' },
          id(),
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await c(
          'op/payment',
          { party: buyer, amount: 1, kind: 'receive', method: 'bank', bankAccount: 988888888 },
          id(),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await c(
          'op/payment',
          { party: buyer, amount: 1, kind: 'receive', method: 'cash', bankAccount: bA },
          id(),
        )
      ).status,
      400,
    );
    const pre = (await c('bank-reconciliation', comparison)).data.book;
    const by = (idVal) => ({
      ...comparison,
      scope: 'bank_account',
      statementBasis: 'individual_account',
      accountId: idVal,
    });
    assert.equal((await c('bank-reconciliation', by(bA))).data.book.closing, '0');
    await op('payment', {
      party: buyer,
      amount: 100000,
      kind: 'receive',
      method: 'bank',
      bankAccount: bA,
    });
    await op('payment', {
      party: owner,
      amount: 40000,
      kind: 'pay',
      method: 'bank',
      bankAccount: bB,
    });
    const bCheque = await op('cheque', {
      party: buyer,
      ref: 'ATTR-' + suffix,
      amount: 22000,
      due: dayForRule,
      direction: 'in',
    });
    await op('chequeEvent', { cheque: bCheque.id, state: 'collection' });
    await op('chequeEvent', { cheque: bCheque.id, state: 'cleared', bankAccount: bA });
    await op('manual', {
      note: 'اصلاح ماندهٔ آزمایشی',
      entries: [
        { account: 'bank', bankAccount: bA, side: 'debit', amount: 5000 },
        { account: 'opening', side: 'credit', amount: 5000 },
      ],
    });
    const bankLot = (await op('lot', { product, owner, kind: 'consignment', grams: 3000 })).id;
    await op('open', { opening: 0 });
    await op('sale', {
      buyer,
      bankReceived: 1000,
      bankAccount: bC,
      lines: [{ lot: bankLot, grams: 1000, price: 2000 }],
    });
    await op('consignmentBatch', {
      lot: bankLot,
      rows: [
        { mode: 'named', buyer, bankReceived: 1100, bankAccount: bC, grams: 1000, price: 2000 },
      ],
    });
    assert.equal((await op('close', { counted: 0 })).expected, '0');
    const reportA = (
      await c('bank-reconciliation', {
        ...by(bA),
        statementDeposits: '127000',
        statementClosing: '127000',
      })
    ).data;
    const reportB = (await c('bank-reconciliation', by(bB))).data;
    const reportC = (await c('bank-reconciliation', by(bC))).data;
    assert.equal(reportA.status, 'aggregate_totals_match');
    assert.equal(reportA.label, 'حساب آزمایشی الف');
    assert.deepEqual([reportB.book.withdrawals, reportB.book.closing], ['40000', '-40000']);
    assert.equal(reportC.book.deposits, '2100');
    const accounts = (await c('data/bankAccounts')).data;
    assert.deepEqual(
      [bA, bB, bC].map((key) => accounts.find((row) => row.id === key).balance),
      ['127000', '-40000', '2100'],
    );
    const afterBank = (await c('bank-reconciliation', comparison)).data.book;
    assert.equal(BigInt(afterBank.closing) - BigInt(pre.closing), 89100n);
    assert.equal(
      (await c('bank-reconciliation', { ...by(bA), statementBasis: 'aggregate_all_accounts' }))
        .status,
      400,
    );
    assert.notEqual((await other('data/bankAccounts')).status, 200);
    const filterMatch = { accountId: bA, from: dayForRule, through: dayForRule, status: 'all' };
    const statementBody = {
      accountId: bA,
      day: dayForRule,
      reference: 'ST-' + suffix,
      direction: 'deposit',
      amount: '100000',
    };
    const statementKey = id(),
      registered = await op('bankStatementRecord', statementBody, statementKey);
    assert.deepEqual(await op('bankStatementRecord', statementBody, statementKey), registered);
    assert.equal((await c('op/bankStatementRecord', statementBody, id())).status, 409);
    const candidateFilter = { statementId: registered.id, from: dayForRule, through: dayForRule };
    assert.notEqual((await other('bank-statement/candidates', candidateFilter)).status, 200);
    const candidates = (await c('bank-statement/candidates', candidateFilter)).data.candidates;
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].amount, '100000');
    const falseTarget = (
      await pg.query('SELECT id FROM journal_line WHERE bank_account_id=$1 AND credit=40000', [bB])
    ).rows[0].id;
    assert.equal(
      (
        await c(
          'op/bankStatementLink',
          { statementId: registered.id, journalLineId: falseTarget },
          id(),
        )
      ).status,
      400,
    );
    const savedMatch = await op('bankStatementLink', {
      statementId: registered.id,
      journalLineId: candidates[0].journal_line_id,
    });
    const matched = (await c('bank-statement/rows', filterMatch)).data.rows;
    assert.equal(matched.find((x) => x.id === registered.id).match_id, savedMatch.id);
    assert.equal(
      (
        await c(
          'op/bankStatementLink',
          { statementId: registered.id, journalLineId: candidates[0].journal_line_id },
          id(),
        )
      ).status,
      400,
    );
    await op('bankStatementReverse', { matchId: savedMatch.id, reason: 'بازبینی آزمایشی' });
    const timeline = (await c('bank-statement/history', { statementId: registered.id })).data
      .history;
    assert.equal(timeline[0].reversal_reason, 'بازبینی آزمایشی');
    assert.equal(timeline[0].reversed_by, 'admin');
    const same = (await c('bank-reconciliation', comparison)).data.book;
    assert.deepEqual(same, afterBank, 'matching must not change any financial posting');
    // Definitions from the training: no ledger side effects until the real cheque workflow.
    await op('userDisplayName', { recordId: actor, name: 'مدیر آزمایش' });
    const profile = (await c('data/users')).data.find((x) => String(x.id) === String(actor));
    assert.equal(profile.display_name, 'مدیر آزمایش');
    assert.equal(profile.username, 'admin');
    assert.equal(profile.role, 'admin');
    assert.notEqual(
      (await other('op/userDisplayName', { recordId: actor, name: 'غیرمجاز' }, id())).status,
      201,
    );
    const beforeDefinitions = (await pg.query('SELECT count(*)::text AS count FROM journal'))
      .rows[0].count;
    const unit = await op('measurementUnit', { name: 'جعبه ' + suffix });
    assert.equal((await c('op/measurementUnit', { name: 'جعبه    ' + suffix }, id())).status, 400);
    const classified = await op('party', {
      name: 'شخص چندنقشی ' + suffix,
      code: 'PE-' + suffix,
      businessRoles: ['owner', 'buyer'],
      city: 'تهران',
    });
    assert.deepEqual(
      (await c('data/parties')).data.find((x) => x.id === classified.id).business_roles,
      ['owner', 'buyer'],
    );
    assert.equal(
      (await c('op/party', { name: 'کد تکراری', code: 'PE-' + suffix.toUpperCase() }, id())).status,
      400,
    );
    assert.equal(
      (await c('op/party', { name: 'طبقه نامعتبر', businessRoles: ['bank'] }, id())).status,
      400,
    );
    await op('partyEdit', {
      recordId: classified.id,
      name: 'شخص به‌روزشده ' + suffix,
      code: 'PE-' + suffix,
      businessRoles: ['owner', 'partner'],
    });
    await op('productEdit', {
      recordId: product,
      code: 'T-' + suffix,
      name: 'سیب جدید',
      unit: unit.id,
      description: 'فقط شناسنامه',
    });
    assert.equal(
      (await c('data/products')).data.find((x) => x.id === product).unit,
      'جعبه ' + suffix,
    );
    assert.equal((await c('invoice/' + first.id)).data.lines[0].product_label, 'سیب تست');
    assert.equal(
      (
        await c(
          'op/productEdit',
          { recordId: product, code: 'changed', name: 'غیرمجاز', unit: unit.id },
          id(),
        )
      ).status,
      400,
    );
    assert((await c('data/chartSetup')).data.some((x) => x.code === 'receivable'));
    const definition = {
      account: bA,
      code: 'BOOK-' + suffix,
      title: 'دسته نمونه',
      first: 501,
      last: 510,
    };
    const book = await op('chequebook', definition);
    assert.equal(
      (await c('op/chequebook', { ...definition, code: 'OVERLAP', first: 505, last: 514 }, id()))
        .status,
      400,
    );
    assert.equal(
      (await pg.query('SELECT count(*)::text AS count FROM journal')).rows[0].count,
      beforeDefinitions,
    );
    const bookIssue = {
      party: classified.id,
      ref: 'BOOK-CH-' + suffix,
      amount: 1234,
      due: dayForRule,
      direction: 'out',
      book: book.id,
      leaf: 501,
    };
    assert.equal((await c('op/cheque', { ...bookIssue, leaf: 511 }, id())).status, 400);
    assert.equal((await c('op/cheque', { ...bookIssue, direction: 'in' }, id())).status, 400);
    const issuedBook = await op('cheque', bookIssue);
    assert.equal(
      (await c('op/cheque', { ...bookIssue, ref: 'ANOTHER-' + suffix }, id())).status,
      400,
    );
    assert.equal(
      (await c('op/chequeEvent', { cheque: issuedBook.id, state: 'paid', bankAccount: bB }, id()))
        .status,
      400,
    );
    await op('chequeEvent', { cheque: issuedBook.id, state: 'paid' });
    assert.equal(
      (await c('data/chequebooks')).data.find((x) => x.id === book.id).issued_count,
      '1',
    );
    assert.equal(BigInt((await c('bank-reconciliation', by(bA))).data.book.closing), 125766n);
    assert.equal(BigInt((await c('bank-reconciliation', by(bB))).data.book.closing), -40000n);

    // General cash sale can span existing owned and consignment lots, but cannot take a buyer or bank split.
    const walkInOwner = (await op('party', { name: 'طرف حساب تست فروش روزانه ' + suffix })).id;
    const walkInOwned = (
      await op('lot', { kind: 'owned', product, owner: walkInOwner, grams: 40000, cost: 120000 })
    ).id;
    const walkInLot = (await op('lot', { kind: 'consignment', product, owner, grams: 40000 })).id;
    await op('open', { opening: 0 });
    assert.equal((await other('op/open', { opening: 0, cashbox: otherBox }, id())).status, 201);
    const walkIn = {
      anonymousCash: true,
      lines: [
        { lot: walkInOwned, grams: 1000, price: 10000 },
        { lot: walkInLot, grams: 1000, price: 12000 },
      ],
    };
    for (const detail of [
      { buyer: walkInOwner },
      { received: 1 },
      { bankReceived: 1 },
      { bankAccount: bA },
      { consignmentLot: walkInLot },
    ]) {
      assert.equal((await c('op/sale', { ...walkIn, ...detail }, id())).status, 400);
    }
    const walkInKey = id(),
      walkInSale = await op('sale', walkIn, walkInKey);
    assert.deepEqual(await op('sale', walkIn, walkInKey), walkInSale);
    const walkInReceipt = (await c('invoice/' + walkInSale.id)).data;
    assert.equal(walkInReceipt.is_cash_customer, true);
    assert.equal(walkInReceipt.received, '22000');
    assert.equal(walkInReceipt.prior_receivable, null);
    const walkInAccounts = (
      await pg.query(
        "SELECT l.account FROM journal_line l JOIN journal j ON j.id=l.journal_id WHERE j.source='sale' AND j.ref=$1",
        [walkInSale.id],
      )
    ).rows.map((r) => r.account);
    assert(!walkInAccounts.includes('receivable'));
    const walkInRefund = await op('return', { line: walkInReceipt.lines[0].id, grams: 1000 });
    assert.equal(walkInRefund.refund, 10000);
    // Prior customer receivable is immutable and excludes the same counterparty's supplier balance.
    const credit = { buyer: walkInOwner, lines: [{ lot: walkInLot, grams: 1000, price: 1000 }] };
    await op('manual', {
      note: 'ماندهٔ نمونه برای فروش روزانه',
      entries: [
        { account: 'receivable', side: 'debit', party: walkInOwner, amount: 25000 },
        { account: 'opening', side: 'credit', amount: 25000 },
      ],
    });
    const parallelCredit = await Promise.all([
      c('op/sale', credit, id()),
      other('op/sale', credit, id()),
    ]);
    assert.deepEqual(
      parallelCredit.map((r) => r.status),
      [201, 201],
    );
    const receiptIds = parallelCredit.map((r) => r.data.id);
    const creditReceipts = await Promise.all(receiptIds.map((v) => c('invoice/' + v)));
    assert.deepEqual(creditReceipts.map((r) => r.data.prior_receivable).sort(), ['25000', '26000']);
    assert.equal(
      Object.hasOwn((await other('invoice/' + receiptIds[1])).data, 'prior_receivable'),
      false,
    );
    await op('payment', {
      party: walkInOwner,
      invoice: receiptIds[0],
      amount: 1000,
      kind: 'receive',
      method: 'bank',
      bankAccount: bA,
    });
    assert.deepEqual((await c('invoice/' + receiptIds[0])).data, creditReceipts[0].data);
    const nextCredit = await op('sale', credit);
    assert.equal((await c('invoice/' + nextCredit.id)).data.prior_receivable, '26000');
    assert.equal((await op('close', { counted: 12000 })).expected, '12000');
    assert.equal((await other('op/close', { counted: 0 }, id())).data.expected, '0');

    // A local owned purchase can pay exactly once from the currently funded shift.
    const vendor = (await op('party', { name: 'فروشنده خرید قطعی ' + suffix })).id;
    const cashBuy = {
      kind: 'owned',
      product,
      owner: vendor,
      grams: 3500,
      cost: 3504,
      pricePerKg: 1001,
      purchaseMode: 'cash',
    };
    const purchaseProof = async () =>
      (
        await pg.query(
          `SELECT
  (SELECT count(*) FROM lot WHERE owner_id=$1) lots,
  (SELECT count(*) FROM payment WHERE party_id=$1) payments,
  (SELECT count(*) FROM journal_line WHERE party_id=$1) lines`,
          [vendor],
        )
      ).rows[0];
    assert.match((await c('op/lot', cashBuy, id())).data.message, /شیفت/);
    await op('open', { opening: 7000 });
    for (const body of [
      { ...cashBuy, cost: 3503 },
      { ...cashBuy, kind: 'consignment' },
      { ...cashBuy, purchaseMode: 'unknown' },
    ]) {
      assert.equal((await c('op/lot', body, id())).status, 400);
    }
    assert.equal((await other('op/lot', cashBuy, id())).status, 400);
    const warehouseUser = client(),
      warehouseLogin = 'cash-warehouse-' + suffix;
    await op('user', { username: warehouseLogin, password: secret + '-op', role: 'warehouse' });
    await warehouseUser('login', { username: warehouseLogin, password: secret + '-op' });
    await warehouseUser('context/organization', { id: 'local' });
    await warehouseUser('context/year', { id: null });
    assert.match((await warehouseUser('op/lot', cashBuy, id())).data.message, /حسابدار/);
    assert.deepEqual(await purchaseProof(), { lots: '0', payments: '0', lines: '0' });
    const purchaseKeys = [id(), id()],
      buys = await Promise.all(purchaseKeys.map((k) => c('op/lot', cashBuy, k)));
    assert.deepEqual(buys.map((x) => x.status).sort(), [201, 400]);
    const successBuy = buys.findIndex((x) => x.status === 201),
      registeredBuy = buys[successBuy].data;
    assert.match(buys.find((x) => x.status === 400).data.message, /موجودی صندوق/);
    assert.deepEqual(await op('lot', cashBuy, purchaseKeys[successBuy]), registeredBuy);
    assert.deepEqual(await purchaseProof(), { lots: '1', payments: '1', lines: '2' });
    const registeredPayment = (await c('data/payments')).data.find(
      (x) => x.id === registeredBuy.payment_id,
    );
    assert.deepEqual(
      [
        registeredPayment.purchase_lot_id,
        registeredPayment.amount,
        registeredPayment.kind,
        registeredPayment.method,
      ],
      [registeredBuy.id, '3504', 'pay', 'cash'],
    );
    const existingBuy = (
      await pg.query('SELECT initial_g,cost,purchase_unit_rate FROM lot WHERE id=$1', [
        registeredBuy.id,
      ])
    ).rows[0];
    assert.deepEqual(existingBuy, { initial_g: '3500', cost: '3504', purchase_unit_rate: '1001' });
    const creditBuy = await op('lot', {
      kind: 'owned',
      product,
      owner: vendor,
      grams: 2000,
      cost: 2000,
      purchaseMode: 'credit',
    });
    assert.equal(creditBuy.payment_id, undefined);
    assert.equal(
      (await c('data/balances')).data.find((x) => x.party_id === vendor && x.account === 'payable')
        .balance,
      '-2000',
    );
    const firstSale = await op('sale', {
      buyer,
      lines: [{ lot: registeredBuy.id, grams: 1000, price: 2000 }],
    });
    assert.equal(
      (
        await pg.query(
          "SELECT debit FROM journal_line l JOIN journal j ON l.journal_id=j.id WHERE j.source='sale' AND j.ref=$1 AND l.account='cogs'",
          [firstSale.id],
        )
      ).rows[0].debit,
      '1001',
    );
    assert.equal((await op('close', { counted: 3496 })).expected, '3496');

    // Confirmed third-party payment offsets an explicit invoice and the recipient's payable,
    // with no fictitious bank or cash payment. The inverse restores both from the same amount.
    const partyBody = {
      invoice: firstSale.id,
      creditor: vendor,
      amount: 1500,
      reference: 'TR-۱۲۳',
      note: 'رسید توافق آزمایشی',
    };
    const currentInvoice = async () =>
      (await c('data/invoices')).data.find((x) => x.id === firstSale.id);
    const vendorDue = async () =>
      (await c('data/balances')).data.find((x) => x.party_id === vendor && x.account === 'payable')
        .balance;
    const partyPayCount = async () =>
      (await pg.query('SELECT count(*) FROM payment')).rows[0].count;
    const payCountBefore = await partyPayCount();
    const salesDashBefore = (await c('data/dashboard')).data[0];
    assert.equal((await other('op/partyTransfer', partyBody, id())).status, 400);
    for (const bad of [
      { ...partyBody, creditor: buyer },
      { ...partyBody, amount: 2001 },
      { ...partyBody, invoice: walkInSale.id },
      { ...partyBody, creditor: holder },
      { ...partyBody, note: '' },
    ]) {
      assert.equal((await c('op/partyTransfer', bad, id())).status, 400);
    }
    const partyKeys = [id(), id()],
      attemptParty = await Promise.all(partyKeys.map((k) => c('op/partyTransfer', partyBody, k)));
    assert.deepEqual(attemptParty.map((r) => r.status).sort(), [201, 400]);
    const winParty = attemptParty.findIndex((r) => r.status === 201),
      activeParty = attemptParty[winParty].data;
    assert.deepEqual(await op('partyTransfer', partyBody, partyKeys[winParty]), activeParty);
    const duplicateParty = await c(
      'op/partyTransfer',
      { ...partyBody, amount: 200, reference: 'tr-123' },
      id(),
    );
    assert.match(duplicateParty.data.message, /قبلاً/);
    assert.equal((await currentInvoice()).due, '500');
    assert.equal(await vendorDue(), '-500');
    assert.equal(
      BigInt(salesDashBefore.due) - BigInt((await c('data/dashboard')).data[0].due),
      1500n,
    );
    assert.equal(await partyPayCount(), payCountBefore);
    const partyLines = (await c('journal/' + activeParty.journal_id)).data;
    assert.deepEqual(
      partyLines.map((x) => [x.account, x.debit, x.credit, x.party_id, x.bank_account_id]),
      [
        ['payable', '1500', '0', vendor, null],
        ['receivable', '0', '1500', buyer, null],
      ],
    );
    assert.equal(
      (
        await c(
          'op/payment',
          {
            party: buyer,
            invoice: firstSale.id,
            amount: 501,
            kind: 'receive',
            method: 'bank',
            bankAccount: bA,
          },
          id(),
        )
      ).status,
      400,
    );
    const boughtReceipt = await c('invoice/' + firstSale.id);
    assert.match(
      (await c('op/return', { line: boughtReceipt.data.lines[0].id, grams: 1000 }, id())).data
        .message,
      /حواله/,
    );
    assert.equal(
      (await c('op/journalCorrection', { journal: activeParty.journal_id, note: '' }, id())).status,
      400,
    );
    const partyCorrection = { journal: activeParty.journal_id, note: 'توافق اشتباه ثبت شده' };
    assert.equal((await other('op/journalCorrection', partyCorrection, id())).status, 400);
    const corrections = [id(), id()],
      attemptCorrection = await Promise.all(
        corrections.map((k) => c('op/journalCorrection', partyCorrection, k)),
      );
    assert.deepEqual(attemptCorrection.map((r) => r.status).sort(), [201, 400]);
    const winCorrection = attemptCorrection.findIndex((r) => r.status === 201),
      fixed = attemptCorrection[winCorrection].data;
    assert.deepEqual(
      await op('journalCorrection', partyCorrection, corrections[winCorrection]),
      fixed,
    );
    assert.equal((await currentInvoice()).due, '2000');
    assert.equal(await vendorDue(), '-2000');
    assert.equal((await c('data/dashboard')).data[0].due, salesDashBefore.due);
    assert.equal(await partyPayCount(), payCountBefore);
    assert.deepEqual((await c('journal/' + activeParty.journal_id)).data, partyLines);
    assert.equal(
      (await c('data/journal')).data.find((r) => r.id === activeParty.journal_id).correction_id,
      fixed.journal_id,
    );
    assert.equal(
      (
        await c(
          'op/journalCorrection',
          { journal: fixed.journal_id, note: 'معکوس کردن اصلاحیه' },
          id(),
        )
      ).status,
      400,
    );
    const reenteredParty = await op('partyTransfer', {
      ...partyBody,
      amount: 900,
      note: 'ثبت صحیح همان رسید',
    });
    assert.equal((await currentInvoice()).due, '1100');
    await op('journalCorrection', { journal: reenteredParty.journal_id, note: 'بازگشت اثر آزمون' });
    assert.equal((await currentInvoice()).due, '2000');

    // The bank deposit shifts only physical cash already put in the bank. It is not a payment or a sale.
    const nCashDeposit = { accountId: bA, reference: 'رسید نامعتبر', amount: 700 };
    assert.equal((await c('op/cashBankDeposit', nCashDeposit, id())).status, 400);
    assert.match(
      (await c('op/cashBankDeposit', { ...nCashDeposit, reference: 'F-' + suffix }, id())).data
        .message,
      /شیفت/,
    );
    await op('open', { opening: 1000 });
    const beforeDeposit = (
      await pg.query(
        'SELECT (SELECT count(*) FROM payment) payments,(SELECT count(*) FROM invoice) invoices',
      )
    ).rows[0];
    assert.equal(
      (await other('op/cashBankDeposit', { ...nCashDeposit, reference: 'F-' + suffix }, id()))
        .status,
      400,
    );
    const preDepositBank = (await c('bank-reconciliation', by(bA))).data.book;
    const preOtherBank = (await c('bank-reconciliation', by(bB))).data.book;
    assert.equal(
      (
        await c(
          'op/cashBankDeposit',
          { ...nCashDeposit, reference: 'F-' + suffix, accountId: 999999999 },
          id(),
        )
      ).status,
      400,
    );
    const deposits = [
      { accountId: bA, reference: 'TEST-۱۲۳-' + suffix, amount: 700 },
      { accountId: bA, reference: 'TEST-۱۲۴-' + suffix, amount: 700 },
    ];
    const depositKeys = [id(), id()],
      attemptDeposits = await Promise.all(
        deposits.map((body, i) => c('op/cashBankDeposit', body, depositKeys[i])),
      );
    assert.deepEqual(attemptDeposits.map((x) => x.status).sort(), [201, 400]);
    const winDeposit = attemptDeposits.findIndex((x) => x.status === 201),
      recorded = attemptDeposits[winDeposit].data;
    assert.match(attemptDeposits.find((x) => x.status === 400).data.message, /موجودی صندوق/);
    assert.deepEqual(
      await op('cashBankDeposit', deposits[winDeposit], depositKeys[winDeposit]),
      recorded,
    );
    const existingRef = (
      await pg.query('SELECT receipt_ref FROM cash_bank_deposit WHERE id=$1', [recorded.id])
    ).rows[0].receipt_ref;
    assert.match(existingRef, /^TEST-12[34]-[A-Z0-9]{8}$/);
    const duplicate = await c(
      'op/cashBankDeposit',
      { accountId: bA, reference: existingRef.toLowerCase(), amount: 100 },
      id(),
    );
    assert.equal(duplicate.status, 400);
    assert.match(duplicate.data.message, /قبلاً/);
    const postDepositBank = (await c('bank-reconciliation', by(bA))).data.book;
    assert.equal(BigInt(postDepositBank.deposits) - BigInt(preDepositBank.deposits), 700n);
    assert.equal(BigInt(postDepositBank.closing) - BigInt(preDepositBank.closing), 700n);
    assert.deepEqual((await c('bank-reconciliation', by(bB))).data.book, preOtherBank);
    const depositLines = (await c('journal/' + recorded.journal_id)).data;
    assert.deepEqual(
      depositLines.map((l) => [l.account, l.debit, l.credit, l.bank_account_id, l.party_id]),
      [
        ['bank', '700', '0', bA, null],
        ['cash', '0', '700', null, null],
      ],
    );
    const statementDeposit = await op('bankStatementRecord', {
      accountId: bA,
      day: dayForRule,
      reference: 'BANK-DEP-' + suffix,
      direction: 'deposit',
      amount: 700,
    });
    const candidateDeposit = await c('bank-statement/candidates', {
      statementId: statementDeposit.id,
      from: dayForRule,
      through: dayForRule,
    });
    assert.equal(candidateDeposit.status, 200);
    assert(
      candidateDeposit.data.candidates.some(
        (x) => x.journal_line_id === depositLines[0].id && x.source === 'cash_bank_deposit',
      ),
    );
    assert.deepEqual(
      (
        await pg.query(
          'SELECT (SELECT count(*) FROM payment) payments,(SELECT count(*) FROM invoice) invoices',
        )
      ).rows[0],
      beforeDeposit,
    );
    const depositCorrection = { journal: recorded.journal_id, note: 'اصلاح واریز ثبت‌شدهٔ اشتباه' };
    const depositMatch = await op('bankStatementLink', {
      statementId: statementDeposit.id,
      journalLineId: depositLines[0].id,
    });
    assert.match(
      (await c('op/journalCorrection', depositCorrection, id())).data.message,
      /تطبیق فعال/,
    );
    await op('bankStatementReverse', { matchId: depositMatch.id, reason: 'بازبینی سند آزمایشی' });
    const reversKey = id(),
      reversedDeposit = await op('journalCorrection', depositCorrection, reversKey);
    assert.deepEqual(await op('journalCorrection', depositCorrection, reversKey), reversedDeposit);
    assert.equal((await c('op/journalCorrection', depositCorrection, id())).status, 400);
    assert.deepEqual((await c('journal/' + recorded.journal_id)).data, depositLines);
    assert.deepEqual((await c('bank-reconciliation', by(bA))).data.book, preDepositBank);
    const reversedCandidates = await c('bank-statement/candidates', {
      statementId: statementDeposit.id,
      from: dayForRule,
      through: dayForRule,
    });
    assert(
      !reversedCandidates.data.candidates.some((x) => x.journal_line_id === depositLines[0].id),
    );
    assert.equal(
      (
        await c(
          'op/bankStatementLink',
          { statementId: statementDeposit.id, journalLineId: depositLines[0].id },
          id(),
        )
      ).status,
      400,
    );
    const reenteredDeposit = await op('cashBankDeposit', {
      accountId: bA,
      reference: existingRef,
      amount: 600,
      note: 'ثبت صحیح همان رسید',
    });
    assert.notEqual(reenteredDeposit.journal_id, recorded.journal_id);
    await op('journalCorrection', {
      journal: reenteredDeposit.journal_id,
      note: 'بازگشت اثر آزمون',
    });
    assert.deepEqual((await c('bank-reconciliation', by(bA))).data.book, preDepositBank);

    assert.equal((await op('close', { counted: 1000 })).expected, '1000');

    if (process.env.MIDAAN_RUN_CLOSE_DAY === '1') {
      const status = (await c('data/fiscalStatus')).data[0];
      const offset = (n) =>
        new Date(Date.parse(status.today + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
      const year = await op('fiscalCreate', {
        name: 'سال تست',
        starts: offset(-35),
        ends: status.today,
      });
      const next = await op('fiscalCreate', {
        name: 'دورهٔ بعدی',
        starts: offset(1),
        ends: offset(350),
      });
      assert.equal((await c('op/fiscalActivate', { year: next.id }, id())).status, 400);
      const live = await op('fiscalActivate', { year: year.id });
      assert.equal((await c('context/year', { id: String(year.id) })).status, 201);
      const pending = await op('cheque', {
        party: buyer,
        ref: 'DUE-' + suffix,
        amount: 900000,
        due: status.today,
      });
      const report = (await c('data/nearDueCheques')).data;
      assert.equal(report.find((x) => x.ref === 'DUE-' + suffix).due_band, 'today');
      const todayTotal = (await c('data/nearDueChequeTotals')).data.find(
        (x) => x.due_band === 'today' && x.direction === 'in',
      );
      assert.equal(todayTotal.amount, '900000');
      assert.equal(live.active, true);
      const afterDayShipment = await op('send', {
        lot: extra,
        partner: holder,
        kind: 'consignment',
        grams: 1000,
      });
      await op('closeDay', { note: 'پایان روز آزمایشی' });
      const blockedShipment = await c(
        'op/sentResult',
        {
          shipment: afterDayShipment.id,
          sold: 0,
          returned: 1000,
          proceeds: 0,
          expectedRemainingGrams: 1000,
        },
        id(),
      );
      assert.equal(blockedShipment.status, 400);
      assert.match(blockedShipment.data.message, /روز کاری بسته/);
      assert.equal((await c('op/open', { opening: 0 }, id())).status, 400);
      assert.match(
        (
          await c(
            'op/cashBankDeposit',
            { accountId: bA, reference: 'CLOSED-TEST', amount: 1 },
            id(),
          )
        ).data.message,
        /روز کاری بسته/,
      );
      const closeKey = id(),
        closeBody = { year: year.id, reason: 'پایان دورهٔ آزمایشی' };
      const close = await op('fiscalClose', closeBody, closeKey);
      assert.deepEqual(await op('fiscalClose', closeBody, closeKey), close);
      assert.equal((await c('op/open', { opening: 0 }, id())).status, 403);
      const closed = (await c('fiscal-year/' + year.id)).data;
      const projected = (await c('fiscal-year/' + next.id)).data;
      const snap = closed.year.close_snapshot;
      assert.equal(projected.opening.through, status.today);
      assert.deepEqual(projected.opening.carry, snap.carry);
      assert.deepEqual(projected.opening.stock, snap.stock);
      assert.deepEqual(projected.opening.cheques, snap.cheques);
      assert(snap.cheques.some((q) => q.id === String(pending.id)));
      assert.equal(
        snap.carry.reduce((sum, row) => sum + BigInt(row.debit) - BigInt(row.credit), 0n),
        0n,
      );
      await op('fiscalReopen', { year: year.id, reason: 'کنترل دوباره' });
      assert.equal((await c('data/fiscalStatus')).data[0].usable, true);
      await op('open', { opening: 0 });
      await op('close', { counted: 0 });
    }
  },
);
