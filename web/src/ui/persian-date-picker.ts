import { Component, ElementRef, EventEmitter, Input, Output } from '@angular/core';
import { ModalShell } from './modal-shell';
import { Icon } from './icon';
import { faDigits, inputDigits } from '../core/locale';
import {
  MAX_PERSIAN_YEAR,
  MIN_PERSIAN_YEAR,
  displayPersianDate,
  firstWeekday,
  inYearRange,
  monthDays,
  parsePersianDate,
  persianMonths,
  persianWeekdays,
  shiftPersianDay,
  todayInTehran,
} from '../core/persian-date';
import type { PersianDate } from '../core/persian-date';

let pickerId = 0;
@Component({
  selector: 'm-persian-date',
  imports: [ModalShell, Icon],
  templateUrl: './persian-date-picker.html',
})
export class PersianDatePicker {
  @Input({ required: true }) label = '';
  @Input() value = '';
  @Output() valueChange = new EventEmitter<string>();
  readonly uid = 'persian-date-' + ++pickerId;
  readonly years = Array.from(
    { length: MAX_PERSIAN_YEAR - MIN_PERSIAN_YEAR + 1 },
    (_, i) => MIN_PERSIAN_YEAR + i,
  ).reverse();
  readonly months = persianMonths;
  readonly weekdays = persianWeekdays;
  readonly digits = faDigits;
  today = todayInTehran();
  cursor: PersianDate = { ...this.today };
  shown = false;
  touched = false;
  private returnFocus: HTMLElement | null = null;
  constructor(private readonly host: ElementRef<HTMLElement>) {}
  get selected() {
    return parsePersianDate(this.value);
  }
  get invalid() {
    return this.touched && !!this.value.trim() && !this.selected;
  }
  get year() {
    return this.cursor.jy;
  }
  get month() {
    return this.cursor.jm;
  }
  get heading() {
    return this.months[this.month - 1] + ' ' + faDigits(this.year);
  }
  get canPrev() {
    return this.year > MIN_PERSIAN_YEAR || this.month > 1;
  }
  get canNext() {
    return this.year < MAX_PERSIAN_YEAR || this.month < 12;
  }
  get weeks() {
    const start = firstWeekday(this.year, this.month),
      length = monthDays(this.year, this.month);
    return Array.from({ length: Math.ceil((start + length) / 7) }, (_, week) =>
      Array.from({ length: 7 }, (_, i) => {
        const day = 7 * week + i - start + 1;
        return day >= 1 && day <= length ? day : 0;
      }),
    );
  }
  edit(el: HTMLInputElement) {
    this.touched = false;
    const raw = el.value;
    const translated = inputDigits(raw, false);
    const digitsOnly = /^[۰-۹]{8}$/.test(translated);
    const text = digitsOnly
      ? translated.slice(0, 4) + '/' + translated.slice(4, 6) + '/' + translated.slice(6)
      : translated;
    if (raw !== text) {
      const start = el.selectionStart ?? raw.length,
        end = el.selectionEnd ?? start;
      const move = (pos: number) => pos + (digitsOnly ? Number(pos > 4) + Number(pos > 6) : 0);
      el.value = text;
      el.setSelectionRange(move(start), move(end));
    }
    this.emit(text);
  }
  blur() {
    this.touched = true;
    const valid = this.selected;
    if (valid) this.emit(displayPersianDate(valid));
  }
  private emit(next: string) {
    if (this.value !== next) {
      this.value = next;
      this.valueChange.emit(next);
    }
  }
  open(trigger: HTMLElement) {
    this.today = todayInTehran();
    this.cursor = this.selected ?? { ...this.today };
    this.returnFocus = trigger;
    this.shown = true;
    this.focusDay();
  }
  close(event?: Event) {
    event?.preventDefault();
    this.shown = false;
    const target = this.returnFocus;
    requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  }
  private focusDay() {
    requestAnimationFrame(() =>
      this.host.nativeElement
        .querySelector<HTMLElement>('.date-day[tabindex="0"]')
        ?.focus({ preventScroll: true }),
    );
  }
  markSelected(day: number) {
    const selection = this.selected;
    return (
      !!selection &&
      selection.jy === this.year &&
      selection.jm === this.month &&
      selection.jd === day
    );
  }
  markToday(day: number) {
    return this.today.jy === this.year && this.today.jm === this.month && this.today.jd === day;
  }
  describe(day: number) {
    return faDigits(day) + ' ' + this.heading;
  }
  rememberDay(day: number) {
    if (day !== this.cursor.jd) this.cursor = { ...this.cursor, jd: day };
  }
  choose(day: number) {
    this.commit({ ...this.cursor, jd: day });
  }
  chooseToday() {
    this.commit(this.today);
  }
  private commit(date: PersianDate) {
    this.emit(displayPersianDate(date));
    this.touched = false;
    this.close();
  }
  clear() {
    this.emit('');
    this.touched = false;
    this.close();
  }
  monthBy(delta: number, focus = false) {
    const index = this.year * 12 + this.month - 1 + delta;
    this.showMonth(Math.floor(index / 12), (index % 12) + 1, focus);
  }
  showMonth(year: number, month: number, focus = false) {
    if (!inYearRange(year) || month < 1 || month > 12) return;
    this.cursor = { jy: year, jm: month, jd: Math.min(this.cursor.jd, monthDays(year, month)) };
    if (focus) this.focusDay();
  }
  gridKey(e: KeyboardEvent) {
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      ![
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'PageUp',
        'PageDown',
      ].includes(e.key)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      this.monthBy((e.key === 'PageUp' ? -1 : 1) * (e.shiftKey ? 12 : 1), true);
      return;
    }
    const weekday = (firstWeekday(this.year, this.month) + this.cursor.jd - 1) % 7;
    const n =
      e.key === 'Home'
        ? -weekday
        : e.key === 'End'
          ? 6 - weekday
          : e.key === 'ArrowLeft'
            ? 1
            : e.key === 'ArrowRight'
              ? -1
              : e.key === 'ArrowDown'
                ? 7
                : -7;
    const target = shiftPersianDay(this.cursor, n);
    if (inYearRange(target.jy)) {
      this.cursor = target;
      this.focusDay();
    }
  }
}
