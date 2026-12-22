# انتشار حجره‌بان با GitHub Actions و رجیستری

این مسیر برای نسخه‌های تازهٔ برنامه است. PostgreSQL عملیاتی، Volume و پراکسی موجود دست‌نخورده می‌مانند. موفقیت Actions فقط به معنی آماده بودن یک ایمیج از سورس مشخص است، نه انتشار در سرور.

## ۱. ساخت خودکار از GitHub

- هر push روی `main` گردش [Release image (GHCR)](https://github.com/ErfanRaoofi/midaan-hesab/actions/workflows/release-image.yml) را اجرا می‌کند. اجرای دستی: GitHub → Actions → Release image (GHCR) → Run workflow → main. اجرا از شاخهٔ دیگر انتشار ندارد.
- گردش ساخت: نصب وابستگی‌ها با lockfile، یک بار build رابط و API، آزمون‌ها و PostgreSQL مصنوعی، یک ساخت Docker برای linux/amd64 از همان `dist` آزموده، سلامت ایمیج با یک PostgreSQL 17 موقت و بررسی نسخهٔ ابزار بکاپ، سپس push.
- GHCR: `ghcr.io/erfanraoofi/midaan-hesab`؛ برچسب‌های `sha-<SHA کامل>` و `v<نسخهٔ package.json>-<۱۲ نویسهٔ SHA>`. برچسب latest وجود ندارد. برچسب رجیستری ممکن است با اجرای دوباره تغییر کند؛ برای استقرار همیشه **digest** تأییدشدهٔ بخش Summary همان اجرا را ثبت کنید، نه صرفاً tag.
- در Summary مسیر کامل مانند `ghcr.io/erfanraoofi/midaan-hesab@sha256:…`، SHA سورس و وضعیت آزمون‌ها نوشته می‌شود. `org.opencontainers.image.revision` در ایمیج هم همان SHA است.

### اعتبارنامه و رجیستری دوم (اختیاری)

GHCR با `GITHUB_TOKEN` موقت داخلی گردش و دسترسی `contents: read` و `packages: write` برای همان job کار می‌کند. توکن PAT برای GitHub Actions لازم نیست. اگر سیاست مخزن یا سازمان ایجاد Package را منع کرده ‌باشد، مدیر باید این دسترسی را فقط برای این مخزن/گردش مجاز کند. بستهٔ خصوصی را بی‌دلیل عمومی نکنید و مجوز انتشار فونت‌ها و آیکون‌های تجاری را بررسی کنید. برای کشیدن بستهٔ خصوصی روی سرور، در Portainer → Registries → Add registry نوع Custom را انتخاب کنید، URL را `https://ghcr.io`، Authentication را فعال؛ نام کاربری GitHub و PAT کلاسیک فقط با `read:packages` (در صورت مجاز بودن بسته برای حساب) وارد کنید. نوع GitHub داخلی Portainer ممکن است Business Edition و نیازمند مجوز گسترده‌تر باشد؛ اینجا لازم نیست (راهنمای [GitHub](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)). رمز یا توکن را در Compose، مخزن، اسکرین‌شات و گفتگو ننویسید.

برای آینهٔ همزمان Docker Hub، ابتدا مخزن موردنظر را در حساب خودتان با سطح دسترسی مجاز ایجاد کنید. سپس GitHub → Settings → Secrets and variables → Actions:

| نوع | نام | مقدار |
|---|---|---|
| Variable | DOCKERHUB_IMAGE | `owner/repository` با حروف انگلیسی کوچک، بدون دامنه |
| Variable | DOCKERHUB_USERNAME | نام حساب مجاز Docker Hub |
| Secret | DOCKERHUB_TOKEN | توکن محدود push/pull مخزن مقصد |

اگر هر سه خالی باشند فقط GHCR منتشر می‌شود. اگر هر سه تنظیم باشند، همان ایمیج ساخته‌شده (بدون build دوباره) به Docker Hub هم با دو برچسب منتقل می‌شود. Digest هر رجیستری جداگانه بررسی و ثبت می‌شود. اگر تنظیمات ناقص یا push آینه ناموفق باشد، گردش خطا می‌دهد و Summary موفقیت GHCR را جدا نگه می‌دارد. مجدداً بی‌دلیل نسخهٔ موجود را overwrite نکنید.

## ۲. آماده‌سازی نسخهٔ جدید در Portainer بدون تغییر پایگاه

۱. از [راهنمای پایلوت](PORTAINER-RUNBOOK.fa.md) و [بازیابی پشتیبان](BACKUP-RECOVERY.fa.md) استفاده کنید. قبل از تغییر، SHA ایمیج فعلی، نام کانتینر، اتصال شبکه و Volume دیتابیس را فقط خواندنی بررسی کنید. از دیتابیس واقعی پشتیبان رمزدار بگیرید و روی دیتابیس جدا و خالی، با ابزار سازگار، بازیابی آزمایشی کنید. در پیش‌نمایش جدا آزمون کنید و پراکسی واقعی HTTPS و دانلود بکاپ را بسنجید. اگر مهاجرت ساختار DB وجود دارد، سازگاری برگشت برنامه را قبل از تغییر مشخص کنید.

۲. ایمیج را با **digest** از GHCR (یا mirror تأییدشده) به همان میزبان Pull کنید. از Portainer → Images → Pull image با Registry مجاز استفاده کنید یا روی میزبان:

```bash
docker pull ghcr.io/erfanraoofi/midaan-hesab@sha256:<DIGEST-VERIFIED>
docker image inspect --format '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' ghcr.io/erfanraoofi/midaan-hesab@sha256:<DIGEST-VERIFIED>
```

این دو دستور نمونه‌اند؛ digest دقیق Summary را جایگزین کنید. SHA و digest را با Release تطبیق دهید و Image ID ثبت کنید. اگر Pull نشد یا معماری میزبان متفاوت بود، ادامه ندهید.

۳. به جای نصب مجدد Stack قبلی یا ساخت DB جدید، از [compose.release-app.yaml](../compose.release-app.yaml) برای **Stack جداگانه، فقط app** استفاده کنید (Portainer → Stacks → Add stack → Repository از ref آزموده‌شده یا Web editor متن همین فایل). برای نام Stack و alias کاندیدا نام یکتا انتخاب کنید. اگر هنوز استقرار قبلی از طریق Repository است، مالکیت برنامه و پایگاه را بررسی کنید؛ Stack حاوی DB را حذف یا بازسازی نکنید. این فایل عمداً `build:`، سرویس DB، Volume، پورت عمومی و pull خودکار ندارد. شبکه‌های external از قبل باید وجود داشته باشند؛ نام آنها را حدس نزنید.

Environment variables (مقادیر رمزدار در Portainer خصوصی):

| نام | مقدار |
|---|---|
| HOJ_RELEASE_IMAGE | ref کامل digest یا برچسب محلی بازیابی با Image ID تأییدشده |
| HOJ_DB_NETWORK | نام دقیق شبکهٔ موجود دیتابیس |
| HOJ_PROXY_NETWORK | نام دقیق شبکهٔ موجود پراکسی |
| HOJ_APP_ALIAS | نام یکتای برنامهٔ کاندیدا در شبکهٔ پراکسی |
| DATABASE_URL | همان اتصال خصوصی دیتابیس تأییدشده؛ با نام میزبان قابل حل در شبکهٔ موجود |
| INIT_ADMIN_USER | مقدار فعلی نصب |
| INIT_ADMIN_PASSWORD | همان مقدار خصوصی قبلی؛ تغییر این مقدار در نصب فعلی رمز ورود کاربر موجود را عوض نمی‌کند |

با Pull policy برابر never، ابتدا Image را Pull/Load کنید؛ برای راه‌اندازی دوباره اینترنت لازم نیست. PostgreSQL نباید پورت عمومی بگیرد. اتصال به دیتابیس عملیاتی فقط پس از پیش‌نمایش جدا، تأیید سازگاری و اجازهٔ استقرار و بکاپ رمزدار انجام شود.

۴. پیش از تغییر upstream در Nginx Proxy Manager، سلامت کاندیدا و SHA موردنظر را بررسی کنید: از کنسول داخلی app `curl` یا Node fetch به `http://127.0.0.1:8080/api/health` باید HTTP 200 با mode pilot بدهد. NPM upstream به alias یکتای جدید روی شبکهٔ پراکسی و پورت 8080 وصل می‌شود؛ دامنه، HTTPS و SSL موجود حفظ شوند. در cutover، دو نسخهٔ برنامه روی DB واقعی همزمان برای کاربران در دسترس نباشند. پس از تأیید، ورود، انتخاب حجره/سال، نقش و عملیات فقط خواندنی، نمایش فونت و بکاپ را دوباره بررسی کنید. نسخهٔ قبلی تا پایان پذیرش برای rollback محفوظ بماند.

## ۳. برگشت آفلاین بدون build و pull مجدد

قبل از cutover، **ایمیج قبلی** و **ایمیج تأییدشدهٔ جدید** را روی همان میزبان محلی حفظ کنید. برای یک ایمیج دارای Image ID تأییدشده، روی میزبان (همان digest/ID واقعی را جایگزین کنید):

```bash
docker image inspect --format '{{.Id}}' <APP-IMAGE-ID-VERIFIED>
docker tag <APP-IMAGE-ID-VERIFIED> hojrehban-offline:release-<SHORT-IMAGE-ID>
docker image save --output /secure/local/path/hojrehban-release.tar hojrehban-offline:release-<SHORT-IMAGE-ID>
sha256sum /secure/local/path/hojrehban-release.tar
```

فایل tar و checksum و Image ID و SHA سورس ثبت‌شده را در محل خصوصی مناسب نگه دارید. این فایل ایمیج است، نه پشتیبان دیتابیس. برچسب محلی را به ایمیج دیگر اختصاص ندهید؛ آن را فقط به‌عنوان نام قابل جست‌وجو بکار ببرید و قبل از استفاده Image ID را کنترل کنید.

اگر ایمیج از cache حذف شد، ابتدا checksum فایل را بررسی و سپس `docker load --input /secure/local/path/hojrehban-release.tar` اجرا کنید. پس از Load، Image ID و برچسب محلی را از Docker inspect با دفتر انتشار تطبیق دهید. در Compose فقط `HOJ_RELEASE_IMAGE` را روی برچسب محلی تأییدشده یا ref digest قبلی موجود تنظیم کنید. شبکه‌ها، URL دیتابیس و Volume را تغییر ندهید. اگر old app با alias قبلی همچنان سالم است، بازگشت upstream NPM به همان alias ممکن است سریع‌تر باشد. هماهنگی schema و نشست‌ها را جدا بررسی کنید. `docker compose down -v`، prune و پاک کردن Volume ممنوع؛ بازگردانی دیتابیس عملیاتی فرآیند جداگانه و نیازمند مجوز جداگانه است.

## ۴. معیار پذیرش

- GitHub Actions سبز، Digest قابل دریافت و SHA در label قابل تطبیق.
- Pull روی میزبان مقصد، rollback cue و فایل محفوظ آفلاین تأیید شوند.
- نسخهٔ کاندیدا در پیش‌نمایش جدا با DB مصنوعی، تست مرورگر و دانلود رمزدار/بازیابی مستقل از DB اصلی آزموده شود.
- URL عملیاتی، صحت نقش‌ها و نسخهٔ قابل مشاهده پس از cutover تأیید شود. هیچ مرحله‌ای خودکار به سرور اصلی deploy نمی‌کند.


### تاریخچه نسخه‌ها در تنظیمات سازنده
پس از ساخت، CI مشخصات واقعی کد را با SHA کامل، زمان UTC ساخت و عنوان تغییرات در ایمیج می‌گذارد؛ Git log فقط تاریخچهٔ کد است و موفقیت CI فقط انتشار رجیستری. هیچ‌کدام ثبت استقرار عملیاتی نیستند.
پس از انتقال پراکسی به نسخهٔ تأییدشده و کنترل `/api/health` روی نشانی واقعی، به تنظیمات سازنده ← تاریخچه نسخه‌ها بروید؛ SHA را با برچسب OCI ایمیج و digest با Summary گردش تطبیق دهید و «ثبت استقرار» را تأیید کنید. رکورد با ساعت DB و کاربر سازنده در جدول مستقل `midaan_identity.release_history` درج می‌شود. در مرحلهٔ آزمایش، مسیر موقت، یا محیط آموزش هرگز این تأیید را نزنید. رکوردهای قبلی قابل حذف/ویرایش از API نیستند. Backup کامل جدول را هم نگه می‌دارد.
برای بازگشت، نسخهٔ قبلاً مستقرشده را از digest یا فایل آفلاین معتبر برگردانید، سلامت HTTPS و SHA را مجدداً بررسی و از روی نسخهٔ برگشتی «ثبت بازگشت» را تأیید کنید. اگر ایمیج خیلی قدیمی است و این صفحه ندارد، زمان واقعی، SHA، digest و مدرک سلامت را در دفتر عملیات نگه دارید؛ آن استقرار به‌طور خودکار ثبت نمی‌شود و صفحه نباید ادعای ثبت آن را کند.
تاریخچهٔ ساخت در GitHub Actions و تغییرات کد در Git باقی می‌ماند؛ انتشارهایی که هرگز روی این نصب اجرا نشده‌اند به‌صورت خودکار به رکورد استقرار تبدیل نمی‌شوند. این صفحه برای مشاهده آفلاین به API خارجی یا توکن GitHub نیاز ندارد. رکوردهای تاریخی مستندِ سرور اولیه فقط با تاریخ/زمان تأییدشده درج شده‌اند.
