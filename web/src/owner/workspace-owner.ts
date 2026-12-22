import { PendingButton, Loading } from '../ui/pending';
import { OwnerBackup } from './owner-backup';
import { OwnerReleases } from './owner-releases';
import {
  Component,
  EventEmitter,
  Input,
  Output,
  OnChanges,
  ViewChild,
  ElementRef,
} from '@angular/core';
import type { SimpleChanges } from '@angular/core';
import { Select } from '../ui/select';
import { Icon } from '../ui/icon';
import { faDigits, asciiDigits } from '../core/locale';
import { FormsModule } from '@angular/forms';
import { ChamberEditor, newChamber } from './chamber-editor';
import type { ChamberEdit, ChamberPerson, ChamberProfile } from './chamber-editor';
import { PersianDatePicker } from '../ui/persian-date-picker';
import { asIsoDate, parsePersianDate } from '../core/persian-date';
import type { OrganizationChoice, WorkspaceMember, YearCatalog } from '../auth/workspace-entry';

export type OwnerDetails = {
  organization: { id: string; name: string; profile: ChamberProfile; revision: number };
  members: WorkspaceMember[];
  people: ChamberPerson[];
  years: YearCatalog['years'];
};
export type OwnerMembership = WorkspaceMember;
export type OwnerAccount = {
  id: string;
  username: string;
  displayName: string;
  active: boolean;
  platformAdmin: boolean;
  chamberCount: number;
};
export type OwnerAccountChange =
  | { mode: 'create'; username: string; displayName: string; password: string }
  | { mode: 'edit'; id: string; displayName: string; active: boolean };
export type OwnerYear = { name: string; starts: string; ends: string };
type OwnerSection = 'chambers' | 'accounts' | 'members' | 'years' | 'backup' | 'releases';

@Component({
  selector: 'm-workspace-owner',
  imports: [
    PendingButton,
    Loading,
    FormsModule,
    PersianDatePicker,
    ChamberEditor,
    OwnerBackup,
    OwnerReleases,
    Select,
    Icon,
  ],
  templateUrl: './workspace-owner.html',
  styleUrl: './workspace-owner.css',
})
export class WorkspaceOwner implements OnChanges {
  @Input() backupEnabled = false;
  @Input() organizations: OrganizationChoice[] = [];
  @Input() selected = '';
  @Input() details: OwnerDetails | null = null;
  @Input() accounts: OwnerAccount[] = [];
  @Input() accountSaved = 0;
  @Input() chamberSaved = 0;
  @Input() busy = false;
  @Input() busyAction = '';
  @Input() error = '';
  @Input() notice = '';
  @Output() choose = new EventEmitter<string>();
  @Output() saveChamber = new EventEmitter<ChamberEdit>();
  @Output() assign = new EventEmitter<OwnerMembership>();
  @Output() saveAccount = new EventEmitter<OwnerAccountChange>();
  @Output() createYear = new EventEmitter<OwnerYear>();
  @Output() back = new EventEmitter<void>();
  @Output() signOut = new EventEmitter<void>();
  activeSection: OwnerSection = 'chambers';
  readonly sections = [
    { id: 'chambers', label: 'حجره‌ها', icon: 'warehouse', description: 'ساخت و انتخاب حجره' },
    { id: 'accounts', label: 'کاربران', icon: 'user', description: 'ثبت و ویرایش حساب' },
    {
      id: 'members',
      label: 'اعضا و دسترسی‌ها',
      icon: 'users',
      description: 'تخصیص نقش در هر حجره',
    },
    {
      id: 'years',
      label: 'سال‌های مالی',
      icon: 'calendar-days',
      description: 'تعریف سال برای حجره',
    },
    {
      id: 'backup',
      label: 'پشتیبان‌گیری',
      icon: 'box-archive',
      description: 'دانلود نسخهٔ رمزدار سامانه',
    },
    {
      id: 'releases',
      label: 'تاریخچهٔ انتشار',
      icon: 'clock-rotate-left',
      description: 'نسخه‌ها و سوابق استقرار',
    },
  ] as const;
  get organizationChoices() {
    return this.organizations.length
      ? this.organizations.map((org) => ({ value: org.id, label: org.name }))
      : [{ value: '', label: 'هنوز حجره‌ای وجود ندارد' }];
  }
  get accountChoices() {
    return this.accounts
      .filter((a) => a.active && !a.platformAdmin)
      .map((a) => ({
        value: a.username,
        label: a.displayName ? a.displayName + ' · ' + a.username : a.username,
      }));
  }
  name = '';
  starts = '';
  ends = '';
  username = '';
  role = 'seller';
  inputError = '';
  accountEditor: 'create' | 'edit' | null = null;
  editId = '';
  accountUsername = '';
  displayName = '';
  accountActive = true;
  accountPassword = '';
  accountSearch = '';
  @ViewChild('accountDialog') accountDialog?: ElementRef<HTMLDialogElement>;
  accountFilter: 'all' | 'active' | 'inactive' = 'all';
  discardAccount = false;
  private initialAccount: { displayName: string; active: boolean } | null = null;
  private accountReturnFocus: HTMLElement | null = null;
  @ViewChild('chamberDialog') chamberDialog?: ElementRef<HTMLDialogElement>;
  chamberEdit: ChamberEdit | null = null;
  discardChamber = false;
  private chamberInitial = '';
  private chamberReturn: HTMLElement | null = null;
  private linkedMember = '';
  readonly roles = [
    { value: 'admin', label: 'مدیر حجره' },
    { value: 'accountant', label: 'حسابدار' },
    { value: 'seller', label: 'فروشنده' },
    { value: 'warehouse', label: 'انباردار' },
  ];
  private readonly dateFormat = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  ngOnChanges(c: SimpleChanges) {
    if (c['accountSaved'] && !c['accountSaved'].firstChange) this.resetAccount();
    if (c['chamberSaved'] && !c['chamberSaved'].firstChange) this.resetChamber();
    if (c['selected']) {
      this.name = '';
      this.starts = '';
      this.ends = '';
      this.username = this.linkedMember;
      this.role = 'seller';
      this.inputError = '';
    }
    if (c['details'] && this.linkedMember && this.username === this.linkedMember)
      this.role =
        this.details?.members.find((m) => m.username === this.linkedMember)?.role ?? 'seller';
    if (c['notice'] && this.notice) {
      this.inputError = '';
      if (this.notice === 'سال مالی تعریف شد.') this.name = this.starts = this.ends = '';
    }
  }
  selectSection(section: OwnerSection) {
    if (this.busy || this.activeSection === section) return;
    this.activeSection = section;
    this.inputError = '';
    if (section !== 'members') this.linkedMember = '';
    this.resetAccount();
  }
  openChamber(edit: boolean, event: Event) {
    if (this.busy || this.chamberEdit || (edit && !this.details)) return;
    this.inputError = '';
    this.discardChamber = false;
    this.chamberReturn = event.currentTarget as HTMLElement;
    const org = this.details?.organization;
    const draft = edit && org ? { ...structuredClone(org.profile), name: org.name } : newChamber();
    this.chamberEdit = edit && org ? { id: org.id, revision: org.revision, draft } : { draft };
    this.chamberInitial = JSON.stringify(draft);
    requestAnimationFrame(() => {
      const dialog = this.chamberDialog?.nativeElement;
      if (!dialog?.isConnected || !this.chamberEdit) return;
      if (!dialog.open) dialog.showModal();
      document.getElementById('owner-new-org')?.focus();
    });
  }
  cancelChamber(event?: Event) {
    event?.preventDefault();
    if (this.busy || !this.chamberEdit) return;
    if (this.chamberInitial === JSON.stringify(this.chamberEdit.draft)) {
      this.resetChamber();
      return;
    }
    if (this.discardChamber) {
      this.continueChamber();
      return;
    }
    this.discardChamber = true;
    requestAnimationFrame(() => document.getElementById('chamber-continue')?.focus());
  }
  continueChamber() {
    this.discardChamber = false;
    requestAnimationFrame(() => document.getElementById('owner-new-org')?.focus());
  }
  resetChamber() {
    if (this.chamberDialog?.nativeElement.open) this.chamberDialog.nativeElement.close();
    this.chamberEdit = null;
    this.discardChamber = false;
    this.chamberInitial = '';
    this.inputError = '';
    const target = this.chamberReturn;
    this.chamberReturn = null;
    if (target)
      requestAnimationFrame(() =>
        (target.isConnected ? target : document.getElementById('owner-add-chamber'))?.focus(),
      );
  }
  writeChamber() {
    if (
      this.busy ||
      !this.chamberEdit ||
      this.discardChamber ||
      !this.chamberEdit.draft.name.trim()
    )
      return;
    this.saveChamber.emit(this.chamberEdit);
  }
  digits(s: string) {
    return faDigits(s);
  }
  member() {
    this.inputError = '';
    if (this.busy || !this.details) return;
    if (!/^[a-z0-9._-]{3,40}$/i.test(this.username.trim())) {
      this.inputError = 'نام کاربری باید ۳ تا ۴۰ نویسهٔ انگلیسی باشد.';
      return;
    }
    this.assign.emit({ username: this.username.trim(), role: this.role });
  }
  private readonly accountNumber = new Intl.NumberFormat('fa-IR');
  number(value: number) {
    return this.accountNumber.format(value);
  }
  accountInitial(a: OwnerAccount) {
    return Array.from((a.displayName || a.username).trim())[0]?.toUpperCase() || '؟';
  }
  private normalized(value: string) {
    return asciiDigits(value).trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  }
  get visibleAccounts() {
    const q = this.normalized(this.accountSearch).replace(/^@/, '');
    return this.accounts.filter(
      (a) =>
        (this.accountFilter === 'all' || a.active === (this.accountFilter === 'active')) &&
        (!q ||
          this.normalized(a.username).includes(q) ||
          this.normalized(a.displayName).includes(q)),
    );
  }
  clearAccountFilters() {
    this.accountSearch = '';
    this.accountFilter = 'all';
    document.getElementById('owner-account-search')?.focus();
  }
  resetAccount() {
    const dialog = this.accountDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    const target = this.accountReturnFocus;
    this.accountReturnFocus = null;
    this.accountEditor = null;
    this.editId = this.accountUsername = this.displayName = this.accountPassword = '';
    this.accountActive = true;
    this.discardAccount = false;
    this.initialAccount = null;
    this.inputError = '';
    if (target)
      requestAnimationFrame(() => {
        if (this.activeSection !== 'accounts' || this.accountEditor) return;
        (target.isConnected ? target : document.getElementById('owner-account-search'))?.focus();
      });
  }
  cancelAccount(event?: Event) {
    event?.preventDefault();
    if (this.busy || !this.accountEditor) return;
    const dirty = this.initialAccount
      ? this.displayName !== this.initialAccount.displayName ||
        this.accountActive !== this.initialAccount.active
      : !!(this.accountUsername || this.displayName || this.accountPassword);
    if (!dirty) {
      this.resetAccount();
      return;
    }
    if (this.discardAccount) {
      this.continueAccount();
      return;
    }
    this.discardAccount = true;
    requestAnimationFrame(() => document.getElementById('owner-account-continue')?.focus());
  }
  continueAccount() {
    this.discardAccount = false;
    requestAnimationFrame(() => document.getElementById('owner-account-display')?.focus());
  }
  editAccount(a?: OwnerAccount, event?: Event) {
    if (this.busy || this.accountEditor || a?.platformAdmin) return;
    this.resetAccount();
    this.accountReturnFocus = event?.currentTarget as HTMLElement | null;
    this.accountEditor = a ? 'edit' : 'create';
    if (a) {
      this.editId = a.id;
      this.accountUsername = a.username;
      this.displayName = a.displayName;
      this.accountActive = a.active;
      this.initialAccount = { displayName: a.displayName, active: a.active };
    }
    requestAnimationFrame(() => {
      const dialog = this.accountDialog?.nativeElement;
      if (!dialog?.isConnected || !this.accountEditor) return;
      if (!dialog.open) dialog.showModal();
      document.getElementById(a ? 'owner-account-display' : 'owner-account-username')?.focus();
    });
  }
  account() {
    this.inputError = '';
    if (this.busy || !this.accountEditor || this.discardAccount) return;
    const displayName = this.displayName.trim();
    if (this.accountEditor === 'edit') {
      this.saveAccount.emit({
        mode: 'edit',
        id: this.editId,
        displayName,
        active: this.accountActive,
      });
      return;
    }
    const username = this.accountUsername.trim();
    if (!/^[a-z0-9._-]{3,40}$/i.test(username)) {
      this.inputError = 'نام کاربری باید ۳ تا ۴۰ نویسهٔ انگلیسی باشد.';
      return;
    }
    if (this.accountPassword.length < 12) {
      this.inputError = 'رمز اولیه باید دست‌کم ۱۲ نویسه باشد.';
      return;
    }
    this.saveAccount.emit({
      mode: 'create',
      username,
      displayName,
      password: this.accountPassword,
    });
    this.accountPassword = '';
  }
  goMembership(a: OwnerAccount) {
    if (this.busy || !a.active || a.platformAdmin) return;
    this.selectSection('members');
    this.linkedMember = this.username = a.username;
    this.role = this.details?.members.find((m) => m.username === a.username)?.role ?? 'seller';
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[aria-label="حجرهٔ مورد مدیریت"] [role="combobox"]')
        ?.focus(),
    );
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
