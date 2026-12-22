import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';

test('training organizations keep scoped databases, membership and context separate', async () => {
  const root = new URL('../dist/', import.meta.url);
  const { makeOrganizationDemo } = await import(new URL('organization-demo.mjs', root));
  const migrations = await Promise.all(
    (await readdir(new URL('schema/', root)))
      .filter((x) => /^\d{3}.*\.sql$/.test(x))
      .sort()
      .map((name) => readFile(new URL('schema/' + name, root), 'utf8')),
  );
  const demo = await makeOrganizationDemo(migrations);
  try {
    let context = null;
    async function call(path, { body, status = 200, token = context, key, organization } = {}) {
      const headers = {
        ...(token ? { 'X-Midaan-Context': token } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(organization ? { 'X-Midaan-Organization': organization } : {}),
      };
      const res = await demo.api(
        path,
        body === undefined ? { headers } : { headers, method: 'POST', body: JSON.stringify(body) },
      );
      const value = await res.json();
      assert.equal(res.status, status, path + ': ' + JSON.stringify(value));
      return value;
    }
    const created = (path, body, status = 201) => call(path, { body, status });
    const initial = await call('me');
    assert.equal(initial.username, 'demo-admin');
    assert.equal(initial.organization, null);
    assert.deepEqual(
      (await call('organizations')).map((o) => o.id),
      ['demo-market'],
    );
    await call('data/parties', { status: 403 });
    // A separate creator-owned account does not receive a chamber until assigned.
    const extraAccount = {
      username: 'profile-demo-user',
      password: 'Example-Profiles-Only-1405',
      displayName: 'حساب تمرینی',
    };
    const account = await created('owner/accounts', extraAccount);
    assert.equal(account.chamberCount, 0);
    await created('owner/accounts', extraAccount, 409);
    const protectedCreator = (await call('owner/accounts')).find((p) => p.platformAdmin);
    await created(
      'owner/accounts/' + protectedCreator.id,
      { displayName: 'نام دیگر', active: false },
      403,
    );
    const releases = await call('owner/releases');
    assert.equal(releases.mode, 'demo');
    assert.deepEqual(releases.events, []);
    assert.deepEqual(releases.commits, []);
    assert.equal(releases.current.sha, null);
    assert.equal(releases.current.version, null);
    assert.equal(releases.current.buildAt, null);
    assert(releases.current.changes[0].includes('تمرینی'));
    await call('owner/releases/record', { status: 403, body: {} });
    await call('owner/releases', { status: 403, body: {} });
    assert.deepEqual(await call('owner/releases'), releases);
    await call('owner/backup', { status: 403, body: {} });
    const chamberProfile = {
      name: 'سازمان مستقل تمرینی',
      hallNumber: '۰۳',
      boothNumber: '۰۸',
      address: 'نشانی ساختگی',
      phones: [{ label: 'نمونه', number: '۰۹۱۲-۰۰۰۰۰۰۰' }],
    };
    const alternate = await created('organizations', chamberProfile);
    const path = 'owner/organizations/' + alternate.id;
    const initialDetails = await call(path);
    assert.equal(initialDetails.organization.revision, 0);
    assert.deepEqual(initialDetails.organization.profile.phones, [
      { label: 'نمونه', number: '09120000000' },
    ]);
    assert.deepEqual(initialDetails.organization.profile.hallNumber, '۰۳');
    const changedProfile = { ...chamberProfile, revision: 0, boothNumber: '۱۲' };
    const edited = await created(path, changedProfile);
    assert.equal(edited.revision, 1);
    await created(path, changedProfile, 409);
    await created(
      path,
      { ...changedProfile, revision: 1, image: 'data:image/svg+xml;base64,AAAA' },
      400,
    );
    await created(path + '/members', { username: extraAccount.username, role: 'seller' });
    const editedAccount = await created('owner/accounts/' + account.id, {
      displayName: 'حساب ویرایش‌شده',
      active: false,
    });
    assert.equal(editedAccount.chamberCount, 1);
    const changedDetails = await call(path);
    assert.equal(changedDetails.organization.profile.boothNumber, '۱۲');
    assert.equal(
      changedDetails.people.find((p) => p.username === extraAccount.username).active,
      false,
    );
    assert.equal(
      changedDetails.people.find((p) => p.username === extraAccount.username).displayName,
      'حساب ویرایش‌شده',
    );
    assert(!changedDetails.members.some((p) => p.username === extraAccount.username));
    await created('login', extraAccount, 401);
    await created('owner/accounts/' + account.id, { displayName: 'حساب فعال', active: true });

    const switchTo = async (org) => {
      await created('context/organization', { id: org });
      const catalog = await call('context/years');
      assert.equal(catalog.canSetup, true);
      const selection = await created('context/year', { id: null });
      context = selection.contextToken;
      return context;
    };
    const old = await switchTo('demo-market');
    const existing = await call('data/parties');
    assert(existing.length > 0);
    await switchTo(alternate.id);
    await call('data/parties', { status: 409, token: old });
    assert.deepEqual(await call('data/parties'), []);
    const newParty = 'طرف‌حساب فقط سازمان مستقل';
    const b = { name: newParty };
    await call('op/party', { status: 409, body: b, key: crypto.randomUUID() });
    const management = (path, body, status = 201) =>
      call('op/' + path, { status, body, key: crypto.randomUUID() });
    const dates = await call('context/years');
    const end = dates.status.today;
    const createYear = { name: 'سال آزمایشی سازمان مستقل', starts: end, ends: end };
    const { id: year } = await created(
      'owner/organizations/' + alternate.id + '/years',
      createYear,
    );
    const ownerDetails = await call('owner/organizations/' + alternate.id);
    assert.deepEqual(
      ownerDetails.years.map((y) => y.name),
      [createYear.name],
    );
    assert.equal((await call('me')).organization.id, alternate.id);
    await management('fiscalActivate', { year });
    await management('party', { name: 'نباید با انتخاب قبلی ثبت شود' }, 409);
    const yearPick = await created('context/year', { id: String(year) });
    assert.equal(yearPick.period.mode, 'work');
    context = yearPick.contextToken;
    const creatorChamber = await call('dashboard/chamber');
    assert.equal(creatorChamber.hallNumber, '۰۳');
    assert.equal(creatorChamber.boothNumber, '۱۲');
    assert.equal(creatorChamber.privateDetails.address, 'نشانی ساختگی');
    assert.equal(creatorChamber.privateDetails.peopleCount, 2);
    await call('dashboard/chamber', { token: old, status: 409 });

    await management('party', b);
    assert.deepEqual(
      (await call('data/parties')).map((p) => p.name),
      [newParty],
    );
    const noteKey = crypto.randomUUID(),
      notesBody = { action: 'create', text: 'فقط سازنده', reminderOn: end };
    const note = await call('dashboard-planner/notes', {
      status: 201,
      body: notesBody,
      key: noteKey,
    });
    assert.deepEqual(
      await call('dashboard-planner/notes', { status: 201, body: notesBody, key: noteKey }),
      note,
    );
    assert.equal((await call('dashboard-planner')).notes.length, 1);
    const manager = { username: 'another-manager', password: 'Example-Manager-Only-1405' };
    await created('owner/organizations/' + alternate.id + '/members', {
      ...manager,
      role: 'admin',
    });
    await created('login', manager);
    await created('context/organization', { id: alternate.id });
    context = (await created('context/year', { id: String(year) })).contextToken;
    const managerChamber = await call('dashboard/chamber');
    assert.equal(managerChamber.boothNumber, '۱۲');
    assert(!('privateDetails' in managerChamber));
    await call('owner/accounts', { status: 403 });
    await call('owner/releases', { status: 403 });
    await call('owner/releases/record', { status: 403, body: {} });
    await created(
      'owner/accounts/' + account.id,
      { displayName: 'تغییر غیرمجاز', active: false },
      403,
    );
    await call('owner/backup', { status: 403, body: {} });
    await created(path, { ...changedProfile, revision: 1 }, 403);
    await call('owner/organizations/' + alternate.id, { status: 403 });
    await call('owner/organizations/' + alternate.id + '/years', { status: 403, body: createYear });
    await call('owner/organizations/' + alternate.id + '/members', {
      status: 403,
      body: { username: 'demo-seller', role: 'admin' },
    });
    await management('fiscalCreate', createYear, 403);
    await management(
      'user',
      { username: 'not-allowed', password: 'Example-Only-1405', role: 'admin' },
      403,
    );
    assert.deepEqual((await call('dashboard-planner')).notes, []);
    await created('login', { username: 'demo-admin', password: 'Demo-Midaan-1405' });

    await switchTo('demo-market');
    assert(!(await call('data/parties')).some((p) => p.name === newParty));
    await created('context/organization', { id: alternate.id });
    const reentered = await created('context/year', { id: String(year) });
    context = reentered.contextToken;
    await management('closeDay', { note: 'پایان روز محیط تمرین' });
    await management('fiscalClose', { year, reason: 'پایان سال محیط تمرین' });
    const archived = await created('context/year', { id: String(year) });
    assert.equal(archived.period.mode, 'archive');
    context = archived.contextToken;
    const archive = await call('fiscal-year/' + year);
    assert.equal(archive.year.name, 'سال آزمایشی سازمان مستقل');
    await call('data/parties', { status: 403 });
    await management('party', { name: 'نباید در بایگانی ثبت شود' }, 403);
    const signup = { username: 'new-demo-member', password: 'Example-Only-1405' };
    await created('register', signup);
    assert.deepEqual(await call('organizations'), []);
    await created('context/organization', { id: alternate.id }, 403);
    await created('login', { username: 'demo-admin', password: 'Demo-Midaan-1405' });
    await created('context/organization', { id: alternate.id });
    await created('organizations/members', { username: signup.username, role: 'warehouse' }, 409);
    await call('organizations/members', {
      status: 201,
      body: { username: signup.username, role: 'warehouse' },
      organization: alternate.id,
    });
    await created('login', signup);
    assert.deepEqual(
      (await call('organizations')).map((o) => [o.id, o.role]),
      [[alternate.id, 'warehouse']],
    );
    await created('context/organization', { id: alternate.id });
    await created('context/year', { id: null }, 403);
    await created('context/year', { id: String(year) }, 403);
  } finally {
    await demo.close();
  }
});
