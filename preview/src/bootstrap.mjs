import { makeOrganizationDemo } from './organization-demo.mjs';
const request = window.fetch.bind(window);
const css = document.querySelector('[data-main-module]');
const status = document.querySelector('#training-status');
const banner = document.querySelector('.training-banner');
if (banner) {
  const syncBanner = () => {
    document.documentElement.style.setProperty(
      '--training-banner-height',
      `${banner.getBoundingClientRect().height}px`,
    );
  };
  syncBanner();
  new ResizeObserver(syncBanner).observe(banner);
}
try {
  const migrations = await Promise.all(
    window.midaanMigrations.map(async (file) => {
      const response = await request(new URL('./schema/' + file, import.meta.url));
      if (!response.ok) throw Error('Missing schema: ' + file);
      return response.text();
    }),
  );
  const training = await makeOrganizationDemo(migrations);
  window.fetch = (input, opts) => {
    const url = new URL(
      typeof input === 'object' ? (input.url ?? input.href) : input,
      location.href,
    );
    if (url.origin === location.origin && url.pathname.startsWith('/api/'))
      return training.api(url.pathname.slice(5), opts, url.searchParams);
    return request(input, opts);
  };
  await import(new URL(css.dataset.mainModule, document.baseURI).href);
  status.hidden = true;
} catch (e) {
  status.textContent =
    'محیط تمرین باز نشد. یک بار صفحه را تازه‌سازی کنید یا با Chrome یا Safari امتحان کنید.';
  console.error('Midaan training initialization failed', e);
}
