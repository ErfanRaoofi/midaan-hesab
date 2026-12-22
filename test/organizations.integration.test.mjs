import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const base = process.env.MIDAAN_TEST_URL;
const secret = process.env.MIDAAN_TEST_PASSWORD;
const platformUser = process.env.MIDAAN_TEST_PLATFORM_USER ?? 'admin';

function browserSession() {
  let cookie = '',
    contextToken = null;
  async function call(path, { body, context = contextToken, idempotencyKey } = {}) {
    const res = await fetch(base + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(context ? { 'X-Midaan-Context': context } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const session = res.headers.get('set-cookie');
    if (session) cookie = session.split(';', 1)[0];
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }
  async function checked(path, status, opts) {
    const res = await call(path, opts);
    assert.equal(res.status, status, path + ': ' + JSON.stringify(res.data));
    return res.data;
  }
  const get = (path, opts) => checked(path, 200, opts);
  const post = (path, body, opts) => checked(path, 201, { ...opts, body });
  return {
    call,
    get,
    post,
    token: () => contextToken,
    selectOrg: async (id) => {
      const info = await post('context/organization', { id });
      assert.equal(info.organization.id, id);
      assert.equal(info.period, null);
      contextToken = null;
      return info.organization;
    },
    selectYear: async (id) => {
      const info = await post('context/year', { id });
      assert.equal(typeof info.contextToken, 'string');
      assert(info.contextToken.length > 0);
      contextToken = info.contextToken;
      return info;
    },
    op: (action, body, key = randomUUID()) => post('op/' + action, body, { idempotencyKey: key }),
  };
}
const assertDenied = (response, label) => {
  assert(
    [400, 401, 403, 404, 409].includes(response.status),
    label + ': ' + JSON.stringify(response),
  );
};
function assertIdentity(identity, username, admin) {
  assert.equal(identity.username, username);
  assert.equal(identity.platformAdmin, admin);
  assert.equal(identity.organization, null);
  assert.equal(identity.period, null);
  assert.equal(identity.contextToken, null);
}
const offset = (day, n) =>
  new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

test(
  'PostgreSQL: sign-up, isolated organizations, role/year activation and archive',
  { skip: !base || !secret },
  async () => {
    const suffix = randomUUID().slice(0, 8);
    const platform = browserSession(),
      member = browserSession(),
      tenantAdmin = browserSession(),
      anonymous = browserSession();
    const username = 'tenant-' + suffix,
      administrator = 'tenant-admin-' + suffix,
      password = 'Tenant-fixture-' + suffix + '!';
    assertDenied(await anonymous.call('data/parties'), 'anonymous business data');
    assertIdentity(
      await platform.post('login', { username: platformUser, password: secret }),
      platformUser,
      true,
    );
    assertIdentity(await member.post('register', { username, password }), username, false);
    assertIdentity(
      await tenantAdmin.post('register', { username: administrator, password }),
      administrator,
      false,
    );
    assert.deepEqual(
      await member.get('organizations'),
      [],
      'registration must not create membership',
    );
    assertDenied(
      await member.call('organizations', { body: { name: 'غیرمجاز ' + suffix } }),
      'non-platform create organization',
    );

    const orgA = await platform.post('organizations', { name: 'سازمان الف ' + suffix });
    const orgB = await platform.post('organizations', { name: 'سازمان ب ' + suffix });
    const hidden = await platform.post('organizations', { name: 'سازمان بدون عضویت ' + suffix });
    assert.equal(typeof orgA.id, 'string');
    assert.equal(typeof orgB.id, 'string');
    assert.notEqual(orgA.id, orgB.id);
    assert.notEqual(orgA.id, hidden.id);
    assert.equal(orgA.role, 'admin');
    assertDenied(
      await member.call('context/organization', { body: { id: orgA.id } }),
      'unassigned organization',
    );
    const allowed = (await platform.get('organizations')).map((o) => o.id);
    assert(allowed.includes(orgA.id) && allowed.includes(orgB.id) && allowed.includes(hidden.id));

    const partyRequestKey = randomUUID();
    const populate = async (organization, label, role, rate) => {
      assert.equal((await platform.selectOrg(organization.id)).role, 'admin');
      assertDenied(
        await platform.call('data/parties'),
        'organization chosen but no operational context',
      );
      const boot = await platform.get('context/years');
      assert.equal(boot.canSetup, true);
      assert.deepEqual(boot.years, []);
      const today = boot.status.today;
      assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
      await platform.selectYear(null);
      const fiscal = await platform.op('fiscalCreate', {
        name: 'سال آزمایشی ' + suffix,
        starts: offset(today, -30),
        ends: today,
      });
      const later = await platform.op('fiscalCreate', {
        name: 'سال بعد ' + suffix,
        starts: offset(today, 1),
        ends: offset(today, 60),
      });
      await platform.op('fiscalActivate', { year: fiscal.id });
      const setupContext = platform.token();
      const work = await platform.selectYear(String(fiscal.id));
      assert.equal(work.organization.id, organization.id);
      assert.equal(work.period.id, String(fiscal.id));
      assert.equal(work.period.mode, 'work');
      assert.notEqual(
        work.contextToken,
        setupContext,
        'new business context requires a fresh scope token',
      );
      assertDenied(
        await platform.call('data/parties', { context: setupContext }),
        'bootstrap token after choosing year',
      );
      assertDenied(
        await platform.call('context/year', { body: { id: null } }),
        'cannot bypass a configured fiscal year',
      );
      await platform.post('organizations/members', { username, role });

      const partyName = 'طرف حساب ' + label + ' ' + suffix;
      const party = await platform.op('party', { name: partyName }, partyRequestKey);
      const product = await platform.op('product', {
        code: 'ISOLATED-' + suffix,
        name: 'کالا ' + label,
      });
      const lot = await platform.op('lot', {
        kind: 'consignment',
        product: product.id,
        owner: party.id,
        grams: 4000,
      });
      await platform.op('open', { opening: 0 });
      const invoice = await platform.op('sale', {
        buyer: party.id,
        received: 0,
        lines: [{ lot: lot.id, grams: 2000, price: rate }],
      });
      await platform.op('close', { counted: 0 });
      assert.equal((await platform.get('invoice/' + invoice.id)).total, String(2 * rate));
      return { today, party, partyName, product, invoice, fiscal, later };
    };
    const a = await populate(orgA, 'الف', 'accountant', 1000);
    const b = await populate(orgB, 'ب', 'warehouse', 2500);
    await platform.post('organizations/members', { username: administrator, role: 'admin' });
    assert.equal((await tenantAdmin.selectOrg(orgB.id)).role, 'admin');
    assert.equal((await tenantAdmin.selectYear(String(b.fiscal.id))).platformAdmin, false);
    assertDenied(
      await tenantAdmin.call('organizations', { body: { name: 'فراتر از اختیار ' + suffix } }),
      'organization admin is not a platform admin',
    );
    assertDenied(
      await tenantAdmin.call('context/organization', { body: { id: orgA.id } }),
      'organization admin does not gain access to other organizations',
    );
    assert.equal(String(a.party.id), String(b.party.id), 'tenant party identities can overlap');
    assert.equal(
      String(a.product.id),
      String(b.product.id),
      'tenant product identities can overlap',
    );
    assert.equal(
      String(a.invoice.id),
      String(b.invoice.id),
      'tenant invoice identities can overlap',
    );
    assert.deepEqual(
      (await member.get('organizations')).map((o) => [o.id, o.role]).sort(),
      [
        [orgA.id, 'accountant'],
        [orgB.id, 'warehouse'],
      ].sort(),
    );
    assertDenied(
      await member.call('context/organization', { body: { id: hidden.id } }),
      'another existing organization never assigned',
    );

    assert.equal((await member.selectOrg(orgA.id)).role, 'accountant');
    assert.equal((await member.get('context/years')).canSetup, false);
    const workA = await member.selectYear(String(a.fiscal.id));
    const tokenA = workA.contextToken;
    const partiesA = await member.get('data/parties');
    assert(partiesA.some((row) => row.name === a.partyName));
    assert(!partiesA.some((row) => row.name === b.partyName));
    const invoiceA = await member.get('invoice/' + a.invoice.id);
    assert.equal(invoiceA.total, '2000');
    assert(!JSON.stringify(invoiceA).includes(b.partyName));
    assertDenied(await member.call('data/parties', { context: null }), 'missing context header');
    assertDenied(
      await member.call('data/parties', { context: platform.token() }),
      'token copied from a different authenticated session',
    );
    assertDenied(
      await member.call('organizations/members', { body: { username, role: 'admin' } }),
      'accountant cannot grant membership',
    );

    assert.equal((await member.selectOrg(orgB.id)).role, 'warehouse');
    assertDenied(
      await member.call('data/parties', { context: tokenA }),
      'old organization token invalid after changing organization',
    );
    const workB = await member.selectYear(String(b.fiscal.id));
    assert.notEqual(workB.contextToken, tokenA);
    assert.equal(workB.period.mode, 'work');
    const partiesB = await member.get('data/parties');
    assert(partiesB.some((row) => row.name === b.partyName));
    assert(!partiesB.some((row) => row.name === a.partyName));
    assertDenied(await member.call('data/invoices'), 'warehouse invoice list');
    assertDenied(await member.call('invoice/' + b.invoice.id), 'warehouse direct invoice read');
    assertDenied(await member.call('data/balances'), 'warehouse ledger read');

    await platform.selectOrg(orgA.id);
    await platform.selectYear(String(a.fiscal.id));
    await platform.op('closeDay', { note: 'پایان روز آزمایش' });
    await platform.op('fiscalClose', { year: a.fiscal.id, reason: 'پایان سال آزمایش' });
    const staleWork = platform.token();
    const archive = await platform.selectYear(String(a.fiscal.id));
    assert.equal(archive.period.mode, 'archive');
    assert.notEqual(archive.contextToken, staleWork);
    assertDenied(
      await platform.call('data/parties'),
      'archive has no access to global business datasets',
    );
    assertDenied(
      await platform.call('data/invoices'),
      'unscoped invoices are not an archive report',
    );
    assertDenied(
      await platform.call('fiscal-year/' + a.later.id),
      'cannot open a different fiscal period from the archive context',
    );
    assertDenied(
      await platform.call('op/party', {
        body: { name: 'نباید ثبت شود ' + suffix },
        idempotencyKey: randomUUID(),
      }),
      'archive mutation',
    );
    const review = await platform.get('fiscal-year/' + a.fiscal.id);
    assert.equal(String(review.year.id), String(a.fiscal.id));
    assert(review.year.closed_at);
    assertDenied(
      await platform.call('data/fiscalStatus', { context: staleWork }),
      'stale live token after entering archive',
    );
    assert(
      (await member.get('data/parties')).some((row) => row.name === b.partyName),
      'closing an unrelated organization does not affect a live context',
    );
  },
);

test(
  'PostgreSQL: initial balance with old cheques and new parties posts atomically and only once',
  { skip: !base || !secret },
  async () => {
    const suffix = randomUUID().slice(0, 8),
      c = browserSession(),
      seller = browserSession();
    await c.post('login', { username: platformUser, password: secret });
    const org = await c.post('organizations', { name: 'افتتاحیه آزمایشی ' + suffix });
    await c.selectOrg(org.id);
    await c.selectYear(null);
    const today = (await c.get('context/years')).status.today;
    const empty = { note: 'افتتاحیه', entries: [], cheques: [], parties: [] };
    const attempt = (body, key = randomUUID()) =>
      c.call('op/openingImport', { body, idempotencyKey: key });
    assertDenied(await attempt(empty), 'requires active fiscal year');
    const year = await c.op('fiscalCreate', {
      name: 'دورهٔ آزمایشی',
      starts: today,
      ends: offset(today, 30),
    });
    await c.op('fiscalActivate', { year: year.id });
    await c.selectOrg(org.id);
    await c.selectYear(String(year.id));
    const bank = (
      await c.op('bankAccountCreate', {
        code: 'OPEN-A',
        label: 'بانک اصلی',
        bankName: 'بانک آزمون',
      })
    ).id;
    const wrongBank = (await c.op('bankAccountCreate', { code: 'OPEN-B', label: 'بانک دوم' })).id;
    const name = 'خریدار افتتاحیه ' + suffix,
      owner = 'صاحب‌بار افتتاحیه ' + suffix;
    const body = {
      ...empty,
      parties: [
        { key: 'new:1', role: 'buyer', name, code: 'OPEN-1' },
        { key: 'new:2', role: 'owner', name: owner, code: 'OPEN-2' },
      ],
      entries: [
        { account: 'receivable', party: 'new:1', side: 'debit', amount: 120000 },
        { account: 'payable', party: 'new:2', side: 'credit', amount: 40000 },
        { account: 'bank', bankAccount: bank, side: 'debit', amount: 100000 },
        { account: 'opening', side: 'credit', amount: 180000 },
      ],
      cheques: [
        {
          direction: 'in',
          ref: 'OLD-IN',
          due: offset(today, -1),
          party: 'new:1',
          amount: 50000,
          bankName: 'بانک مشتری',
        },
        {
          direction: 'out',
          ref: 'OLD-OUT',
          due: offset(today, 10),
          party: 'new:2',
          amount: 30000,
          bankAccount: bank,
        },
      ],
    };
    const sellerName = 'openseller-' + suffix,
      sellerPass = 'Fixture-seller-' + suffix + '!';
    await seller.post('register', { username: sellerName, password: sellerPass });
    await c.post(
      'organizations/members',
      { username: sellerName, role: 'seller' },
      { organization: org.id },
    );
    await seller.selectOrg(org.id);
    await seller.selectYear(String(year.id));
    assertDenied(
      await seller.call('op/openingImport', { body, idempotencyKey: randomUUID() }),
      'seller cannot import',
    );
    assertDenied(
      await c.call('op/manual', {
        body: { opening: true, note: 'دور زدن افتتاحیه', entries: body.entries },
        idempotencyKey: randomUUID(),
      }),
      'legacy route cannot create another opening',
    );
    for (const broken of [
      { ...body, entries: body.entries.slice(0, -1) },
      { ...body, cheques: [body.cheques[0], { ...body.cheques[1], due: '2026-02-31' }] },
      { ...body, cheques: [body.cheques[0], { ...body.cheques[1], ref: body.cheques[0].ref }] },
      { ...body, cheques: [body.cheques[0], { ...body.cheques[1], bankAccount: 999999999 }] },
      {
        ...body,
        cheques: [
          body.cheques[0],
          { ...body.cheques[1], bankAccount: undefined, bankName: 'بانک بدون حساب' },
        ],
      },
      { ...body, cheques: [body.cheques[0], { ...body.cheques[1], party: 'new:3' }] },
    ])
      assert.equal((await attempt(broken)).status, 400);
    assert(!(await c.get('data/parties')).some((p) => [name, owner].includes(p.name)));
    assert.deepEqual(await c.get('data/journal'), []);
    assert.deepEqual(await c.get('data/cheques'), []);
    const keys = [randomUUID(), randomUUID()],
      results = await Promise.all(keys.map((key) => attempt(body, key)));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 400]);
    const winner = results.findIndex((r) => r.status === 201),
      saved = results[winner].data;
    assert.deepEqual((await attempt(body, keys[winner])).data, saved);
    assert.equal((await attempt({ ...body, note: 'سند دیگر' }, keys[winner])).status, 409);
    assert.equal((await attempt(body)).status, 400);
    assert.deepEqual(
      (await c.get('data/journal')).map((x) => [x.id, x.source, x.debit, x.credit]),
      [[saved.id, 'opening_import', '300000', '300000']],
    );
    const lines = await c.get('journal/' + saved.id);
    assert.equal(lines.length, 8);
    const reconciliation = await c.call('bank-reconciliation', {
      body: {
        from: today,
        through: today,
        scope: 'bank_account',
        statementBasis: 'individual_account',
        accountId: bank,
        statementOpening: '100000',
        statementDeposits: '0',
        statementWithdrawals: '0',
        statementClosing: '100000',
      },
    });
    assert.equal(reconciliation.status, 200, JSON.stringify(reconciliation.data));
    assert.equal(reconciliation.data.status, 'aggregate_totals_match');
    assert.deepEqual(reconciliation.data.book.daily, []);
    const statement = await c.op('bankStatementRecord', {
      accountId: bank,
      day: today,
      reference: 'ST-FIXTURE',
      direction: 'deposit',
      amount: 100000,
    });
    const candidates = await c.call('bank-statement/candidates', {
      body: { statementId: statement.id, from: today, through: today },
    });
    assert.equal(candidates.status, 200, JSON.stringify(candidates.data));
    assert.deepEqual(candidates.data.candidates, []);
    assertDenied(
      await c.call('op/bankStatementLink', {
        body: {
          statementId: statement.id,
          journalLineId: lines.find((l) => l.account === 'bank').id,
        },
        idempotencyKey: randomUUID(),
      }),
      'initial position is not a statement movement',
    );
    assert.deepEqual(await c.get('data/payments'), []);
    assert.deepEqual(await c.get('data/shifts'), []);
    const cheques = await c.get('data/cheques'),
      incoming = cheques.find((q) => q.ref === 'OLD-IN'),
      outgoing = cheques.find((q) => q.ref === 'OLD-OUT');
    assert.equal(incoming.opening_journal_id, saved.id);
    assert.equal(outgoing.opening_journal_id, saved.id);
    assert.deepEqual(
      [incoming.state, incoming.due, outgoing.state, outgoing.opening_bank_account_id],
      ['received', offset(today, -1), 'issued', bank],
    );
    const balance = async (account, party) =>
      (await c.get('data/balances')).find(
        (x) => x.account === account && (!party || x.party === party),
      )?.balance;
    assert.equal(await balance('receivable', name), '120000');
    assert.equal(await balance('payable', owner), '-40000');
    assert.equal(await balance('bank'), '100000');
    assert.equal(await balance('cheque'), '50000');
    assert.equal(await balance('issued_cheque', owner), '-30000');
    assertDenied(
      await c.call('op/chequeEvent', {
        body: { cheque: outgoing.id, state: 'paid', bankAccount: wrongBank },
        idempotencyKey: randomUUID(),
      }),
      'old outgoing cheque bank mismatch',
    );
    await c.op('chequeEvent', { cheque: incoming.id, state: 'collection' });
    await c.op('chequeEvent', { cheque: incoming.id, state: 'cleared', bankAccount: bank });
    await c.op('chequeEvent', { cheque: outgoing.id, state: 'paid' });
    assert.equal(await balance('receivable', name), '120000');
    assert.equal(await balance('payable', owner), '-40000');
    assert.equal(await balance('bank'), '120000');
    assert.deepEqual(
      (await c.get('data/bankAccounts')).map((row) => [row.id, row.balance]).sort(),
      [
        [bank, '120000'],
        [wrongBank, '0'],
      ].sort(),
    );
    const other = await c.post('organizations', { name: 'حجرهٔ جدا ' + suffix });
    await c.selectOrg(other.id);
    await c.selectYear(null);
    const year2 = await c.op('fiscalCreate', {
      name: 'دورهٔ جدا',
      starts: today,
      ends: offset(today, 30),
    });
    await c.op('fiscalActivate', { year: year2.id });
    await c.selectOrg(other.id);
    await c.selectYear(String(year2.id));
    assert.deepEqual(await c.get('data/cheques'), []);
    assert.deepEqual(await c.get('data/journal'), []);
  },
);

test(
  'PostgreSQL: creator-only chamber setup and private planner with Tehran week boundaries',
  { skip: !base || !secret },
  async () => {
    const suffix = randomUUID().slice(0, 8),
      owner = browserSession(),
      manager = browserSession(),
      seller = browserSession();
    await owner.post('login', { username: platformUser, password: secret });
    const image =
      'data:image/jpeg;base64,' +
      (await readFile(new URL('./fixtures/chamber-photo.jpg', import.meta.url))).toString('base64');
    const profile = {
      name: 'دفتر الف ' + suffix,
      hallNumber: '۰۲',
      boothNumber: '۰۱۱',
      address: 'آدرس نمونهٔ الف',
      phones: [
        { label: 'دفتر', number: '۰۲۱-۲۲۲۲۲۲۲۲' },
        { label: 'حسابدار', number: '+۹۸ ۹۱۲ ۰۰۰ ۰۰۰۰' },
      ],
      image,
    };
    const first = await owner.post('organizations', profile),
      second = await owner.post('organizations', { name: 'دفتر ب ' + suffix });

    const user = 'manager-' + suffix,
      sellerName = 'sellerscope-' + suffix,
      pwd = 'Fixture-Only-' + suffix + '!';
    const route = (org, path = '') => 'owner/organizations/' + org.id + path;
    assert.equal(
      (await owner.post(route(first, '/members'), { username: user, password: pwd, role: 'admin' }))
        .role,
      'admin',
    );
    await owner.post(route(second, '/members'), { username: user, role: 'admin' });
    await owner.post(route(first, '/members'), {
      username: sellerName,
      password: pwd,
      role: 'seller',
    });
    assertDenied(
      await owner.call(route(first, '/members'), {
        body: { username: user, password: pwd, role: 'seller' },
      }),
      'existing password cannot be overwritten by role assignment',
    );
    await owner.selectOrg(second.id);
    await owner.selectYear(null);
    const today = (await owner.get('context/years')).status.today;
    const firstYear = await owner.post(route(first, '/years'), {
      name: 'سال اول',
      starts: today,
      ends: offset(today, 20),
    });
    const secondYear = await owner.post(route(second, '/years'), {
      name: 'سال دوم',
      starts: today,
      ends: offset(today, 20),
    });
    assert.equal(
      (await owner.get('me')).organization.id,
      second.id,
      'owner console must not change active tenant',
    );
    assert.deepEqual(
      (await owner.get(route(first))).years.map((y) => y.name),
      ['سال اول'],
    );
    assert.deepEqual(
      (await owner.get(route(second))).years.map((y) => y.name),
      ['سال دوم'],
    );
    const loaded = (await owner.get(route(first))).organization;
    assert.equal(loaded.revision, 0);
    assert.equal(loaded.profile.image, image);
    assert.deepEqual(
      loaded.profile.phones.map((p) => p.number),
      ['02122222222', '+989120000000'],
    );
    assert.equal((await owner.get(route(second))).organization.profile.image, null);
    assert(!('profile' in (await owner.get('organizations')).find((o) => o.id === first.id)));
    assert.equal(
      (
        await owner.call(route(first), {
          body: {
            ...profile,
            revision: 0,
            phones: [
              { label: 'دفتر', number: '۰۰۹۸۹۱۲۰۰۰۰۰۰۰' },
              { label: 'تکراری', number: '+989120000000' },
            ],
          },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await owner.call(route(first), {
          body: { ...profile, revision: 0, image: 'data:image/svg+xml;base64,AAAA' },
        })
      ).status,
      400,
    );
    assert.equal(
      (await owner.call(route(first), { body: { ...profile, revision: 0, name: second.name } }))
        .status,
      409,
    );
    const edit = {
      ...profile,
      revision: 0,
      name: 'دفتر بازنام‌گذاری‌شده ' + suffix,
      boothNumber: '۰۱۲',
      image: null,
    };
    const savedChamber = await owner.post(route(first), edit);
    assert.equal(savedChamber.revision, 1);
    assert.equal(
      (await owner.call(route(first), { body: { ...profile, revision: 0 } })).status,
      409,
    );
    const updated = await owner.get(route(first));
    assert.equal(updated.organization.name, edit.name);
    assert.equal(updated.organization.profile.image, null);
    assert.equal(updated.organization.profile.boothNumber, '۰۱۲');
    assert.equal((await owner.get('me')).organization.id, second.id);
    assert(updated.people.some((p) => p.username === sellerName && p.active));
    assert(!(await owner.get(route(second))).people.some((p) => p.username === sellerName));
    assertDenied(
      await owner.call(route(first, '/years'), {
        body: { name: 'هم‌پوشان', starts: today, ends: today },
      }),
      'overlapping year',
    );
    await manager.post('login', { username: user, password: pwd });
    await manager.selectOrg(first.id);
    await manager.selectYear(null);
    for (const [path, opts] of [
      [route(first), {}],
      [route(first), { body: { ...profile, revision: 1 } }],
      [
        route(first, '/years'),
        { body: { name: 'غیرمجاز', starts: offset(today, 21), ends: offset(today, 29) } },
      ],
      [route(first, '/members'), { body: { username: sellerName, role: 'admin' } }],
      ['organizations/members', {}],
      ['organizations/members', { body: { username: sellerName, role: 'admin' } }],
      [
        'op/fiscalCreate',
        {
          body: { name: 'قدیمی', starts: offset(today, 21), ends: offset(today, 28) },
          idempotencyKey: randomUUID(),
        },
      ],
    ])
      assertDenied(await manager.call(path, opts), path);
    await manager.op('fiscalActivate', { year: firstYear.id });
    await manager.selectOrg(first.id);
    await manager.selectYear(String(firstYear.id));
    assertDenied(
      await manager.call('op/user', {
        body: { username: 'forged-' + suffix, password: pwd, role: 'admin' },
        idempotencyKey: randomUUID(),
      }),
      'tenant manager cannot create and assign a user',
    );
    await owner.op('fiscalActivate', { year: secondYear.id });
    await owner.selectOrg(second.id);
    await owner.selectYear(String(secondYear.id));
    await owner.selectOrg(first.id);
    await owner.selectYear(String(firstYear.id));
    await seller.post('login', { username: sellerName, password: pwd });
    await seller.selectOrg(first.id);
    await seller.selectYear(String(firstYear.id));

    const ownerCard = await owner.get('dashboard/chamber');
    assert.equal(ownerCard.name, edit.name);
    assert.equal(ownerCard.boothNumber, '۰۱۲');
    assert.equal(ownerCard.privateDetails.address, profile.address);
    assert.equal(ownerCard.privateDetails.phones[0].number, '02122222222');
    const managerCard = await manager.get('dashboard/chamber');
    assert.deepEqual(managerCard, {
      name: edit.name,
      hallNumber: '۰۲',
      boothNumber: '۰۱۲',
      image: null,
    });
    assert.deepEqual(await seller.get('dashboard/chamber'), managerCard);
    assertDenied(
      await seller.call('dashboard/chamber', { context: 'stale-fixture-context' }),
      'a stale context must not read the chamber dashboard',
    );
    await owner.selectOrg(second.id);
    await owner.selectYear(String(secondYear.id));
    const secondCard = await owner.get('dashboard/chamber');
    assert.equal(secondCard.name, second.name);
    assert.deepEqual(secondCard.privateDetails.phones, []);
    assert.equal(secondCard.image, null);
    await owner.selectOrg(first.id);
    await owner.selectYear(String(firstYear.id));
    const otherName = 'separate-' + suffix,
      other = browserSession(),
      tempName = 'نام آزمایشی';
    assert.equal((await manager.call('owner/accounts')).status, 403);
    assert.equal(
      (await manager.call('owner/accounts', { body: { username: otherName, password: pwd } }))
        .status,
      403,
    );
    const created = await owner.post('owner/accounts', {
      username: otherName,
      password: pwd,
      displayName: tempName,
    });
    assert.equal('digest' in created || 'password' in created, false);
    assert.equal(
      (await owner.get('owner/accounts')).find((x) => x.username === otherName).chamberCount,
      0,
    );
    assert.equal(
      (
        await owner.call('owner/accounts', {
          body: { username: otherName.toUpperCase(), password: pwd },
        })
      ).status,
      409,
    );
    await other.post('login', { username: otherName, password: pwd });
    assert.deepEqual(await other.get('organizations'), []);
    await owner.post('owner/organizations/' + first.id + '/members', {
      username: otherName,
      role: 'seller',
    });
    assert.deepEqual(
      (await other.get('organizations')).map((o) => o.id),
      [first.id],
    );
    assert.equal(
      (
        await manager.call('owner/accounts/' + created.id, {
          body: { active: false, displayName: tempName },
        })
      ).status,
      403,
    );
    const founder = (await owner.get('owner/accounts')).find((a) => a.platformAdmin);
    assert.equal(
      (await owner.call('owner/accounts/' + founder.id, { body: { active: false } })).status,
      403,
    );
    await owner.post('owner/accounts/' + created.id, {
      displayName: 'نام ویرایش‌شده',
      active: false,
    });
    assert.equal((await other.call('organizations')).status, 401);
    assert.equal(
      (await other.call('login', { body: { username: otherName, password: pwd } })).status,
      401,
    );
    assert(!(await owner.get(route(first))).members.some((x) => x.username === otherName));
    assert(
      (await owner.get(route(first))).people.some(
        (x) => x.username === otherName && x.active === false,
      ),
    );
    assert(!(await owner.get(route(second))).people.some((x) => x.username === otherName));
    await owner.post('owner/accounts/' + created.id, {
      displayName: 'نام ویرایش‌شده',
      active: true,
    });
    assert.equal(
      (await other.call('organizations')).status,
      401,
      'enabling does not revive the old session',
    );
    await other.post('login', { username: otherName, password: pwd });
    assert.deepEqual(
      (await other.get('organizations')).map((o) => o.id),
      [first.id],
      'restoring access preserves membership',
    );
    assert.equal(
      (await owner.get('owner/accounts')).find((a) => a.id === created.id).displayName,
      'نام ویرایش‌شده',
    );

    const postNote = (session, body, key = randomUUID()) =>
      session.post('dashboard-planner/notes', body, { idempotencyKey: key });
    const note = { action: 'create', text: 'فقط سازنده ' + suffix, reminderOn: today },
      key = randomUUID();
    const saved = await postNote(owner, note, key);
    assert.deepEqual(await postNote(owner, note, key), saved);
    assert.equal((await owner.get('dashboard-planner')).notes.length, 1);
    assert.equal((await manager.get('dashboard-planner')).notes.length, 0);
    assertDenied(
      await manager.call('dashboard-planner/notes', {
        body: { action: 'dismiss', id: saved.id },
        idempotencyKey: randomUUID(),
      }),
      'another actor cannot dismiss the private reminder',
    );
    await postNote(owner, { action: 'dismiss', id: saved.id });
    const after = await owner.get('dashboard-planner');
    assert.equal(
      after.notes[0].text,
      note.text,
      'checking off a reminder does not delete the note',
    );
    assert.deepEqual(after.reminders, []);
    assertDenied(
      await owner.call('dashboard-planner/notes', {
        body: { action: 'create', text: 'نامعتبر', reminderOn: offset(today, -1) },
        idempotencyKey: randomUUID(),
      }),
      'past reminder',
    );
    const subject = await owner.op('party', { name: 'طرف چک ' + suffix });
    const cheques = [
      [-1, 'past'],
      [0, 'today'],
      [2, 'cleared'],
      [7, 'seven'],
    ];
    for (const [step, ref] of cheques) {
      const issued = await owner.op('cheque', {
        party: subject.id,
        ref,
        amount: 2000,
        due: offset(today, step),
        direction: 'in',
      });
      if (ref === 'cleared') {
        await owner.op('chequeEvent', { cheque: issued.id, state: 'collection' });
        await owner.op('chequeEvent', { cheque: issued.id, state: 'cleared' });
      }
    }
    await owner.op('cheque', {
      party: subject.id,
      ref: 'out',
      amount: 2000,
      due: offset(today, 1),
      direction: 'out',
      bankName: 'بانک تمرین',
    });
    let one;
    for (let i = 0; i < 98; i++)
      one = await owner.op('cheque', {
        party: subject.id,
        ref: 'bulk-' + i,
        amount: 2000,
        due: offset(today, 1 + (i % 5)),
        direction: 'in',
      });
    await owner.op('cheque', {
      party: subject.id,
      ref: 'six',
      amount: 2000,
      due: offset(today, 6),
      direction: 'out',
      bankName: 'بانک تمرین',
    });
    const refs = [];
    for (let page = 1; page <= 6; page++) {
      const result = await manager.get('dashboard-planner?chequePage=' + page);
      assert.deepEqual(result.chequePages, { total: 101, page, pages: 6 });
      assert.equal(result.cheques.length, page === 6 ? 1 : 20);
      refs.push(...result.cheques.map((q) => q.ref));
      if (page === 6) assert.equal(result.cheques[0].direction, 'out');
    }
    assert.equal(new Set(refs).size, 101);
    assert.equal(refs[0], 'today');
    assert.equal(refs.at(-1), 'six');
    for (const excluded of ['past', 'cleared', 'seven']) assert(!refs.includes(excluded));
    assert.equal((await manager.call('dashboard-planner?chequePage=0')).status, 400);
    assert.equal((await manager.get('dashboard-planner?chequePage=1000')).chequePages.page, 6);
    await owner.op('chequeEvent', { cheque: one.id, state: 'collection' });
    await owner.op('chequeEvent', { cheque: one.id, state: 'cleared' });
    assert.deepEqual((await manager.get('dashboard-planner?chequePage=6')).chequePages, {
      total: 100,
      page: 5,
      pages: 5,
    });
    const sellerPlanner = await seller.get('dashboard-planner?chequePage=6');
    assert.equal(sellerPlanner.cheques, null);
    assert.equal(sellerPlanner.chequePages, null);
    await postNote(seller, { action: 'create', text: 'یادداشت فروشنده' });
    assert.equal((await seller.get('dashboard-planner')).notes.length, 1);
    assert.equal((await owner.get('dashboard-planner')).notes.length, 1);
    await owner.selectOrg(second.id);
    await owner.selectYear(String(secondYear.id));
    const isolated = await owner.get('dashboard-planner');
    assert.deepEqual([isolated.notes, isolated.reminders, isolated.cheques], [[], [], []]);
  },
);
