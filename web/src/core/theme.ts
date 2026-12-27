export type ThemeId = 'chamber' | 'night' | 'paper' | 'market' | 'ink';
export type FontId = 'yekan' | 'abar';

export const themes: { id: ThemeId; name: string; hint: string; color: string }[] = [
  { id: 'chamber', name: 'حجره', hint: 'سبز طاق و کاغذ برند', color: '#073E3A' },
  { id: 'night', name: 'شب', hint: 'میز کار تیره برای نور کم', color: '#101816' },
  { id: 'paper', name: 'کاغذ', hint: 'زمینهٔ کرم و متن گرم', color: '#8A5A28' },
  { id: 'market', name: 'بازار', hint: 'مس و نارنجی میدان', color: '#C46A1B' },
  { id: 'ink', name: 'جوهر', hint: 'سایدبار تیره و سطح روشن', color: '#0B1220' },
];

export const fonts: { id: FontId; name: string; hint: string; family: string }[] = [
  { id: 'yekan', name: 'یکان‌بخ', hint: 'قلم اصلی میز کار', family: 'Yekan Bakh FaNum' },
  { id: 'abar', name: 'ابر', hint: 'قلم ابر با رقم فارسی', family: 'AbarMidFaNum' },
];

export function isTheme(value: unknown): value is ThemeId {
  return themes.some((theme) => theme.id === value);
}

export function isFont(value: unknown): value is FontId {
  return fonts.some((font) => font.id === value);
}

export function prefsStorageKey() {
  return (
    (document.documentElement.hasAttribute('data-midaan-demo') ? 'midaan-preview' : 'midaan-app') +
    '-display-v1'
  );
}

export function applyTheme(id: ThemeId) {
  document.documentElement.dataset.theme = id;
  const meta = document.querySelector('meta[name="theme-color"]');
  const theme = themes.find((item) => item.id === id);
  if (meta && theme) meta.setAttribute('content', theme.color);
}

export function applyFont(id: FontId) {
  document.documentElement.dataset.font = id;
}

export function applyStoredTheme() {
  try {
    const prefs = JSON.parse(localStorage.getItem(prefsStorageKey()) ?? '{}');
    applyTheme(isTheme(prefs.theme) ? prefs.theme : 'chamber');
    applyFont(isFont(prefs.font) ? prefs.font : 'yekan');
  } catch {
    applyTheme('chamber');
    applyFont('yekan');
  }
}
