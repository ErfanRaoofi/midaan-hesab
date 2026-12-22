import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, readdir } from 'node:fs/promises';
import { choice, fail, id, string } from '../shared/core.js';
import { chamberFields, chamberRevision, emptyChamberProfile } from '../domain/chamber-profile.js';
import { executeFiscal, fiscalStatusSql, fiscalYearsSql } from '../domain/fiscal.js';

import { setupReleaseHistory, readReleaseHistory, recordRelease } from './release-history.js';

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const scryptAsync = promisify(scrypt);
const rnd = () => randomBytes(32).toString('hex');
const roles = ['admin', 'seller', 'accountant', 'warehouse'] as const;
const legacy = 'local';
const lockContext = 'SELECT pg_advisory_xact_lock(790127)';
export const cleanUsername = (v: unknown) => {
  const u = string(v, 'نام کاربری', true, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) fail('نام کاربری را با حروف انگلیسی وارد کنید.');
  return u;
};
const password = (raw: unknown) => {
  if (typeof raw !== 'string' || raw.length < 12 || raw.length > 200)
    fail('رمز باید ۱۲ تا ۲۰۰ نویسه باشد.');
  return raw;
};
async function digest(p: string, s = rnd()) {
  return s + ':' + ((await scryptAsync(p, s, 64)) as Buffer).toString('hex');
}
const fallback = await digest(rnd());
const cookie = (r: Request) =>
  r.headers.cookie?.match(/(?:^|;\s*)midaan_session=([a-f0-9]{64})(?:;|$)/)?.[1];
const deny = (m = 'دسترسی ندارید.') => {
  throw new ForbiddenException(m);
};
const orgId = (v: unknown) => {
  if (v === legacy) return legacy;
  if (typeof v !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v))
    return deny('سازمان نامعتبر است.');
  return v;
};
const schemaSql = (schema: string) => {
  if (schema === 'public') return '"public"';
  if (/^midaan_org_[a-f0-9]{32}$/.test(schema)) return '"' + schema + '"';
  throw Error('Invalid stored tenant namespace');
};
const scope = (c: PoolClient, schema: string) =>
  c.query('SET LOCAL search_path TO pg_catalog, ' + schemaSql(schema));

type Migration = { name: string; sql: string; checksum: string };
type Account = { id: string; username: string; platform_admin: boolean };
type Member = {
  id: string;
  name: string;
  schema_name: string;
  role: string;
  local_actor: string;
  owner_account: string;
};
type Session = Account & {
  org_id: string | null;
  year_id: string | null;
  year_mode: 'work' | 'archive' | null;
  context_token: string | null;
};
export type Workspace = {
  c: PoolClient;
  a: { id: number; role: string; username: string };
  account: Session;
  org: Member;
  yearId: string | null;
  mode: 'work' | 'archive';
};
export const cookieOpts = (secure: boolean) => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  secure,
  path: '/',
});

export class Tenancy {
  private migrations: Migration[] = [];
  constructor(
    private readonly pool: Pool,
    private readonly pilot = false,
  ) {}
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const value = await fn(c);
      await c.query('COMMIT');
      return value;
    } catch (e) {
      try {
        await c.query('ROLLBACK');
      } catch {}
      throw e;
    } finally {
      c.release();
    }
  }
  async setup(directory: URL, env: NodeJS.ProcessEnv) {
    const files = (await readdir(directory)).filter((x) => /^\d{3}.*\.sql$/.test(x)).sort();
    if (!files.length) throw Error('No database migrations found.');
    this.migrations = await Promise.all(
      files.map(async (name) => {
        const sql = await readFile(new URL(name, directory), 'utf8');
        return { name, sql, checksum: hash(sql) };
      }),
    );
    await this.tx(async (c) => {
      await c.query(lockContext);
      await c.query(`
    CREATE SCHEMA IF NOT EXISTS midaan_identity;
    CREATE TABLE IF NOT EXISTS midaan_identity.account(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, username text NOT NULL UNIQUE,
      digest text NOT NULL, active boolean NOT NULL DEFAULT true, platform_admin boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE midaan_identity.account ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS midaan_only_platform_owner ON midaan_identity.account(platform_admin) WHERE platform_admin;
    CREATE TABLE IF NOT EXISTS midaan_identity.organization(
      id text PRIMARY KEY, name text NOT NULL, schema_name text NOT NULL UNIQUE,
      owner_account bigint REFERENCES midaan_identity.account, created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE midaan_identity.organization ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}';
    ALTER TABLE midaan_identity.organization ADD COLUMN IF NOT EXISTS profile_revision integer NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS midaan_identity.member(
      org_id text NOT NULL REFERENCES midaan_identity.organization,
      account_id bigint NOT NULL REFERENCES midaan_identity.account, local_actor bigint NOT NULL,
      role text NOT NULL CHECK(role IN('admin','seller','accountant','warehouse')),
      PRIMARY KEY(org_id,account_id),UNIQUE(org_id,local_actor)
    );
    CREATE TABLE IF NOT EXISTS midaan_identity.session(
      token text PRIMARY KEY,account_id bigint NOT NULL REFERENCES midaan_identity.account,
      expires_at timestamptz NOT NULL,org_id text REFERENCES midaan_identity.organization,
      year_id bigint,year_mode text CHECK(year_mode IN('work','archive')),context_token text
    );
    CREATE INDEX IF NOT EXISTS midaan_session_expiry ON midaan_identity.session(expires_at);
   `);
      await setupReleaseHistory(c);
      await this.migrate(c, 'public');
      const count = (await c.query('SELECT count(*) n FROM public.app_user')).rows[0].n;
      if (count === '0')
        await c.query("INSERT INTO public.app_user(username,digest,role)VALUES($1,$2,'admin')", [
          cleanUsername(env.INIT_ADMIN_USER ?? 'admin'),
          await digest(password(env.INIT_ADMIN_PASSWORD)),
        ]);
      // First upgrade only. A later sign-up or member removal cannot silently gain legacy access on restart.
      if (
        !(await c.query("SELECT 1 FROM midaan_identity.organization WHERE id='local'")).rowCount
      ) {
        await c.query(`INSERT INTO midaan_identity.account(username,digest,active,platform_admin)
     SELECT username,digest,active,role='admin' AND id=(SELECT min(id) FROM public.app_user WHERE active AND role='admin')
     FROM public.app_user ORDER BY id`);
        await c.query(
          'INSERT INTO midaan_identity.organization(id,name,schema_name,owner_account) VALUES($1,$2,$3,(SELECT id FROM midaan_identity.account WHERE platform_admin LIMIT 1))',
          [legacy, 'حجرهٔ اصلی', 'public'],
        );
        await c.query(`INSERT INTO midaan_identity.member(org_id,account_id,local_actor,role)
      SELECT 'local',a.id,u.id,u.role FROM public.app_user u JOIN midaan_identity.account a USING(username) WHERE u.active`);
        await c.query('DELETE FROM public.session_token');
      }
      for (const row of (
        await c.query(
          "SELECT schema_name FROM midaan_identity.organization WHERE id<>'local' ORDER BY id",
        )
      ).rows)
        await this.migrate(c, row.schema_name);
    });
  }
  private async migrate(c: PoolClient, schema: string) {
    const sqlSchema = schemaSql(schema);
    if (schema !== 'public') await c.query('CREATE SCHEMA IF NOT EXISTS ' + sqlSchema);
    // CREATE statements use the tenant namespace; catalog lookup remains implicit and precedes it.
    await c.query('SET LOCAL search_path TO ' + sqlSchema);
    await c.query(
      'CREATE TABLE IF NOT EXISTS schema_migration(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const applied = new Map(
      (await c.query('SELECT name,checksum FROM schema_migration')).rows.map((x) => [
        x.name,
        x.checksum,
      ]),
    );
    for (const name of applied.keys())
      if (!this.migrations.some((m) => m.name === name))
        throw Error('Tenant database schema is newer than this build.');
    for (const m of this.migrations) {
      if (applied.has(m.name)) {
        if (m.checksum !== applied.get(m.name))
          throw Error('Database migration checksum changed: ' + m.name);
        continue;
      }
      await c.query(m.sql);
      await c.query('INSERT INTO schema_migration(name,checksum)VALUES($1,$2)', [
        m.name,
        m.checksum,
      ]);
    }
  }
  async session(
    c: PoolClient,
    r: Request,
    locking: 'share' | 'update' | 'none' = 'share',
  ): Promise<Session> {
    const token = cookie(r);
    if (!token) throw new UnauthorizedException('ابتدا وارد برنامه شوید.');
    const result = await c.query(
      `SELECT a.id,a.username,a.platform_admin,s.org_id,s.year_id,s.year_mode,s.context_token
   FROM midaan_identity.session s JOIN midaan_identity.account a ON a.id=s.account_id
   WHERE s.token=$1 AND s.expires_at>now() AND a.active${locking === 'none' ? '' : locking === 'update' ? ' FOR UPDATE OF s' : ' FOR SHARE OF s'}`,
      [hash(token)],
    );
    if (!result.rows.length) throw new UnauthorizedException('نشست منقضی شده. دوباره وارد شوید.');
    return result.rows[0];
  }
  private async member(c: PoolClient, a: Session, raw: unknown, lock = false): Promise<Member> {
    const result = await c.query(
      `SELECT o.id,o.name,o.schema_name,o.owner_account,m.role,m.local_actor FROM midaan_identity.member m
   JOIN midaan_identity.organization o ON o.id=m.org_id WHERE m.account_id=$1 AND m.org_id=$2${lock ? ' FOR SHARE OF m' : ''}`,
      [a.id, orgId(raw)],
    );
    if (!result.rows.length) return deny('به این سازمان دسترسی ندارید.');
    return result.rows[0];
  }
  private view(
    a: Account,
    org: Member | null = null,
    period: { id: string | null; mode: string; name: string } | null = null,
    contextToken: string | null = null,
  ) {
    return {
      id: Number(a.id),
      username: a.username,
      platformAdmin: a.platform_admin,
      organization: org ? { id: org.id, name: org.name, role: org.role } : null,
      period,
      contextToken,
    };
  }
  private async newSession(c: PoolClient, a: Account) {
    const sid = rnd();
    await c.query('DELETE FROM midaan_identity.session WHERE expires_at<now()');
    await c.query(
      "INSERT INTO midaan_identity.session(token,account_id,expires_at)VALUES($1,$2,now()+interval '12 hours')",
      [hash(sid), a.id],
    );
    return { sid, profile: this.view(a) };
  }
  async login(body: any) {
    const u = cleanUsername(body?.username),
      p = typeof body?.password === 'string' && body.password.length <= 200 ? body.password : '';
    const a = (
      await this.pool.query(
        'SELECT id,username,digest,platform_admin FROM midaan_identity.account WHERE username=$1 AND active',
        [u],
      )
    ).rows[0];
    const stored = a?.digest ?? fallback,
      actual = await digest(p, stored.split(':')[0]);
    if (!timingSafeEqual(Buffer.from(actual), Buffer.from(stored)) || !a)
      throw new UnauthorizedException('نام کاربری یا رمز اشتباه است.');
    return this.tx(async (c) => {
      const live = (
        await c.query(
          'SELECT id,username,platform_admin FROM midaan_identity.account WHERE id=$1 AND active AND digest=$2 FOR SHARE',
          [a.id, stored],
        )
      ).rows[0];
      if (!live) throw new UnauthorizedException('نام کاربری یا رمز اشتباه است.');
      return this.newSession(c, live);
    });
  }
  async register(body: any) {
    const u = cleanUsername(body?.username),
      secret = await digest(password(body?.password));
    return this.tx(async (c) => {
      const user = (
        await c.query(
          'INSERT INTO midaan_identity.account(username,digest)VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id,username,platform_admin',
          [u, secret],
        )
      ).rows[0];
      if (!user) throw new ConflictException('این نام کاربری قابل ثبت نیست.');
      return this.newSession(c, user);
    });
  }
  async logout(r: Request) {
    const token = cookie(r);
    if (token)
      await this.pool.query('DELETE FROM midaan_identity.session WHERE token=$1', [hash(token)]);
  }
  async me(r: Request) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      if (!a.org_id) return this.view(a);
      const org = await this.member(c, a, a.org_id);
      if (!a.year_mode || !a.context_token) return this.view(a, org);
      await scope(c, org.schema_name);
      const year = a.year_id
        ? (await c.query('SELECT name FROM fiscal_year WHERE id=$1', [a.year_id])).rows[0]
        : null;
      return this.view(
        a,
        org,
        { id: a.year_id, mode: a.year_mode, name: year?.name ?? 'راه‌اندازی سال مالی' },
        a.context_token,
      );
    });
  }
  async organizations(r: Request) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      return (
        await c.query(
          `SELECT o.id,o.name,m.role FROM midaan_identity.member m JOIN midaan_identity.organization o ON o.id=m.org_id
    WHERE m.account_id=$1 ORDER BY o.name,o.id`,
          [a.id],
        )
      ).rows;
    });
  }
  async createOrganization(r: Request, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      if (!a.platform_admin) return deny('ایجاد سازمان فقط برای مدیر سامانه مجاز است.');
      const { name, profile } = chamberFields(b);
      const key = randomUUID(),
        schema = 'midaan_org_' + key.replaceAll('-', '');
      await c.query(lockContext);
      if (
        (
          await c.query('SELECT 1 FROM midaan_identity.organization WHERE lower(name)=lower($1)', [
            name,
          ])
        ).rowCount
      )
        throw new ConflictException('این نام سازمان قبلاً ثبت شده است.');
      await c.query(
        'INSERT INTO midaan_identity.organization(id,name,schema_name,owner_account,profile)VALUES($1,$2,$3,$4,$5)',
        [key, name, schema, a.id, profile],
      );
      await this.migrate(c, schema);
      const local = (
        await c.query(
          "INSERT INTO app_user(username,digest,role)VALUES($1,'external-identity','admin') RETURNING id",
          [a.username],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO midaan_identity.member(org_id,account_id,local_actor,role)VALUES($1,$2,$3,'admin')",
        [key, a.id, local.id],
      );
      return { id: key, name, role: 'admin' };
    });
  }
  async pickOrganization(r: Request, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r, 'update');
      const org = b?.id === null ? null : await this.member(c, a, b?.id);
      await c.query(
        'UPDATE midaan_identity.session SET org_id=$2,year_id=NULL,year_mode=NULL,context_token=NULL WHERE token=$1',
        [hash(cookie(r)!), org?.id ?? null],
      );
      return this.view(a, org);
    });
  }
  private async organization(c: PoolClient, a: Session, lock = false) {
    if (!a.org_id) return deny('اول یک سازمان را انتخاب کنید.');
    const org = await this.member(c, a, a.org_id, lock);
    await scope(c, org.schema_name);
    const profile = (
      await c.query('SELECT id FROM app_user WHERE id=$1 AND active', [org.local_actor])
    ).rows[0];
    if (!profile) return deny('کاربر در این سازمان غیرفعال است.');
    return org;
  }
  private canSetup(org: Member, status: any) {
    if (this.pilot && org.role !== 'admin') return false;
    return (
      (!status.enforced && (org.role === 'admin' || org.id === legacy)) ||
      (!status.usable && org.role === 'admin')
    );
  }
  async years(r: Request) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      const org = await this.organization(c, a);
      const status = (await c.query(fiscalStatusSql)).rows[0];
      const all = (await c.query(fiscalYearsSql)).rows;
      const years =
        org.role === 'admin' || org.role === 'accountant'
          ? all
          : all.filter((y) => y.state === 'fiscal_active');
      return { years, status, canSetup: this.canSetup(org, status) };
    });
  }
  async pickYear(r: Request, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r, 'update');
      const org = await this.organization(c, a, true);
      await c.query('SELECT pg_advisory_xact_lock_shared(790131)');
      const status = (await c.query(fiscalStatusSql)).rows[0];
      let yearId: string | null = null,
        name = 'راه‌اندازی سال مالی',
        mode = 'work';
      if (b?.id === null) {
        if (!this.canSetup(org, status)) return deny('یک سال مالی مجاز انتخاب کنید.');
      } else {
        const year = (
          await c.query('SELECT id,name,active,closed_at FROM fiscal_year WHERE id=$1', [id(b?.id)])
        ).rows[0];
        if (!year) return deny('این سال مالی در سازمان انتخاب‌شده وجود ندارد.');
        if (year.closed_at && ['admin', 'accountant'].includes(org.role)) mode = 'archive';
        else if (!year.active || !status.usable || String(status.id) !== String(year.id))
          return deny('این سال برای ثبت فعال نیست.');
        yearId = String(year.id);
        name = year.name;
      }
      const token = randomUUID();
      await c.query(
        'UPDATE midaan_identity.session SET year_id=$2,year_mode=$3,context_token=$4 WHERE token=$1',
        [hash(cookie(r)!), yearId, mode, token],
      );
      return this.view(a, org, { id: yearId, mode, name }, token);
    });
  }
  private requireOwner(a: Account) {
    if (!a.platform_admin) return deny('این عملیات فقط برای سازندهٔ سامانه مجاز است.');
  }
  async authorizeBackup(r: Request, password?: unknown) {
    return this.tx(async (c) => {
      const account = await this.session(c, r);
      this.requireOwner(account);
      if (password !== undefined) {
        const stored = (
          await c.query('SELECT digest FROM midaan_identity.account WHERE id=$1 AND active', [
            account.id,
          ])
        ).rows[0]?.digest;
        if (!stored || typeof password !== 'string' || password.length > 200)
          throw new UnauthorizedException('رمز ورود سازنده درست نیست.');
        const actual = await digest(password, stored.split(':')[0]);
        if (!timingSafeEqual(Buffer.from(actual), Buffer.from(stored)))
          throw new UnauthorizedException('رمز ورود سازنده درست نیست.');
      }
      return account.id;
    });
  }
  async ownerReleaseHistory(r: Request) {
    return this.tx(async (c) => {
      this.requireOwner(await this.session(c,r));
      return readReleaseHistory(c,this.pilot);
    });
  }
  async ownerRecordRelease(r: Request, b: unknown) {
    return this.tx(async (c) => {
      const account = await this.session(c,r);
      this.requireOwner(account);
      return recordRelease(c,this.pilot,account.id,b);
    });
  }
  async ownerAccounts(r: Request) {
    return this.tx(async (c) => {
      this.requireOwner(await this.session(c, r));
      return (
        await c.query(`SELECT a.id::text,a.username,a.display_name AS "displayName",a.active,
   a.platform_admin AS "platformAdmin",count(m.org_id)::int AS "chamberCount"
   FROM midaan_identity.account a LEFT JOIN midaan_identity.member m ON m.account_id=a.id
   GROUP BY a.id ORDER BY a.platform_admin DESC,a.username`)
      ).rows;
    });
  }
  async ownerCreateAccount(r: Request, b: any) {
    return this.tx(async (c) => {
      this.requireOwner(await this.session(c, r));
      const username = cleanUsername(b?.username),
        name = string(b?.displayName, 'نام نمایشی', false, 80);
      const secret = await digest(password(b?.password));
      const row = (
        await c.query(
          `INSERT INTO midaan_identity.account(username,display_name,digest)
   VALUES($1,$2,$3) ON CONFLICT DO NOTHING
   RETURNING id::text,username,display_name AS "displayName",active`,
          [username, name, secret],
        )
      ).rows[0];
      if (!row) throw new ConflictException('این نام کاربری قبلاً ثبت شده است.');
      return row;
    });
  }
  async ownerEditAccount(r: Request, raw: unknown, b: any) {
    return this.tx(async (c) => {
      this.requireOwner(await this.session(c, r));
      const target = id(raw),
        name = string(b?.displayName, 'نام نمایشی', false, 80);
      if (typeof b?.active !== 'boolean') fail('وضعیت حساب نامعتبر است.');
      const row = (
        await c.query('SELECT platform_admin FROM midaan_identity.account WHERE id=$1 FOR UPDATE', [
          target,
        ])
      ).rows[0];
      if (!row) fail('حساب کاربر پیدا نشد.');
      if (row.platform_admin) return deny('حساب سازنده از این فرم قابل تغییر نیست.');
      const changed = (
        await c.query(
          `UPDATE midaan_identity.account SET display_name=$2,active=$3 WHERE id=$1
   RETURNING id::text,username,display_name AS "displayName",active`,
          [target, name, b.active],
        )
      ).rows[0];
      if (!changed.active)
        await c.query('DELETE FROM midaan_identity.session WHERE account_id=$1', [target]);
      return changed;
    });
  }
  private async memberRows(c: PoolClient, orgId: string) {
    return (
      await c.query(
        'SELECT a.username,m.role FROM midaan_identity.member m JOIN midaan_identity.account a ON a.id=m.account_id WHERE m.org_id=$1 AND a.active ORDER BY a.username',
        [orgId],
      )
    ).rows;
  }
  private async ownerScope(c: PoolClient, a: Session, key: unknown) {
    this.requireOwner(a);
    const org = await this.member(c, a, key, true);
    await scope(c, org.schema_name);
    return org;
  }
  async ownerDetails(r: Request, key: unknown) {
    return this.tx(async (c) => {
      const a = await this.session(c, r),
        org = await this.ownerScope(c, a, key);
      const details = (
        await c.query(
          'SELECT name,profile,profile_revision FROM midaan_identity.organization WHERE id=$1',
          [org.id],
        )
      ).rows[0];
      const people = (
        await c.query(
          `SELECT a.username,a.display_name AS "displayName",a.active,m.role
    FROM midaan_identity.member m JOIN midaan_identity.account a ON a.id=m.account_id
    WHERE m.org_id=$1 ORDER BY a.active DESC,a.username`,
          [org.id],
        )
      ).rows;
      const members = people
        .filter((p) => p.active)
        .map((p) => ({ username: p.username, role: p.role }));
      const years = (await c.query(fiscalYearsSql)).rows;
      return {
        organization: {
          id: org.id,
          name: details.name,
          profile: { ...emptyChamberProfile(), ...details.profile },
          revision: details.profile_revision,
        },
        members,
        people,
        years,
      };
    });
  }
  async ownerEditOrganization(r: Request, key: unknown, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      this.requireOwner(a);
      const { name, profile } = chamberFields(b),
        revision = chamberRevision(b?.revision);
      await c.query(lockContext);
      const org = await this.member(c, a, key, true);
      if (
        (
          await c.query(
            'SELECT 1 FROM midaan_identity.organization WHERE id<>$1 AND lower(name)=lower($2)',
            [org.id, name],
          )
        ).rowCount
      )
        throw new ConflictException('این نام حجره قبلاً ثبت شده است.');
      const saved = (
        await c.query(
          `UPDATE midaan_identity.organization SET name=$2,profile=$3,profile_revision=profile_revision+1
   WHERE id=$1 AND profile_revision=$4 RETURNING id,name,profile_revision AS revision`,
          [org.id, name, profile, revision],
        )
      ).rows[0];
      if (!saved)
        throw new ConflictException(
          'پرونده در جای دیگری تغییر کرده است. فرم را ببندید و پروندهٔ تازه را انتخاب کنید.',
        );
      return saved;
    });
  }
  async ownerCreateYear(r: Request, key: unknown, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r),
        org = await this.ownerScope(c, a, key);
      return executeFiscal(c, { id: id(org.local_actor), role: org.role }, 'fiscalCreate', b);
    });
  }
  async ownerAssign(r: Request, key: unknown, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r),
        org = await this.ownerScope(c, a, key);
      return this.assignRole(c, a, org, b, true);
    });
  }
  async members(r: Request) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      this.requireOwner(a);
      const org = await this.organization(c, a, true);
      return this.memberRows(c, org.id);
    });
  }
  async assign(r: Request, b: any) {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      this.requireOwner(a);
      const org = await this.organization(c, a);
      // Retain the old route for the creator only, bound to the selected context.
      if (
        r.get('X-Midaan-Organization') !== org.id &&
        !(a.context_token && r.get('X-Midaan-Context') === a.context_token)
      )
        return deny('سازمان در برگهٔ دیگری تغییر کرده است.');
      return this.assignRole(c, a, org, b, false);
    });
  }
  private async assignRole(c: PoolClient, a: Session, org: Member, b: any, canCreate: boolean) {
    const u = cleanUsername(b?.username),
      role = choice(b?.role, roles, 'نقش');
    let target = (
      await c.query(
        'SELECT id,username FROM midaan_identity.account WHERE username=$1 AND active FOR SHARE',
        [u],
      )
    ).rows[0];
    if (canCreate && b?.password !== undefined) {
      if (target)
        throw new ConflictException('این حساب قبلاً ساخته شده است؛ برای تخصیص نقش، رمز وارد نکنید.');
      const secret = await digest(password(b.password));
      target = (
        await c.query(
          'INSERT INTO midaan_identity.account(username,digest) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id,username',
          [u, secret],
        )
      ).rows[0];
      if (!target) throw new ConflictException('این نام کاربری در دسترس نیست.');
    }
    if (!target) fail('حساب کاربر پیدا نشد؛ حساب موجود را انتخاب کنید یا حساب تازه بسازید.');
    if (String(target.id) === String(a.id) || String(target.id) === String(org.owner_account))
      return deny('نقش سازندهٔ سامانه یا مالک این حجره را نمی‌توان اینجا تغییر داد.');
    const local = await this.link(c, org, target, role);
    return { id: Number(local), username: target.username, role };
  }
  private async link(
    c: PoolClient,
    org: Member,
    target: { id: string; username: string },
    role: string,
  ) {
    await c.query('SELECT id FROM midaan_identity.organization WHERE id=$1 FOR UPDATE', [org.id]);
    const m = (
      await c.query(
        'SELECT local_actor FROM midaan_identity.member WHERE org_id=$1 AND account_id=$2 FOR UPDATE',
        [org.id, target.id],
      )
    ).rows[0];
    let local = m?.local_actor;
    if (local) {
      await c.query('UPDATE app_user SET role=$2,active=true WHERE id=$1', [local, role]);
    } else {
      const record = (
        await c.query(
          "INSERT INTO app_user(username,digest,role)VALUES($1,'external-identity',$2) RETURNING id",
          [target.username, role],
        )
      ).rows[0];
      local = record.id;
    }
    await c.query(
      `INSERT INTO midaan_identity.member(org_id,account_id,local_actor,role)VALUES($1,$2,$3,$4)
   ON CONFLICT(org_id,account_id) DO UPDATE SET role=EXCLUDED.role`,
      [org.id, target.id, local, role],
    );
    return local;
  }
  async createTenantUser(w: Workspace, b: any) {
    this.requireOwner(w.account);
    const u = cleanUsername(b?.username),
      role = choice(b?.role, roles, 'نقش'),
      secret = await digest(password(b?.password));
    const result = await w.c.query(
      'INSERT INTO midaan_identity.account(username,digest) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id,username',
      [u, secret],
    );
    if (!result.rows.length)
      throw new ConflictException('این حساب موجود است؛ از تخصیص کاربر به سازمان استفاده کنید.');
    const target = result.rows[0],
      local = await this.link(w.c, w.org, target, role);
    return { id: local, username: u, role };
  }
  async dashboardChamber(r: Request) {
    return this.work(r, 'read', async ({ c, org, account }) => {
      const { privateDetails, ...summary } = (
        await c.query(
          `SELECT name,coalesce(profile->>'hallNumber','') AS "hallNumber",
   coalesce(profile->>'boothNumber','') AS "boothNumber",profile->>'image' AS image,
   CASE WHEN $2::boolean THEN jsonb_build_object(
    'address',coalesce(profile->>'address',''),'phones',coalesce(profile->'phones','[]'::jsonb),
    'peopleCount',(SELECT count(*)::int FROM midaan_identity.member WHERE org_id=$1)
   ) END AS "privateDetails"
   FROM midaan_identity.organization WHERE id=$1`,
          [org.id, account.platform_admin],
        )
      ).rows[0];
      return privateDetails ? { ...summary, privateDetails } : summary;
    });
  }
  async work<T>(
    r: Request,
    kind: 'read' | 'fiscal' | 'write' | 'fiscalWrite',
    fn: (w: Workspace) => Promise<T>,
    exclusive = false,
  ): Promise<T> {
    return this.tx(async (c) => {
      const a = await this.session(c, r);
      const org = await this.organization(c, a, true);
      if (!a.year_mode || !a.context_token || r.get('X-Midaan-Context') !== a.context_token)
        return deny('سازمان و سال مالی را در همین برگه انتخاب کنید.');
      if (a.year_mode === 'archive' && kind !== 'fiscal')
        return deny('این سال آرشیوی و فقط‌خواندنی است.');
      if (kind === 'write' || kind === 'fiscalWrite')
        await c.query(
          exclusive
            ? 'SELECT pg_advisory_xact_lock(790131)'
            : 'SELECT pg_advisory_xact_lock_shared(790131)',
        );
      if (kind === 'write' || kind === 'read') {
        const status = (await c.query(fiscalStatusSql)).rows[0];
        const validCurrent =
          status.usable && a.year_id !== null && String(status.id) === String(a.year_id);
        const legacyMode =
          !this.pilot && !status.enforced && a.year_id === null && org.id === legacy;
        const emptyRead =
          kind === 'read' && !status.enforced && a.year_id === null && org.role === 'admin';
        if (!(validCurrent || legacyMode || emptyRead))
          return deny('سال مالی عملیاتی معتبر انتخاب نشده است.');
      }
      return fn({
        c,
        a: { id: Number(org.local_actor), role: org.role, username: a.username },
        account: a,
        org,
        yearId: a.year_id,
        mode: a.year_mode,
      });
    });
  }
}
