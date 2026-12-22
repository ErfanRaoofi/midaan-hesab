import { PendingButton, Loading } from '../ui/pending';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  OnChanges,
  OnDestroy,
  signal,
} from '@angular/core';
import type { SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersianDatePicker } from '../ui/persian-date-picker';
import { Icon } from '../ui/icon';
import { asIsoDate, parsePersianDate } from '../core/persian-date';
import { amountWords, displayAmount, displayInteger, faDigits, unitName } from '../core/locale';
import type { CurrencyUnit } from '../core/locale';
import type { Page } from '../catalog/config';

type Daily = { day: string; amount: string };
type Stock = { id: string; name: string; grams: string };
type Invoice = { id: string; buyer: string; total: string; at: string };
export type DashboardData = {
  day: string;
  day_closed: boolean;
  shift_open: boolean;
  invoices: string | null;
  gross: string | null;
  due: string | null;
  stock_g: string;
  open_lots: string;
  trend: Daily[] | null;
  recent: Invoice[] | null;
  products: Stock[];
};
export type DashboardChamber = {
  name: string;
  hallNumber: string;
  boothNumber: string;
  image: string | null;
  privateDetails?: {
    address: string;
    phones: { label: string; number: string }[];
    peopleCount: number;
  };
};
type PersonalNote = { id: string; text: string; noteDay: string; reminderOn: string | null };
type DueCheque = {
  id: string;
  ref: string;
  party: string;
  direction: 'in' | 'out';
  state: string;
  due: string;
  amount: string;
};
export type DashboardPlannerData = {
  today: string;
  notes: PersonalNote[];
  reminders: PersonalNote[];
  cheques: DueCheque[] | null;
  chequePages: { total: number; page: number; pages: number } | null;
};
export type DashboardPlannerAction =
  { action: 'create'; text: string; reminderOn: string | null } | { action: 'dismiss'; id: string };
const timeZone = 'Asia/Tehran';
const dayFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  day: 'numeric',
  month: 'long',
  weekday: 'long',
  year: 'numeric',
  timeZone,
});
const shortDay = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  day: 'numeric',
  month: 'short',
  timeZone,
});
const clockFormat = new Intl.DateTimeFormat('fa-IR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone,
});
const liveClockFormat = new Intl.DateTimeFormat('fa-IR-u-nu-arabext', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone,
});
const isoCalendar = new Intl.DateTimeFormat('en-CA', {
  calendar: 'gregory',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone,
});
const isoDay = (date: Date) => {
  const parts = isoCalendar.formatToParts(date);
  return ['year', 'month', 'day']
    .map((name) => parts.find((x) => x.type === name)?.value)
    .join('-');
};
const weightFormat = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 });
const dateAtNoon = (day: string) => new Date(day + 'T12:00:00Z');

@Component({
  selector: 'm-workspace-dashboard',
  imports: [PendingButton, Loading, FormsModule, PersianDatePicker, Icon],
  templateUrl: './workspace-dashboard.html',
  styleUrl: './workspace-dashboard.css',
})
export class WorkspaceDashboard implements OnChanges, OnDestroy {
  @Input() data: DashboardData | null = null;
  @Input() chamber: DashboardChamber | null = null;
  @Input() chamberName = '';
  @Output() manageChamber = new EventEmitter<void>();
  digits(value: unknown) {
    return faDigits(value);
  }
  @Input() pages: Page[] = [];
  @Input() unit: CurrencyUnit = 'rial';
  @Input() showWords = true;
  @Input() role = '';
  @Input() loading = false;
  @Input() openingSale = false;
  @Input() detailKey: string | null = null;
  @Input() plannerActionKey = '';
  @Input() error = '';
  @Input() planner: DashboardPlannerData | null = null;
  @Input() plannerLoading = false;
  @Input() plannerError = '';
  @Input() plannerSavedVersion = 0;
  @Output() settings = new EventEmitter<void>();
  @Output() refresh = new EventEmitter<void>();
  @Output() navigate = new EventEmitter<string>();
  @Output() sale = new EventEmitter<void>();
  @Output() invoice = new EventEmitter<string>();
  @Output() plannerAction = new EventEmitter<DashboardPlannerAction>();
  @Output() plannerRefresh = new EventEmitter<void>();
  @Output() chequePage = new EventEmitter<number>();
  period = 7;
  draftNote = '';
  draftDate = '';
  draftError = '';
  readonly now = signal(new Date());
  private localDay = isoDay(this.now());
  private readonly timer = setInterval(() => {
    const date = new Date(),
      day = isoDay(date);
    this.now.set(date);
    if (day !== this.localDay) {
      this.localDay = day;
      this.plannerRefresh.emit();
    }
  }, 1000);
  ngOnDestroy() {
    clearInterval(this.timer);
  }
  ngOnChanges(changes: SimpleChanges) {
    if (changes['plannerSavedVersion'] && !changes['plannerSavedVersion'].firstChange) {
      this.draftNote = '';
      this.draftDate = '';
      this.draftError = '';
    }
  }
  get liveDate() {
    return dayFormat.format(this.now());
  }
  get liveClock() {
    return liveClockFormat.format(this.now());
  }
  get canSeeCheques() {
    return this.role === 'admin' || this.role === 'accountant';
  }
  reminderState(day: string | null) {
    if (!day) return '';
    const today = this.planner?.today ?? this.localDay;
    return day < today ? 'گذشته' : day === today ? 'امروز' : 'پیشِ رو';
  }
  saveNote() {
    const text = this.draftNote.trim();
    this.draftError = '';
    if (this.plannerLoading || !text) return;
    const raw = this.draftDate.trim(),
      parsed = raw ? parsePersianDate(raw) : null;
    if (raw && !parsed) {
      this.draftError = 'تاریخ یادآوری نامعتبر است.';
      return;
    }
    const reminderOn = parsed ? asIsoDate(parsed) : null;
    if (reminderOn && reminderOn < (this.planner?.today ?? this.localDay)) {
      this.draftError = 'تاریخ یادآوری نمی‌تواند قبل از امروز باشد.';
      return;
    }
    this.plannerAction.emit({ action: 'create', text, reminderOn });
  }
  get currency() {
    return unitName(this.unit);
  }
  get hasSales() {
    return this.data?.gross != null && this.data.due != null;
  }
  get canEnterSale() {
    return this.pages.some((p) => p.id === 'invoices') && !this.data?.day_closed;
  }
  get bars() {
    const data = this.data?.trend?.slice(-this.period) ?? [];
    const peak = Math.max(1, ...data.map((day) => Number(day.amount)));
    return data.map((day) => ({ ...day, percent: (Number(day.amount) / peak) * 100 }));
  }
  id(value: string | null | undefined) {
    return displayInteger(value ?? '0');
  }
  shortDate(value: string) {
    return shortDay.format(dateAtNoon(value));
  }
  fullDate(value: string) {
    return dayFormat.format(dateAtNoon(value));
  }
  time(value: string) {
    return clockFormat.format(new Date(value));
  }
  money(value: string | null | undefined) {
    return displayAmount(value ?? '0', this.unit);
  }
  words(value: string | null | undefined) {
    return amountWords(value ?? '0', this.unit);
  }
  weight(value: string) {
    return weightFormat.format(Number(value) / 1000);
  }
  stockPercent(value: string) {
    return (100 * Number(value)) / Math.max(1, Number(this.data?.stock_g ?? 0));
  }
}
