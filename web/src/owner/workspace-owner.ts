import { Component, EventEmitter, Input, Output, OnChanges } from '@angular/core';
import type { SimpleChanges } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersianDatePicker } from '../ui/persian-date-picker';
import { Select } from '../ui/select';
import { Icon } from '../ui/icon';
import type { IconName } from '../ui/icon';
import { asIsoDate, parsePersianDate } from '../core/persian-date';
import type { OrganizationChoice, WorkspaceMember, YearCatalog } from '../auth/workspace-entry';

export type OwnerDetails = {
  organization: { id: string; name: string };
  members: WorkspaceMember[];
  years: YearCatalog['years'];
};
export type OwnerMembership = WorkspaceMember & { password?: string };
export type OwnerYear = { name: string; starts: string; ends: string };
type OwnerSection = 'chambers' | 'members' | 'years';

@Component({
  selector: 'm-workspace-owner',
  imports: [FormsModule, PersianDatePicker, Select, Icon],
  templateUrl: './workspace-owner.html',
  styleUrl: './workspace-owner.css',
})
export class WorkspaceOwner implements OnChanges {
  @Input() organizations: OrganizationChoice[] = [];
  @Input() selected = '';
  @Input() details: OwnerDetails | null = null;
  @Input() busy = false;
  @Input() error = '';
  @Input() notice = '';
  @Output() choose = new EventEmitter<string>();
  @Output() createOrg = new EventEmitter<string>();
  @Output() assign = new EventEmitter<OwnerMembership>();
  @Output() createYear = new EventEmitter<OwnerYear>();
  @Output() back = new EventEmitter<void>();
  @Output() signOut = new EventEmitter<void>();
  activeSection: OwnerSection = 'chambers';
  readonly sections: { id: OwnerSection; label: string; icon: IconName; description: string }[] = [
    { id: 'chambers', label: 'حجره‌ها', icon: 'warehouse', description: 'ساخت و انتخاب حجره' },
    { id: 'members', label: 'اعضا و دسترسی‌ها', icon: 'users', description: 'عضویت و نقش کاربران' },
    {
      id: 'years',
      label: 'سال‌های مالی',
      icon: 'calendar-days',
      description: 'تعریف سال برای حجره',
    },
  ];
  newOrg = '';
  name = '';
  starts = '';
  ends = '';
  username = '';
  role = 'seller';
  password = '';
  newAccount = false;
  inputError = '';
  readonly roles = [
    { value: 'admin', label: 'مدیر حجره' },
    { value: 'accountant', label: 'حسابدار' },
    { value: 'seller', label: 'فروشنده' },
    { value: 'warehouse', label: 'انباردار' },
  ];
  readonly accountModeChoices = [
    { value: 'existing', label: 'تخصیص حساب موجود' },
    { value: 'new', label: 'ساخت حساب جدید' },
  ];
  get organizationChoices() {
    return this.organizations.length
      ? this.organizations.map((org) => ({ value: org.id, label: org.name }))
      : [{ value: '', label: 'هنوز حجره‌ای وجود ندارد' }];
  }
  get accountMode() {
    return this.newAccount ? 'new' : 'existing';
  }
  setAccountMode(value: string) {
    this.newAccount = value === 'new';
    this.password = '';
  }
  private readonly dateFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  ngOnChanges(c: SimpleChanges) {
    if (c['selected']) {
      this.name = '';
      this.starts = '';
      this.ends = '';
      this.username = '';
      this.password = '';
      this.newAccount = false;
      this.role = 'seller';
      this.inputError = '';
    }
    if (c['notice'] && this.notice) {
      this.inputError = '';
      if (this.notice === 'حجره ساخته شد.') this.newOrg = '';
      if (this.notice === 'سال مالی تعریف شد.') this.name = this.starts = this.ends = '';
    }
  }
  selectSection(section: OwnerSection) {
    if (this.busy || this.activeSection === section) return;
    this.activeSection = section;
    this.inputError = '';
    this.password = '';
  }
  create() {
    this.inputError = '';
    const value = this.newOrg.trim();
    if (!this.busy && value) this.createOrg.emit(value);
  }
  member() {
    this.inputError = '';
    if (this.busy || !this.details) return;
    if (!/^[a-z0-9._-]{3,40}$/i.test(this.username.trim())) {
      this.inputError = 'نام کاربری باید ۳ تا ۴۰ نویسهٔ انگلیسی باشد.';
      return;
    }
    if (this.newAccount && this.password.length < 12) {
      this.inputError = 'رمز اولیه باید دست‌کم ۱۲ نویسه باشد.';
      return;
    }
    this.assign.emit({
      username: this.username.trim(),
      role: this.role,
      ...(this.newAccount ? { password: this.password } : {}),
    });
    this.password = '';
  }
  year() {
    this.inputError = '';
    if (this.busy || !this.details) return;
    const a = parsePersianDate(this.starts),
      b = parsePersianDate(this.ends);
    if (!this.name.trim() || !a || !b) {
      this.inputError = 'عنوان و دو تاریخ شمسی معتبر را وارد کنید.';
      return;
    }
    const starts = asIsoDate(a),
      ends = asIsoDate(b);
    if (starts > ends) {
      this.inputError = 'تاریخ پایان نباید پیش از شروع باشد.';
      return;
    }
    this.createYear.emit({ name: this.name.trim(), starts, ends });
  }
  roleLabel(role: string) {
    return this.roles.find((r) => r.value === role)?.label ?? role;
  }
  stateLabel(state: string) {
    return state === 'fiscal_active' ? 'فعال' : state === 'fiscal_closed' ? 'بسته' : 'تعریف‌شده';
  }
  date(day: string) {
    return this.dateFormat.format(new Date(day + 'T12:00:00Z'));
  }
}
