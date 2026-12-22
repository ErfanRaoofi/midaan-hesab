import {
  chamberFields,
  chamberRevision,
  emptyChamberProfile,
} from './engine/domain/chamber-profile.js';
import { makeTraining, demoPassword } from './training.mjs';

const roles = new Set(['admin', 'accountant', 'seller', 'warehouse']);
const archives = new Set(['admin', 'accountant']);
const fiscalOperations = new Set([
  'op/fiscalCreate',
  'op/fiscalActivate',
  'op/fiscalClose',
  'op/fiscalReopen',
]);
const legacyId = 'demo-market';
const json = (value, status = 200) =>
  new Response(
    JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? String(v) : v)),
    {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    },
  );
const err = (message, status = 400) => json({ message }, status);
const cookieOnly = 'نشست تمرینی فعال نیست. ابتدا وارد شوید.';
const missingOrg = 'به این سازمان دسترسی ندارید.';
const stale = 'زمینهٔ کاری تغییر کرده است. سازمان و سال مالی را دوباره انتخاب کنید.';
const badPassword = 'رمز تمرینی باید ۱۲ تا ۲۰۰ نویسه باشد.';
const encode = new TextEncoder();
const bytesHex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

function nameOf(raw) {
  return typeof raw === 'string' && /^[a-z0-9._-]{3,40}$/i.test(raw.trim())
    ? raw.trim().toLowerCase()
    : null;
}
function hasPassword(password) {
  return typeof password === 'string' && password.length >= 12 && password.length <= 200;
}
async function signature(password, salt) {
  const key = await crypto.subtle.importKey('raw', encode.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  return bytesHex(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encode.encode(salt), iterations: 60_000 },
      key,
      256,
    ),
  );
}
function bodyOf(opts) {
  try {
    const b = JSON.parse(opts?.body ?? 'null');
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}

/**
 * Browser training only. Each organization has a different PGlite database.
 * This adapter models selection, roles and request isolation without storing
 * training identities or data outside the current browser page.
 */
export async function makeOrganizationDemo(migrations) {
  const organizations = new Map(),
    people = new Map(),
    userRequests = new Map();
  let user = null,
    organization = null,
    period = null,
    contextToken = null,
    sequence = 0;
  let pending = Promise.resolve();

  async function addPerson(username, password, platformAdmin = false) {
    const salt = crypto.randomUUID();
    const person = {
      id: ++sequence,
      username,
      salt,
      digest: await signature(password, salt),
      platformAdmin,
      active: true,
      displayName: '',
    };
    people.set(username, person);
    return person;
  }
  function select(person) {
    user = person;
    organization = null;
    period = null;
    contextToken = null;
  }
  function membership() {
    return organization?.members.get(user?.username);
  }
  function describe(org, person) {
    return { id: org.id, name: org.name, role: org.members.get(person.username).role };
  }
  function profile() {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      platformAdmin: user.platformAdmin,
      organization: membership() ? describe(organization, user) : null,
      period,
      contextToken,
    };
  }
  async function addMember(org, person, role) {
    const actor = await org.training.createActor(person.username, role);
    org.members.set(person.username, { role, actor });
    return actor;
  }
  async function createOrg(id, name, owner, empty) {
    const training = await makeTraining(migrations, { empty });
    try {
      const org = {
        id,
        name,
        training,
        owner: owner.username,
        members: new Map(),
        profile: emptyChamberProfile(),
        revision: 0,
      };
      await addMember(org, owner, 'admin');
      organizations.set(id, org);
      return org;
    } catch (error) {
      await training.close();
      throw error;
    }
  }
  const demoAdmin = await addPerson('demo-admin', demoPassword, true);
  const sample = await createOrg(legacyId, 'حجرهٔ نمونه', demoAdmin, false);
  sample.profile = {
    ...sample.profile,
    hallNumber: '۰۱',
    boothNumber: '۰۷',
    address: 'آدرس نمونه: میدان بار تمرینی، تالار یک',
  };
  try {
    for (const role of ['accountant', 'seller', 'warehouse']) {
      const person = await addPerson('demo-' + role, demoPassword);
      await addMember(sample, person, role);
    }
  } catch (error) {
    await sample.training.close();
    throw error;
  }
  select(demoAdmin);

  async function currentCatalog() {
    const { years, status } = await organization.training.listYears();
    return {
      years: years.map((y) => ({ ...y, id: String(y.id) })),
      status: { ...status, id: status.id == null ? null : String(status.id) },
      canSetup:
        !status.usable &&
        (membership().role === 'admin' || (organization.id === legacyId && !status.enforced)),
    };
  }
  async function apiInternal(path, opts = {}, params = new URLSearchParams()) {
    const headers = new Headers(opts.headers);
    const method = String(opts.method ?? (opts.body === undefined ? 'GET' : 'POST')).toUpperCase();
    const get = method === 'GET',
      post = method === 'POST';
    const b = post ? bodyOf(opts) : null;
    if (path === 'health' && get) return json({ status: 'training' });
    if (path === 'logout' && post) {
      select(null);
      return json({ ok: true });
    }
    if ((path === 'login' || path === 'register') && post) {
      const username = nameOf(b?.username),
        password = b?.password;
      if (path === 'login') {
        const existing = username && people.get(username);
        if (
          !existing?.active ||
          !hasPassword(password) ||
          (await signature(password, existing.salt)) !== existing.digest
        )
          return err('نام کاربری یا رمز نمونه اشتباه است.', 401);
        select(existing);
        return json(profile(), 201);
      }
      if (!username) return err('نام کاربری انگلیسی باید ۳ تا ۴۰ نویسه باشد.');
      if (!hasPassword(password)) return err(badPassword);
      if (people.has(username)) return err('این نام کاربری قبلاً ثبت شده است.', 409);
      select(await addPerson(username, password));
      return json(profile(), 201);
    }
    if (!user) return err(cookieOnly, 401);
    if (path === 'me' && get) return json(profile());
    // The browser-only training environment never claims live deployment history.
    if (path === 'owner/releases' || path === 'owner/releases/record') {
      if (!user.platformAdmin) return err('فقط سازندهٔ سامانه دسترسی دارد.', 403);
      if (path !== 'owner/releases' || !get)
        return err('ثبت رویداد انتشار در محیط تمرین مجاز نیست.', 403);
      return json({
        mode: 'demo',
        current: {
          sha: null,
          version: null,
          buildAt: null,
          changes: ['این محیط صرفاً تمرینی است و به تاریخچهٔ انتشار سرور دسترسی ندارد.'],
        },
        events: [],
        commits: [],
      });
    }
    // Training never exports a database, even when called outside the UI.
    if (path === 'owner/backup')
      return err('پشتیبان‌گیری فقط در نصب عملیاتی امن در دسترس است.', 403);
    if (path === 'organizations' && get)
      return json(
        [...organizations.values()]
          .filter((org) => org.members.has(user.username))
          .map((org) => describe(org, user)),
      );
    if (path === 'organizations' && post) {
      if (!user.platformAdmin) return err('فقط مدیر سامانه می‌تواند سازمان ایجاد کند.', 403);
      let info;
      try {
        info = chamberFields(b);
      } catch (e) {
        return err(e.message);
      }
      if (
        [...organizations.values()].some(
          (org) => org.name.toLowerCase() === info.name.toLowerCase(),
        )
      )
        return err('این نام سازمان قبلاً ثبت شده است.', 409);
      const org = await createOrg(crypto.randomUUID(), info.name, user, true);
      org.profile = info.profile;
      return json(describe(org, user), 201);
    }
    const accountRoute = /^owner\/accounts(?:\/([0-9]+))?$/.exec(path);
    if (accountRoute) {
      if (!user.platformAdmin) return err('فقط سازندهٔ سامانه دسترسی دارد.', 403);
      const summary = (p) => ({
        id: String(p.id),
        username: p.username,
        displayName: p.displayName,
        active: p.active,
        platformAdmin: p.platformAdmin,
        chamberCount: [...organizations.values()].filter((org) => org.members.has(p.username))
          .length,
      });
      const key = accountRoute[1];
      if (get && !key)
        return json(
          [...people.values()]
            .sort(
              (a, b) =>
                Number(b.platformAdmin) - Number(a.platformAdmin) ||
                a.username.localeCompare(b.username),
            )
            .map(summary),
        );
      const displayName = typeof b?.displayName === 'string' ? b.displayName.trim() : '';
      if (!post || displayName.length > 80) return err('نام نمایشی نامعتبر است.');
      if (!key) {
        const username = nameOf(b?.username);
        if (!username || !hasPassword(b?.password))
          return err('نام کاربری یا رمز اولیه نامعتبر است.');
        if (people.has(username)) return err('این نام کاربری قبلاً ثبت شده است.', 409);
        const person = await addPerson(username, b.password);
        person.displayName = displayName;
        return json(summary(person), 201);
      }
      const person = [...people.values()].find((x) => String(x.id) === key);
      if (!person || typeof b?.active !== 'boolean') return err('حساب یا وضعیت نامعتبر است.');
      if (person.platformAdmin) return err('حساب سازنده از این فرم قابل تغییر نیست.', 403);
      person.displayName = displayName;
      person.active = b.active;
      return json(summary(person), 201);
    }
    const ownerMatch = /^owner\/organizations\/([^/]+)(?:\/(years|members))?$/.exec(path);
    if (ownerMatch) {
      if (!user.platformAdmin) return err('فقط سازندهٔ سامانه دسترسی دارد.', 403);
      const targetOrg = organizations.get(ownerMatch[1]),
        actor = targetOrg?.members.get(user.username);
      if (!actor) return err(missingOrg, 403);
      const section = ownerMatch[2];
      if (get && !section) {
        const connected = [...targetOrg.members]
          .map(([username, m]) => {
            const p = people.get(username);
            return { username, role: m.role, active: p.active, displayName: p.displayName };
          })
          .sort(
            (a, b) => Number(b.active) - Number(a.active) || a.username.localeCompare(b.username),
          );
        const members = connected
          .filter((p) => p.active)
          .map(({ username, role }) => ({ username, role }));
        return json({
          organization: {
            id: targetOrg.id,
            name: targetOrg.name,
            profile: targetOrg.profile,
            revision: targetOrg.revision,
          },
          members,
          people: connected,
          years: (await targetOrg.training.listYears()).years,
        });
      }
      if (post && !section) {
        let info, revision;
        try {
          info = chamberFields(b);
          revision = chamberRevision(b?.revision);
        } catch (e) {
          return err(e.message);
        }
        if (
          [...organizations.values()].some(
            (org) => org.id !== targetOrg.id && org.name.toLowerCase() === info.name.toLowerCase(),
          )
        )
          return err('این نام حجره قبلاً ثبت شده است.', 409);
        if (targetOrg.revision !== revision)
          return err(
            'پرونده در جای دیگری تغییر کرده است. فرم را ببندید و پروندهٔ تازه را انتخاب کنید.',
            409,
          );
        targetOrg.name = info.name;
        targetOrg.profile = info.profile;
        targetOrg.revision++;
        return json({ id: targetOrg.id, name: targetOrg.name, revision: targetOrg.revision }, 201);
      }
      if (post && section === 'years') {
        targetOrg.training.setActor(actor.actor);
        return targetOrg.training.api('op/fiscalCreate', {
          body: JSON.stringify(b),
          headers: { 'Idempotency-Key': crypto.randomUUID() },
        });
      }
      if (post && section === 'members') {
        const username = nameOf(b?.username),
          role = b?.role;
        if (!username || !roles.has(role)) return err('نام کاربری یا نقش نامعتبر است.');
        if (username === user.username || username === targetOrg.owner)
          return err('نقش سازنده یا مالک قابل تغییر نیست.', 403);
        let person = people.get(username),
          created = false;
        if (b?.password !== undefined) {
          if (person) return err('این حساب موجود است؛ رمز وارد نکنید.', 409);
          if (!hasPassword(b.password)) return err(badPassword);
          person = await addPerson(username, b.password);
          created = true;
        }
        if (!person?.active) return err('حساب فعال کاربر پیدا نشد.');
        try {
          const local = await addMember(targetOrg, person, role);
          return json({ id: String(local.id), username, role }, 201);
        } catch (e) {
          if (created) people.delete(username);
          throw e;
        }
      }
      return err('مسیر تعریف نشده است.', 404);
    }
    if (path === 'context/organization' && post) {
      if (!b || !(b.id === null || typeof b.id === 'string')) return err('سازمان نامعتبر است.');
      const next = b.id === null ? null : organizations.get(b.id);
      if (b.id !== null && !next?.members.has(user.username)) return err(missingOrg, 403);
      organization = next;
      period = null;
      contextToken = null;
      return json(profile(), 201);
    }
    const member = membership();
    if (!member) return err('ابتدا سازمان را انتخاب کنید.', 403);
    if (path === 'organizations/members' && (get || post)) {
      if (!user.platformAdmin) return err('مدیریت اعضا فقط برای سازندهٔ سامانه مجاز است.', 403);
      if (get)
        return json(
          [...organization.members]
            .filter(([username]) => people.get(username)?.active)
            .map(([username, m]) => ({ username, role: m.role }))
            .sort((a, b) => a.username.localeCompare(b.username)),
        );
      if (
        headers.get('X-Midaan-Organization') !== organization.id &&
        (!contextToken || headers.get('X-Midaan-Context') !== contextToken)
      )
        return err(stale, 409);
      const username = nameOf(b?.username),
        role = b?.role;
      if (!username || !roles.has(role)) return err('نام کاربری یا نقش نامعتبر است.');
      const person = people.get(username);
      if (!person?.active) return err('این کاربر ابتدا باید ثبت‌نام کند و فعال باشد.', 404);
      if ((username === organization.owner || username === user.username) && role !== 'admin')
        return err('نقش مدیر مؤسس یا مدیر جاری قابل کاهش نیست.', 403);
      await addMember(organization, person, role);
      return json({ username, role }, 201);
    }
    if (path === 'context/years' && get) return json(await currentCatalog());
    if (path === 'context/year' && post) {
      if (!b || !(b.id === null || typeof b.id === 'string' || Number.isSafeInteger(b.id)))
        return err('سال مالی نامعتبر است.');
      const { years, status, canSetup } = await currentCatalog();
      let chosen;
      if (b.id === null) {
        if (!canSetup) return err('دسترسی به محیط بدون سال مالی مجاز نیست.', 403);
        chosen = { id: null, mode: 'work', name: 'راه‌اندازی سال مالی' };
      } else {
        const year = years.find((y) => y.id === String(b.id));
        if (!year) return err('سال مالی در این سازمان پیدا نشد.', 404);
        if (status.usable && year.id === status.id)
          chosen = { id: year.id, mode: 'work', name: year.name };
        else if (year.state === 'fiscal_closed' && archives.has(member.role))
          chosen = { id: year.id, mode: 'archive', name: year.name };
        else return err('این سال مالی برای نقش شما قابل انتخاب نیست.', 403);
      }
      period = chosen;
      contextToken = crypto.randomUUID();
      return json(profile(), 201);
    }
    if (!period || !contextToken || headers.get('X-Midaan-Context') !== contextToken)
      return err(stale, 409);
    if (period.mode === 'archive') {
      if (
        !archives.has(member.role) ||
        !get ||
        !(path === 'fiscal-year/' + period.id || path === 'data/fiscalStatus')
      )
        return err('سال بایگانی فقط برای مشاهدهٔ پروندهٔ سال در دسترس است.', 403);
    } else if (post) {
      const { status } = await currentCatalog();
      const setupFiscal = member.role === 'admin' && fiscalOperations.has(path);
      const needsActiveYear = organization.id !== legacyId || status.enforced;
      if (!setupFiscal && needsActiveYear && (!status.usable || status.id !== period.id))
        return err(stale, 409);
    }
    if (get && path === 'dashboard/chamber') {
      const { status } = await currentCatalog();
      const valid = status.usable && period.id !== null && String(status.id) === String(period.id);
      const legacy = organization.id === legacyId && !status.enforced && period.id === null;
      const setup = !status.enforced && period.id === null && member.role === 'admin';
      if (!(valid || legacy || setup)) return err('سال مالی عملیاتی معتبر انتخاب نشده است.', 403);
      const { hallNumber, boothNumber, image, address, phones } = organization.profile;
      const overview = { name: organization.name, hallNumber, boothNumber, image };
      return json(
        user.platformAdmin
          ? {
              ...overview,
              privateDetails: { address, phones, peopleCount: organization.members.size },
            }
          : overview,
      );
    }
    if (post && path === 'op/fiscalCreate' && !user.platformAdmin)
      return err('تعریف سال مالی فقط برای سازنده مجاز است.', 403);
    if (path === 'op/user' && post) {
      if (!user.platformAdmin || member.role !== 'admin') return err('دسترسی ندارید.', 403);
      const key = headers.get('Idempotency-Key');
      if (!key || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))
        return err('شناسهٔ ثبت نامعتبر است.');
      const username = nameOf(b?.username),
        role = b?.role,
        password = b?.password;
      if (!username || !roles.has(role)) return err('نام کاربری یا نقش نامعتبر است.');
      if (!hasPassword(password)) return err(badPassword);
      const scoped = organization.id + ':' + user.id + ':' + key.toLowerCase();
      // Only a fingerprint survives the operation, never the entered password.
      const fp = await signature(JSON.stringify({ username, role, password }), scoped);
      const previous = userRequests.get(scoped);
      if (previous)
        return previous.fp === fp
          ? json(previous.result, 201)
          : err('این شناسه برای درخواست دیگری استفاده شده است.', 409);
      if (people.has(username))
        return err('این کاربر قبلاً ثبت‌نام کرده است. او را از بخش اعضای سازمان اضافه کنید.', 409);
      const created = await addPerson(username, password);
      try {
        const actor = await addMember(organization, created, role);
        const result = { id: String(actor.id), username, role };
        userRequests.set(scoped, { fp, result });
        return json(result, 201);
      } catch (error) {
        people.delete(username);
        throw error;
      }
    }
    organization.training.setActor(member.actor);
    return organization.training.api(path, { ...opts, headers }, params);
  }

  // The old engine has an in-memory actor pointer. Serialization makes setting
  // it and completing one request atomic with respect to context changes.
  const api = (...args) => {
    const task = pending
      .then(() => apiInternal(...args))
      .catch((error) => {
        console.error('Midaan demo organization error', error?.name);
        return err('این عملیات در محیط تمرین انجام نشد.', 503);
      });
    pending = task;
    return task;
  };
  const close = async () => {
    await pending;
    await Promise.all([...organizations.values()].map((org) => org.training.close()));
  };
  return { api, close };
}
