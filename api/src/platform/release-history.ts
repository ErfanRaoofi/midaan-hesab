import { readFile } from 'node:fs/promises';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { fail } from '../shared/core.js';

type Commit = { sha: string; at: string; summary: string };
type ReleaseEvent = {
  id: string;
  kind: 'deployed' | 'rollback' | 'published' | 'observed';
  sha: string;
  version: string | null;
  at: string | null;
  precision: 'exact' | 'date' | 'unknown';
  summary: string[];
  digest: string | null;
};
type Current = {
  sha: string | null; version: string | null; buildAt: string | null;
  changes: string[]; digest: string | null;
};
const historical: { events: ReleaseEvent[]; commits: Commit[] } = {
  "events": [
    {
      "id": "historic-1066",
      "kind": "deployed",
      "sha": "1066d1255c52c8ade2341de23a5ba2a0d3a9cccd",
      "version": null,
      "at": "2026-12-19T16:47:00Z",
      "precision": "exact",
      "summary": [
        "پرونده و مشخصات حجره، مدیریت کاربران و دسترسی‌ها",
        "انتخاب حجره و سال مالی و میز کار بازطراحی‌شده"
      ],
      "digest": null
    },
    {
      "id": "historic-2644",
      "kind": "observed",
      "sha": "264400349854b00f80ac46bfbf569eebb2d73ac8",
      "version": null,
      "at": null,
      "precision": "unknown",
      "summary": [
        "بازآرایی ساختار پروژه، جداسازی لایه‌ها و فونت‌های محلی؛ قبلاً آنلاین مشاهده شد، زمان انتشار ثبت نشده است."
      ],
      "digest": null
    },
    {
      "id": "historic-089a",
      "kind": "deployed",
      "sha": "089af3fb5936db255d2fe95e5921bae8a7dd7674",
      "version": null,
      "at": "2026-12-22T17:19:00Z",
      "precision": "exact",
      "summary": [
        "بازگردانی مدیریت مستقل کاربران و ویرایش حساب",
        "مشخصات و تصویر حجره و اطلاعات میز کار با کنترل دسترسی",
        "پشتیبان‌گیری رمزنگاری‌شدهٔ PostgreSQL و اعداد فارسی"
      ],
      "digest": null
    },
    {
      "id": "historic-9456",
      "kind": "published",
      "sha": "945677431a15973bd99b64ba661d8bd6c44dee3a",
      "version": "0.1.0",
      "at": "2026-12-22",
      "precision": "date",
      "summary": [
        "ساخت و آزمون ایمیج در GitHub Actions، انتشار GHCR با digest ثابت و راهنمای بازگشت آفلاین",
        "انتشار رجیستری به معنی استقرار روی سرور نیست."
      ],
      "digest": "sha256:9b38e9be305da3b2aeb7a71aab28063382291cccb8be68c638c72d3011aa52ba"
    }
  ],
  "commits": [
    {
      "sha": "945677431a15973bd99b64ba661d8bd6c44dee3a",
      "at": "2026-12-22T17:56:49Z",
      "summary": "انتشار ایمیج آزموده‌شده با GitHub Actions و GHCR"
    },
    {
      "sha": "089af3fb5936db255d2fe95e5921bae8a7dd7674",
      "at": "2026-12-22T16:49:02Z",
      "summary": "بازگردانی ابزارهای سازنده، حجره و پشتیبان‌گیری"
    },
    {
      "sha": "264400349854b00f80ac46bfbf569eebb2d73ac8",
      "at": "2026-12-22T14:26:27Z",
      "summary": "بازآرایی لایه‌های پروژه و فونت‌های محلی"
    },
    {
      "sha": "13d51825594d3a469d84177371a4502eb9a91fc7",
      "at": "2026-12-18T21:39:45Z",
      "summary": "اصلاح آزمون منوی موبایل برای صفحه‌بندی چک"
    },
    {
      "sha": "064b508c710fe033183a66f26c485fdda9667c60",
      "at": "2026-12-18T21:37:13Z",
      "summary": "نمایش همهٔ چک‌های سررسید بدون منوی اضافه"
    },
    {
      "sha": "4dee766f81935087e7c2c5b0ac41f4352c33ff63",
      "at": "2026-12-18T12:26:45Z",
      "summary": "اصلاح آزمون انتخاب حجره"
    },
    {
      "sha": "1bca12d666ba6e72b5890b76d6e68850d41636ec",
      "at": "2026-12-18T12:25:52Z",
      "summary": "تفکیک منوی سازنده از فضای حجره"
    },
    {
      "sha": "ff9e4671cb5fcee8d313641020ed33d8d96fcf33",
      "at": "2026-12-18T12:13:53Z",
      "summary": "تنظیمات سازنده و یادداشت‌ها و تقویم خصوصی میز کار"
    },
    {
      "sha": "b8efb9359f6b503a44f14f4fcc61ea95ecd4de8a",
      "at": "2026-12-18T12:00:42Z",
      "summary": "تسویه با انتقال طرف حساب و اصلاح سند حسابرسی‌شده"
    },
    {
      "sha": "d9d434a09311ebc7a00602ca447870d5ae9957e4",
      "at": "2026-12-18T11:53:22Z",
      "summary": "ثبت واریز نقدی و بازبینی هشت آموزش سیب"
    },
    {
      "sha": "072e882788896616f06738d69b39ee374fb55f49",
      "at": "2026-12-18T11:45:33Z",
      "summary": "آزمون کالاهای خریداری‌شده در انبار"
    },
    {
      "sha": "ab38acdb4e0298662442ebac4da97843de299cb8",
      "at": "2026-12-18T11:44:08Z",
      "summary": "خرید نقدی و نسیه از فرم ورود بار"
    },
    {
      "sha": "f91af12450e79d56e5af4abb0c4ce0f8505b02fd",
      "at": "2026-12-18T11:35:05Z",
      "summary": "افتتاحیه و چک‌های باز در یک فرم"
    },
    {
      "sha": "8a071daf0eb5a05681992cf9cdc103dc668419fe",
      "at": "2026-12-18T10:10:08Z",
      "summary": "پایلوت خصوصی با ذخیره‌سازی و بازیابی پایدار"
    },
    {
      "sha": "5461c2f2f3cde2c817db70e5dbcf46f487b3434a",
      "at": "2026-12-18T10:00:23Z",
      "summary": "فروش نقدی بی‌نام و ماندهٔ ثابت رسید نسیه"
    },
    {
      "sha": "d8eac38ce578993eefbd6c198b377d89850d43f4",
      "at": "2026-12-18T09:52:45Z",
      "summary": "مقایسه دو آموزش فروش روزانه"
    },
    {
      "sha": "5b7c0ceffd072f391508add8a1689b246e1bf553",
      "at": "2026-12-18T09:42:54Z",
      "summary": "خرید نقدی و نسیه مستقیم در باربارکن"
    },
    {
      "sha": "596a2297bb618efb382d6e0ee6c2c9c07749157d",
      "at": "2026-12-18T09:35:44Z",
      "summary": "گروه‌بندی عملیات باربارکن بدون منوی اضافه"
    },
    {
      "sha": "178084e20dc2f4bfdb802a8067d9aa61a57ca684",
      "at": "2026-12-18T07:34:44Z",
      "summary": "محاسبه زنده و قابل ویرایش صافی"
    },
    {
      "sha": "b9e079697623d7eed26136dfa61987b98698d367",
      "at": "2026-12-18T07:16:25Z",
      "summary": "چاپ صورتحساب حق‌العمل انتخابی"
    },
    {
      "sha": "694ca5728bba726125f0fbadf7560bf395348477",
      "at": "2026-12-18T07:07:07Z",
      "summary": "منوی حق‌العمل، رسید باربری و پوشش صافی"
    },
    {
      "sha": "5b29b40f55320dca3c1c47075fe595e685afed1d",
      "at": "2026-12-18T06:56:52Z",
      "summary": "تکمیل تعاریف مبتنی بر ویدیو و دسته‌چک"
    },
    {
      "sha": "53a56b018dcd0ec52455d61bb447fdfba082388f",
      "at": "2026-12-18T05:28:20Z",
      "summary": "هویت بصری حجره‌بان"
    },
    {
      "sha": "c23f67394d5a46525162065444c33a6e64f76535",
      "at": "2026-12-18T00:36:01Z",
      "summary": "شرایط ثابت مشارکت بار و انتقال"
    },
    {
      "sha": "fcf4bd2c6f2e98821cd63f87b2679375d5b1dda9",
      "at": "2026-12-18T00:32:48Z",
      "summary": "چاپ A4، A5 و حرارتی"
    },
    {
      "sha": "96d7958c89e771491de99c70850feee87cf857ab",
      "at": "2026-12-18T00:21:51Z",
      "summary": "تطبیق دستی صورت حساب بانک با سابقه حسابرسی"
    },
    {
      "sha": "7a4df074740f2b08f85825f5f3b6088d27d4fca5",
      "at": "2026-12-18T00:15:28Z",
      "summary": "تمرین بازیابی پشتیبان و کنترل اسناد حسابداری"
    },
    {
      "sha": "bf348e01daebb4d6afa55e3e4669fcafdaf81296",
      "at": "2026-12-18T00:00:27Z",
      "summary": "تفکیک حساب‌های بانکی بدون تغییر سابقه"
    },
    {
      "sha": "0912d678578204eab2daf47261cb647cc5e46956",
      "at": "2026-12-17T23:55:01Z",
      "summary": "شرایط مشارکت، مقایسه بانک و کنترل بستن دوره"
    },
    {
      "sha": "217d0dcb282912daaa70499fca7f9d1af4a61346",
      "at": "2026-12-17T23:50:13Z",
      "summary": "اتصال بارنامه چندقلمی، فروش و صافی"
    },
    {
      "sha": "d534195fbd5ce206694e274ec1080f1aa93a4bb8",
      "at": "2026-12-17T23:02:26Z",
      "summary": "جدول فروش چندخریدار با ثبت یکپارچه"
    },
    {
      "sha": "8d009b8bb5d280356d6f2cee533ad9ab0e92fd39",
      "at": "2026-12-17T22:51:32Z",
      "summary": "اتصال فروش و صافی هر بار در یک پرونده"
    },
    {
      "sha": "fa43b21078107589977b69336d15abdcfc0fc611",
      "at": "2026-12-17T22:44:42Z",
      "summary": "گزارش پیشرفت حمل و مانده در مسیر"
    },
    {
      "sha": "afd1734cbf32894faec453b5a732741ceeaedb70",
      "at": "2026-12-17T22:39:35Z",
      "summary": "ورود بار حق‌العمل در منوی روزانه"
    },
    {
      "sha": "6df632599d4e81b4a4f099bbd2babd9ee9495293",
      "at": "2026-12-17T22:35:38Z",
      "summary": "پیش‌نمایش صافی، نسخه‌های حق‌العمل و قبض سردخانه"
    },
    {
      "sha": "227e49e0888feb9d69c3c062cb213c690625184d",
      "at": "2026-12-17T22:25:56Z",
      "summary": "بارنامه چندقلمی و انبارگردانی حسابرسی‌شده"
    },
    {
      "sha": "015f2afc5ce9e960a3234f6fed92281a6adfad4e",
      "at": "2026-12-17T22:22:30Z",
      "summary": "تفکیک سازمان، عضویت و انتخاب سال مالی"
    },
    {
      "sha": "35a64be57ddc1a40ef27cd1403faea01054b67ba",
      "at": "2026-12-17T22:12:48Z",
      "summary": "کنترل سال مالی، انتقال مانده و خزانه‌داری"
    },
    {
      "sha": "fcc52a471933a6e23c6454d3d67d970742069193",
      "at": "2026-12-17T22:03:13Z",
      "summary": "تفکیک آزمون موبایل و دسکتاپ"
    },
    {
      "sha": "84dbc31a88fe41696d9a3bf580ea8683ef0eca1e",
      "at": "2026-12-17T22:02:30Z",
      "summary": "تاریخ‌گیر شمسی قابل استفاده مجدد"
    },
    {
      "sha": "23c4e8f3bde35f38c7cf2146739d1fdd5eccbc2e",
      "at": "2026-12-17T21:55:01Z",
      "summary": "اصلاح جهت فلش RTL"
    },
    {
      "sha": "93307a386ada8ad4f50046d8a8ecce6471c520f7",
      "at": "2026-12-17T21:50:20Z",
      "summary": "شیت تمام‌ارتفاع، تأیید سفارشی و جداکننده هزارگان زنده"
    },
    {
      "sha": "fdcadb24d3bf4c4d7e3fc47f3a4f6aa3f595d4ac",
      "at": "2026-12-17T21:38:53Z",
      "summary": "میز کار و صفحه معرفی عمومی"
    },
    {
      "sha": "0b111b3647df0889f2cb3358a80080a741a58a3c",
      "at": "2026-12-17T21:31:08Z",
      "summary": "مستندات تغییرات و قوانین نگهداری"
    },
    {
      "sha": "b3bb593f0c00239dea4cff5d36228fe923bd0f47",
      "at": "2026-12-17T21:29:56Z",
      "summary": "گروه‌بندی منو بر مبنای سیب"
    },
    {
      "sha": "c836e2e238f0a34f3dab2872148c40eed5fadbf4",
      "at": "2026-12-17T21:20:36Z",
      "summary": "بازشدن انتخابگر روی فرم"
    },
    {
      "sha": "313e6fa2dcdbfbd2932fb0c47e2f99ef1c2974fd",
      "at": "2026-12-17T21:16:10Z",
      "summary": "Tailwind محلی و انیمیشن با رعایت کاهش حرکت"
    },
    {
      "sha": "4fbb23b1d4e87d5e8e0be0af9fba4de70e8ca55c",
      "at": "2026-12-17T21:07:25Z",
      "summary": "اعداد فارسی هنگام تایپ و فونت آفلاین وزیر"
    },
    {
      "sha": "351ae8d4e1d7d108af86b270a5f3816dbef5d501",
      "at": "2026-12-17T20:30:35Z",
      "summary": "ریال و تومان، مبلغ به حروف، میز کار و تنظیمات دستگاه"
    },
    {
      "sha": "f1d4e4a3356664784d715c6245da2b1b8b85e32e",
      "at": "2026-12-17T20:18:44Z",
      "summary": "محیط آموزشی پایلوت و راهنمای پذیرش"
    },
    {
      "sha": "a735f3108f2ea662df57d2b498a6de47bf05c86a",
      "at": "2026-12-17T20:01:38Z",
      "summary": "بهبود ثبت فاکتور با ماوس و لمس"
    },
    {
      "sha": "cd4222f691ce7711814a0b919de450e4f1554910",
      "at": "2026-12-17T17:49:13Z",
      "summary": "پیاده‌سازی آغازین حسابداری"
    }
  ]
};
const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const versionPattern = /^\d+\.\d+\.\d+$/;
const iso = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
const cleanSummary = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 500 && !/[\x00-\x1f\x7f]/.test(value);
export const releaseMetadata = async (): Promise<{current: Current; commits: Commit[]}> => {
  const unknown: Current = {sha: null, version: null, buildAt: null, changes: [], digest: null};
  // This is generated in CI from its checked-out commit, then baked into the image.
  // Never infer identity from a mutable tag, HTTP header, host clock or user input.
  try {
    const raw = JSON.parse(await readFile(new URL('../release-build.json', import.meta.url), 'utf8'));
    if (!shaPattern.test(raw.sha) || !versionPattern.test(raw.version) || !iso(raw.buildAt) ||
        !Array.isArray(raw.commits)) return {current: unknown, commits: historical.commits};
    const verified = new Map(historical.commits.map(c => [c.sha,c]));
    for (const c of raw.commits)
      if (c && typeof c.sha === 'string' && shaPattern.test(c.sha) && iso(c.at) && cleanSummary(c.summary) && !verified.has(c.sha))
        verified.set(c.sha, {sha:c.sha,at:c.at,summary:c.summary});
    const commits = [...verified.values()].sort((a,b) => b.at.localeCompare(a.at));
    if (!verified.has(raw.sha)) return {current: unknown, commits};
    const pinned = process.env.HOJ_RELEASE_IMAGE?.match(/@((?:sha256:)[a-f0-9]{64})$/)?.[1] ?? null;
    const changes = Array.isArray(raw.changes) ? raw.changes.filter(cleanSummary).slice(0,30) : [];
    return {current: {sha:raw.sha, version:raw.version, buildAt:raw.buildAt,
      changes: changes.length ? changes : [verified.get(raw.sha)!.summary], digest:pinned}, commits};
  } catch {
    return {current: unknown, commits: historical.commits};
  }
};

// Snapshot the user-visible range since the previous confirmed live revision.
// If ancestry is not available (legacy/offline or rollback), don't invent a range.
function changesSince(current: Current, commits: Commit[], previousSha: string | null): string[] {
  const from = commits.findIndex(c => c.sha === current.sha);
  const to = commits.findIndex(c => c.sha === previousSha);
  if (from < 0 || to <= from) return current.changes;
  return [...new Set([...current.changes, ...commits.slice(from,to).map(c => c.summary)])];
}
export async function setupReleaseHistory(c: PoolClient) {
  // Global installation metadata, not a tenant migration. Older compatible app images
  // ignore it, so rollback will not hit the tenant migration checksum guard.
  await c.query(`
    CREATE TABLE IF NOT EXISTS midaan_identity.release_history (
      id text PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('deployed','rollback','published','observed')),
      sha text NOT NULL CHECK(sha ~ '^[a-f0-9]{40}$'),
      version text, occurred_at text, precision text NOT NULL CHECK(precision IN ('exact','date','unknown')),
      summary jsonb NOT NULL CHECK(jsonb_typeof(summary)='array'),
      digest text CHECK(digest ~ '^sha256:[a-f0-9]{64}$'),
      actor_id bigint REFERENCES midaan_identity.account,
      created_at timestamptz NOT NULL DEFAULT now(),
      CHECK((precision='unknown')=(occurred_at IS NULL))
    );
    CREATE OR REPLACE FUNCTION midaan_identity.release_history_immutable() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Release history is append-only'; END; $$;
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='midaan_identity.release_history'::regclass
        AND tgname='release_history_immutable') THEN
        CREATE TRIGGER release_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
        ON midaan_identity.release_history FOR EACH STATEMENT
        EXECUTE FUNCTION midaan_identity.release_history_immutable();
      END IF;
    END $$;
  `);
  for (const e of historical.events)
    await c.query(`INSERT INTO midaan_identity.release_history(id,kind,sha,version,occurred_at,precision,summary,digest)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8) ON CONFLICT(id) DO NOTHING`,
      [e.id,e.kind,e.sha,e.version,e.at,e.precision,JSON.stringify(e.summary),e.digest]);
}
export async function readReleaseHistory(c: PoolClient, pilot: boolean) {
  const { current, commits } = await releaseMetadata();
  const events: ReleaseEvent[] = (await c.query(`SELECT id,kind,sha,version,occurred_at AS at,precision,summary,digest
     FROM midaan_identity.release_history ORDER BY occurred_at DESC NULLS LAST, created_at DESC,id`)).rows;
  const previous = events.find(e => e.kind === 'deployed' || e.kind === 'rollback');
  return {mode: pilot ? 'pilot' : 'standard', current: {...current, changes:previous?.sha===current.sha?previous.summary:changesSince(current,commits,previous?.sha??null)}, events, commits};
}
export async function recordRelease(c: PoolClient, pilot: boolean, actor: string, body: unknown) {
  if (!pilot) throw new ForbiddenException('ثبت انتشار فقط در محیط عملیاتی مجاز است.');
  const input = body as {kind?:unknown;confirmed?:unknown;expectedSha?:unknown;digest?:unknown} | null;
  const {current,commits} = await releaseMetadata();
  if (!current.sha || input?.expectedSha !== current.sha)
    throw new ConflictException('نسخهٔ جاری تغییر کرده یا هویت دقیق آن در دسترس نیست؛ دوباره بررسی کنید.');
  if (input?.confirmed !== true || (input.kind !== 'deployed' && input.kind !== 'rollback'))
    return fail('تأیید برقراری نسخه روی نشانی عملیاتی لازم است.');
  const supplied = input.digest;
  if (supplied !== null && (typeof supplied !== 'string' || !digestPattern.test(supplied)))
    return fail('شناسهٔ digest نامعتبر است.');
  if (current.digest && supplied !== current.digest)
    return fail('digest وارد شده با ایمیج مشخص‌شده برای اجرا یکی نیست.');
  // Serialize release recording; a double click must not invent a second deployment.
  await c.query('SELECT pg_advisory_xact_lock(790128)');
  const previous = (await c.query(`SELECT id,kind,sha,digest FROM midaan_identity.release_history
    WHERE kind IN ('deployed','rollback') ORDER BY occurred_at DESC NULLS LAST, created_at DESC,id LIMIT 1`)).rows[0];
  if (previous?.sha === current.sha && previous?.digest === supplied) return {id:previous.id,alreadyRecorded:true};
  if (input.kind === 'rollback' && !(await c.query(`SELECT 1 FROM midaan_identity.release_history
    WHERE sha=$1 AND kind IN ('deployed','rollback') LIMIT 1`,[current.sha])).rowCount)
    return fail('نسخهٔ مقصد بازگشت باید سابقهٔ استقرار تاییدشده داشته باشد.');
  const recordId = 'event-' + (await c.query('SELECT gen_random_uuid()::text AS id')).rows[0].id;
  await c.query(`INSERT INTO midaan_identity.release_history(id,kind,sha,version,occurred_at,precision,summary,digest,actor_id)
     VALUES($1,$2,$3,$4,to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'exact',$5::jsonb,$6,$7)`,
    [recordId,input.kind,current.sha,current.version,JSON.stringify(changesSince(current,commits,previous?.sha??null)),supplied,actor]);
  return {id: recordId, alreadyRecorded:false};
}
