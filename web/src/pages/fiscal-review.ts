import { Component, Input } from '@angular/core';
import { displayAmount, displayInteger, unitName } from '../core/locale';
import type { CurrencyUnit } from '../core/locale';
import { names } from '../catalog/config';

const dateOnly = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  dateStyle: 'short',
  timeZone: 'Asia/Tehran',
});
const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 });
@Component({ selector: 'm-fiscal-review', templateUrl: './fiscal-review.html' })
export class FiscalReview {
  @Input({ required: true }) record!: Record<string, any>;
  @Input() unit: CurrencyUnit = 'rial';
  readonly names = names;
  get year() {
    return this.record['year'];
  }
  get sections() {
    return [
      { title: 'ماندهٔ منتقل‌شده از سال قبلی', view: this.record['opening'] },
      { title: 'صورت انتقال پایان این سال', view: this.year['close_snapshot'] },
    ];
  }
  get currency() {
    return unitName(this.unit);
  }
  money(value: unknown) {
    return displayAmount(String(value ?? 0), this.unit);
  }
  date(value: string) {
    if (!value) return '—';
    return dateOnly.format(
      new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00Z' : value),
    );
  }
  count(v: number) {
    return displayInteger(v);
  }
  weight(v: string) {
    return number.format(Number(v) / 1000);
  }
}
