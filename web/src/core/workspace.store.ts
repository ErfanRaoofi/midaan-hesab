import { ApplicationRef, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { names, ops, pages } from '../catalog/config';
import { canRun, canViewPage, defaultGroup, groupsForRole } from '../catalog/navigation';
import type { MenuItem } from '../catalog/navigation';
import type {
  OwnerDetails,
  OwnerMembership,
  OwnerYear,
  OwnerAccount,
  OwnerAccountChange,
} from '../owner/workspace-owner';
import type { ChamberEdit } from '../owner/chamber-editor';
import type { OrganizationChoice, WorkspaceIdentity, YearCatalog } from '../auth/workspace-entry';
import { asIsoDate, parsePersianDate } from './persian-date';
import type {
  DashboardData,
  DashboardChamber,
  DashboardPlannerData,
  DashboardPlannerAction,
} from '../pages/workspace-dashboard';
import type { Field, Option, Page } from '../catalog/config';
import {
  amountInRials,
  amountWords,
  asciiDigits,
  displayAmount,
  displayInteger,
  entryText,
  faDigits,
  unitName,
  ungroup,
} from './locale';
import type { CurrencyUnit } from './locale';
import {
  ApiError,
  api,
  currentRequestContext,
  setRequestScope,
  requestPending,
} from './api-client';
import {
  applyFont,
  applyTheme,
  fonts,
  isFont,
  isTheme,
  themes,
  type FontId,
  type ThemeId,
} from './theme';
type Row = Record<string, any>;
type SaleLine = {
  lot: string;
  weight: string;
  price: string;
  discount: string;
  grossGrams?: number;
  tareGrams?: number;
};
type BatchLine = {
  bankAccount: string;
  lot: string;
  mode: 'cash' | 'named';
  buyer: string;
  weight: string;
  price: string;
  received: string;
  bankReceived: string;
};
type SendLine = { lot: string; weight: string };
type PurchaseLine = {
  seller: string;
  product: string;
  weight: string;
  price: string;
  mode: 'cash' | 'credit';
};
type JournalLine = {
  account: string;
  side: string;
  party: string;
  bankAccount?: string;
  amount: string;
};
type OpeningParty = {
  key: string;
  name: string;
  phone: string;
  code: string;
  role: 'buyer' | 'owner';
};
type OpeningCheque = {
  direction: 'in' | 'out';
  party: string;
  ref: string;
  bankName: string;
  bankAccount: string;
  amount: string;
  due: string;
};
type IntakeLine = {
  product: string;
  kind: 'consignment' | 'owned' | 'partnership';
  weightMode: 'net' | 'gross_tare';
  net: string;
  gross: string;
  tare: string;
  cost: string;
};
const fa = new Intl.NumberFormat('fa-IR');
const fWeight = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 });
const dateFa = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Tehran',
});
function norm(s: unknown) {
  return asciiDigits(s)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/٬/g, '')
    .trim()
    .toLowerCase();
}
const numberText = (s: string) => ungroup(s).trim();
function integer(s: string, label: string) {
  if (!/^\d+$/.test(numberText(s))) throw Error(label + ' را با عدد صحیح وارد کنید.');
  const n = Number(numberText(s));
  if (!Number.isSafeInteger(n)) throw Error(label + ' خارج از محدوده است.');
  return n;
}
function grams(s: string, label = 'وزن') {
  const v = numberText(s);
  if (!/^\d+(?:\.\d{1,3})?$/.test(v)) throw Error(label + ' را تا سه رقم اعشار وارد کنید.');
  const [a, b = ''] = v.split('.');
  return integer(a + b.padEnd(3, '0'), label);
}
function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const x = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return (
    x.slice(0, 8) +
    '-' +
    x.slice(8, 12) +
    '-' +
    x.slice(12, 16) +
    '-' +
    x.slice(16, 20) +
    '-' +
    x.slice(20)
  );
}
@Injectable({ providedIn: 'root' })
export class WorkspaceStore {
  demo = document.documentElement.hasAttribute('data-midaan-demo');
  train = document.documentElement.hasAttribute('data-midaan-training');
  unit: CurrencyUnit = 'rial';
  showWords = true;
  startPage = 'dashboard';
  invoicePaper: 'A5' | '80' | '58' = 'A5';
  theme: ThemeId = 'chamber';
  font: FontId = 'yekan';
  readonly themes = themes;
  readonly fonts = fonts;
  prefsNotice = '';
  get currencyLabel() {
    return unitName(this.unit);
  }
  get hasMoney() {
    return this.page.columns.some((c) => c[2] === 'money');
  }
  showSettings() {
    const p = this.visible.find((p) => p.id === 'settings');
    if (p) void this.go(p);
  }
  get dashboard() {
    return (this.rows[0] as DashboardData | undefined) ?? null;
  }
  async goFromDashboard(id: string) {
    const page = this.visible.find((p) => p.id === id);
    if (page) await this.go(page);
  }
  async newDashboardSale() {
    if (!this.can('sale') || this.dashboard?.day_closed) return;
    const page = this.visible.find((p) => p.id === 'invoices');
    if (page)
      await this.selectMenu({ page, name: page.name, action: 'sale' }, defaultGroup(page.id));
  }
  get issuedDue() {
    try {
      return (
        BigInt(this.invoice?.['total'] ?? 0) -
        BigInt(this.invoice?.['received'] ?? 0) -
        BigInt(this.invoice?.['bank_received'] ?? 0)
      );
    } catch {
      return 0n;
    }
  }
  get quickPages() {
    return this.visible.filter((p) =>
      ['invoices', 'lots', 'settlements', 'payments', 'journal', 'cheques'].includes(p.id),
    );
  }
  get prefsKey() {
    return (this.demo ? 'midaan-preview' : 'midaan-app') + '-display-v1';
  }
  readPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(this.prefsKey) ?? '{}');
      this.unit = p.unit === 'toman' ? 'toman' : 'rial';
      this.showWords = p.showWords !== false;
      this.startPage = p.startPage === 'invoices' ? 'invoices' : 'dashboard';
      this.invoicePaper =
        p.invoicePaper === '80' || p.invoicePaper === '58' ? p.invoicePaper : 'A5';
      this.theme = isTheme(p.theme) ? p.theme : 'chamber';
      this.font = isFont(p.font) ? p.font : 'yekan';
      this.navMode = p.navMode === 'tabs' ? 'tabs' : 'url';
      applyTheme(this.theme);
      applyFont(this.font);
    } catch {
      applyTheme(this.theme);
      applyFont(this.font);
    }
  }
  persistPrefs() {
    try {
      localStorage.setItem(
        this.prefsKey,
        JSON.stringify({
          unit: this.unit,
          showWords: this.showWords,
          startPage: this.startPage,
          invoicePaper: this.invoicePaper,
          theme: this.theme,
          font: this.font,
          navMode: this.navMode,
        }),
      );
      this.prefsNotice = 'تنظیمات در همین مرورگر ذخیره شد.';
    } catch {
      this.prefsNotice = 'مرورگر اجازهٔ ذخیره نداد؛ تنظیمات تا بستن صفحه فعال می‌ماند.';
    }
    this.refreshView();
  }
  setUnit(u: string) {
    this.unit = u === 'toman' ? 'toman' : 'rial';
    this.persistPrefs();
    this.refreshView();
  }
  setInvoicePaper(p: string) {
    this.invoicePaper = p === '80' || p === '58' ? p : 'A5';
    this.persistPrefs();
    this.refreshView();
  }
  setStart(p: string) {
    this.startPage = p === 'invoices' ? 'invoices' : 'dashboard';
    this.persistPrefs();
    this.refreshView();
  }
  setTheme(id: string) {
    this.theme = isTheme(id) ? id : 'chamber';
    applyTheme(this.theme);
    this.persistPrefs();
    this.refreshView();
  }
  setFont(id: string) {
    this.font = isFont(id) ? id : 'yekan';
    applyFont(this.font);
    this.persistPrefs();
    this.refreshView();
  }
  setNavMode(mode: string) {
    this.navMode = mode === 'tabs' ? 'tabs' : 'url';
    this.persistPrefs();
    this.refreshView();
  }
  readonly unitChoices = [
    { value: 'rial', label: 'ریال' },
    { value: 'toman', label: 'تومان' },
  ];
  readonly paperChoices = [
    { value: 'A5', label: 'برگهٔ A5' },
    { value: '80', label: 'رول حرارتی ۸۰ میلی‌متر' },
    { value: '58', label: 'رول حرارتی ۵۸ میلی‌متر' },
  ];
  readonly startChoices = [
    { value: 'dashboard', label: 'میز کار' },
    { value: 'invoices', label: 'فروش روزانه (در صورت دسترسی)' },
  ];
  readonly navChoices = [
    { value: 'url', label: 'نشانی و مسیر راهنما' },
    { value: 'tabs', label: 'تب' },
  ];
  readonly dueBandChoices = [
    { value: '', label: 'همه' },
    { value: 'overdue', label: 'سررسید گذشته' },
    { value: 'today', label: 'امروز' },
    { value: 'tomorrow', label: 'فردا' },
  ];
  readonly dueDirectionChoices = [
    { value: '', label: 'همه' },
    { value: 'in', label: 'دریافتی' },
    { value: 'out', label: 'پرداختی' },
  ];
  readonly saleModeChoices = [
    { value: 'no', label: 'فروش به شخص' },
    { value: 'yes', label: 'نقدی بدون نام' },
  ];
  readonly purchaseModeChoices = [
    { value: 'credit', label: 'نسیه' },
    { value: 'cash', label: 'نقدی' },
  ];
  readonly intakeKindChoices = [
    { value: 'consignment', label: 'حق‌العمل‌کاری' },
    { value: 'owned', label: 'خرید قطعی' },
    { value: 'partnership', label: 'شراکتی' },
  ];
  readonly weighModeChoices = [
    { value: 'net', label: 'وزن خالص مستقیم' },
    { value: 'gross_tare', label: 'ناخالص منهای وزن ظرف' },
  ];
  readonly batchModeChoices = [
    { value: 'cash', label: 'نقدی بدون نام' },
    { value: 'named', label: 'فروش به شخص' },
  ];
  readonly openingRoleChoices = [
    { value: 'buyer', label: 'مشتری' },
    { value: 'owner', label: 'صاحب‌بار' },
  ];
  readonly journalSideChoices = [
    { value: 'debit', label: 'بدهکار' },
    { value: 'credit', label: 'بستانکار' },
  ];
  readonly chequeDirectionChoices = [
    { value: 'in', label: 'دریافتی' },
    { value: 'out', label: 'پرداختی' },
  ];
  readonly receiptPaperChoices = [
    { value: 'A5', label: 'A5' },
    { value: '80', label: 'حرارتی ۸۰ میلی‌متر' },
    { value: '58', label: 'حرارتی ۵۸ میلی‌متر' },
  ];
  get partyRoleFilterChoices() {
    return [
      { value: 'none', label: 'بدون دسته' },
      ...this.partyRoles.map((role) => ({ value: role.key, label: role.label })),
    ];
  }
  get breadcrumb() {
    if (this.page.id === 'dashboard') return [];
    const group = this.menu.find((g) => g.id === this.activeMenu);
    return group ? [group.name, this.page.name] : [this.page.name];
  }
  rememberTab(page: { id: string; name: string }) {
    if (!this.openTabs.some((tab) => tab.id === page.id))
      this.openTabs = [...this.openTabs, { id: page.id, name: page.name }];
  }
  tabIcon(id: string) {
    return pages.find((page) => page.id === id)?.icon ?? 'file-lines';
  }
  async closeTab(id: string) {
    if (this.openTabs.length <= 1) return;
    const index = this.openTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const next = this.openTabs[index + 1] ?? this.openTabs[index - 1];
    this.openTabs = this.openTabs.filter((tab) => tab.id !== id);
    if (this.page.id === id && next) {
      const page = this.visible.find((item) => item.id === next.id);
      if (page) await this.go(page);
    }
  }
  routePage() {
    const raw = document.documentElement.hasAttribute('data-midaan-demo')
      ? (location.hash || '').replace(/^#\/?/, '').split('?')[0]
      : location.pathname.replace(/^\/app\/?/, '').replace(/\/$/, '');
    return this.visible.find((page) => page.id === raw) ?? null;
  }
  sessionPath() {
    if (this.ownerPanel && this.identity?.platformAdmin) return '/owner';
    if (!this.identity) return '/login';
    if (!this.identity.organization) return '/organizations';
    if (!this.identity.period) return '/years';
    if (this.archiveMode) return '/archive';
    if (!this.me) return '/login';
    const page =
      this.routePage() ??
      (this.setupOnly
        ? (this.visible.find((p) => p.id === 'fiscalYears') ?? this.firstPage())
        : this.firstPage());
    return '/' + (page?.id ?? 'dashboard');
  }
  async syncSessionRoute() {
    if (this.booting) return;
    const path = this.sessionPath();
    const current = this.router.url.split('?')[0] || '/';
    if (current !== path) await this.router.navigateByUrl(path);
  }
  async activatePage(id: string) {
    if (this.page.id === id) return true;
    const page = this.visible.find((item) => item.id === id);
    if (!page) return false;
    this.syncingRoute = true;
    const ok = await this.go(page, defaultGroup(page.id));
    this.syncingRoute = false;
    if (ok) this.hydratedPage = id;
    return ok;
  }
  firstPage() {
    return this.visible.find((p) => p.id === this.startPage) ?? this.visible[0];
  }
  labelUnit(label: string) {
    return label.replace(/ریال/g, this.currencyLabel);
  }
  asId(x: unknown) {
    try {
      return displayInteger(String(x));
    } catch {
      return faDigits(x);
    }
  }
  words(x: any) {
    try {
      return amountWords(x, this.unit);
    } catch {
      return '';
    }
  }
  fieldWords(raw: string, label = 'مبلغ') {
    if (!this.showWords || !raw.trim()) return '';
    try {
      return this.words(amountInRials(raw, this.unit, label));
    } catch {
      return '';
    }
  }
  tidy(raw: string) {
    return entryText(raw);
  }
  money(raw: string, label = 'مبلغ') {
    return amountInRials(raw, this.unit, label);
  }

  ops = ops;
  names = names;
  accounts = [
    'cash',
    'bank',
    'receivable',
    'payable',
    'inventory',
    'sales',
    'commission',
    'cogs',
    'loss',
    'cost_recovery',
    'cheque',
    'cheque_collection',
    'opening',
    'expense',
    'issued_cheque',
  ].map((value) => ({ value, label: names[value] }));
  identity: WorkspaceIdentity | null = null;
  organizations: OrganizationChoice[] = [];
  yearCatalog: YearCatalog | null = null;
  me: Row | null = null;
  booting = true;
  onboardingBusy = false;
  onboardingError = '';
  connected: boolean | null = null;
  navOpen = !this.onMobile;
  help = false;
  archiveRecord: Row | null = null;
  journalReference = '';
  journalNote = '';
  journalRecord: Row | null = null;
  get paperSize(): 'A5' | 'A4' | '80' | '58' | null {
    if (this.panel === 'receipt') return this.invoicePaper;
    if (
      ['settlementItem', 'settlementBatchOutput', 'intakeItem', 'storageItem'].includes(this.panel)
    )
      return 'A5';
    if (['partyStatementItem', 'journalItem', 'bankReviewItem', 'fiscalItem'].includes(this.panel))
      return 'A4';
    return null;
  }
  get paperOrganization() {
    return this.identity?.organization?.name ?? '';
  }
  get archiveMode() {
    return this.identity?.period?.mode === 'archive';
  }
  pilot = false;
  get setupOnly() {
    const u = this.identity;
    return (
      !!u?.organization &&
      u.period?.id === null &&
      (this.pilot || !['local', 'demo-market'].includes(u.organization.id))
    );
  }
  expandedMenu = '';
  activeMenu = '';
  page = pages[0];
  rows: Row[] = [];
  query = '';
  cursor = 0;
  loading = false;
  readonly requestPending = requestPending;
  private listSequence = 0;
  openingPanel: string | null = null;
  private openingSequence = 0;
  detailKey: string | null = null;
  private detailSequence = 0;
  saveMode: 'save' | 'print' | null = null;
  printing = false;
  private printSequence = 0;
  private clearReadActions() {
    this.detailSequence++;
    this.detailKey = null;
  }
  detailPending(r: Row, source = this.page.id) {
    return this.detailKey === source + ':' + r['id'];
  }
  private clearOpening() {
    this.openingSequence++;
    this.openingPanel = null;
  }
  pageError = '';
  notice = '';
  panel = '';
  model: Record<string, string> = {};
  refs: Record<string, Row[]> = {};
  invoice: Row | null = null;
  journal: Row[] = [];
  settlement: Row | null = null;
  fiscal: Row | null = null;
  fiscalStatus: Row | null = null;
  partyStatement: Row | null = null;
  manifest: Row | null = null;
  storageReceipt: Row | null = null;
  consignmentCase: Row | null = null;
  receiptConsignment: string | null = null;
  receiptManifest = false;
  batchLines: BatchLine[] = [];
  batchReceipt: { scope: string; manifest: boolean; id: string; invoices: string[] } | null = null;
  statementRows: Row | null = null;
  statementCandidates: Row | null = null;
  statementHistory: Row | null = null;
  chosenStatementJournal: Row | null = null;
  statementFilter: Row | null = null;
  statementForm: Record<string, string> = {};
  bankResult: Row | null = null;
  termsResult: Row | null = null;
  partnershipLotResult: Row | null = null;
  termsShares: { party: string; percent: string }[] = [];
  readonly bankMetrics = [
    ['opening', 'ماندهٔ ابتدا'],
    ['deposits', 'واریز'],
    ['withdrawals', 'برداشت'],
    ['closing', 'ماندهٔ پایان'],
  ];
  settleRows: Row[] = [];
  settleHasMore = false;
  settlePick = new Set<string>();
  settleLoading = false;
  settleLoadError = '';
  settleRefreshRequired = false;
  private settleLoadId = 0;
  intakeLines: IntakeLine[] = [];
  sendLines: SendLine[] = [];
  purchaseLines: PurchaseLine[] = [];
  lines: SaleLine[] = [];
  weighRow = -1;
  grossInput = '';
  tareInput = '';
  entries: JournalLine[] = [];
  openingPeople: OpeningParty[] = [];
  openingCheques: OpeningCheque[] = [];
  private openingPersonKey = 0;
  busy = false;
  error = '';
  dirty = false;
  origin: HTMLElement | null = null;
  requestKey = '';
  uncertain = false;
  payloadSnapshot = '';
  lastInput: HTMLInputElement | null = null;
  filters: Record<string, string> = {};
  payType = 'cash';
  prior = 0;
  dueBand = '';
  dueDirection = '';
  leavePrompt: { resolve: (discard: boolean) => void; trigger: HTMLElement | null } | null = null;
  private readonly router = inject(Router);
  private syncingRoute = false;
  navMode: 'url' | 'tabs' = 'url';
  openTabs: { id: string; name: string }[] = [];
  private readonly app = inject(ApplicationRef);
  private bootWait: Promise<void> | null = null;
  private hydratedPage = '';
  private markReady: () => void = () => {};
  private readonly ready = new Promise<void>((resolve) => {
    this.markReady = resolve;
  });
  constructor() {
    this.readPrefs();
    this.bootWait = this.boot();
  }
  readonly viewStamp = signal(0);
  refreshView() {
    this.viewStamp.update((n) => n + 1);
    queueMicrotask(() => {
      try {
        this.app.tick();
      } catch {
        /* Bootstrap or an in-progress check can defer the next paint. */
      }
    });
  }
  whenReady() {
    return this.ready;
  }
  get role() {
    return this.me?.['role'] ?? '';
  }
  get visible() {
    return pages.filter(
      (p) =>
        canViewPage(p, this.role) &&
        (!this.setupOnly || ['fiscalYears', 'settings'].includes(p.id)),
    );
  }
  get menu() {
    const allowed = new Set(this.visible.map((p) => p.id));
    return groupsForRole(this.role)
      .map((g) => ({ ...g, items: g.items.filter((i) => allowed.has(i.page.id)) }))
      .filter((g) => g.items.length);
  }
  get onMobile() {
    return window.matchMedia('(max-width:900px)').matches;
  }
  hideNav() {
    this.navOpen = false;
    document.getElementById('nav-toggle')?.focus();
  }
  syncNavForViewport(wasMobile: boolean) {
    const mobile = this.onMobile;
    if (mobile === wasMobile) return wasMobile;
    this.navOpen = !mobile;
    this.refreshView();
    return mobile;
  }
  async selectMenu(item: MenuItem, group: string) {
    if (item.action && !this.can(item.action)) return;
    const mobile = this.onMobile;
    if (
      !(await this.go(item.page, group)) ||
      this.page.id !== item.page.id ||
      this.activeMenu !== group
    )
      return;
    if (item.action) {
      await this.open(item.action, item.preset);
      if (mobile && this.panel === item.action)
        this.origin =
          document.querySelector<HTMLElement>('.new-action') ??
          document.getElementById('nav-toggle');
    } else if (mobile) {
      document.getElementById('workspace-title')?.focus();
    }
  }
  readonly partyRoles = [
    { key: 'buyer', label: 'خریدار' },
    { key: 'owner', label: 'صاحب‌بار' },
    { key: 'partner', label: 'شریک' },
  ];
  partyGroup = '';
  partyGroups: string[] = [];
  partyLabel(r: Row) {
    return (
      this.partyRoles
        .filter((x) => r['business_roles']?.includes(x.key))
        .map((x) => x.label)
        .join('، ') || 'بدون دسته'
    );
  }
  setPartyGroup(key: string) {
    this.partyGroup = key;
    this.partyGroups = key ? [key] : [];
    this.cursor = 0;
  }
  setPartyGroups(keys: string[]) {
    this.partyGroups = keys;
    this.partyGroup = keys.length === 1 ? keys[0] : keys.length ? keys.join(',') : '';
    this.cursor = 0;
  }
  get editingParty() {
    return ['party', 'partyEdit'].includes(this.panel);
  }
  get editingDefinition() {
    return ['productEdit', 'partyEdit', 'userDisplayName'].includes(this.panel);
  }
  get canEditDefinition() {
    return (
      (this.page.id === 'products' && this.can('productEdit')) ||
      (this.page.id === 'parties' && this.can('partyEdit')) ||
      (this.page.id === 'users' && this.can('userDisplayName'))
    );
  }
  hasPartyRole(key: string) {
    return (this.model['businessRoles'] ?? '').split(',').includes(key);
  }
  togglePartyRole(key: string, checked: boolean) {
    if (this.busy || this.uncertain) return;
    const roles = new Set((this.model['businessRoles'] ?? '').split(',').filter(Boolean));
    if (checked) roles.add(key);
    else roles.delete(key);
    this.change('businessRoles', [...roles].join(','));
  }
  readonly maxSettlementOutputs = 20;
  outputSelection = new Set<string>();
  outputDocuments: Row[] = [];
  outputReady = false;
  outputRecorded = false;
  outputMessage = '';
  outputAttempt: { channel: 'paper' | 'pdf'; key: string } | null = null;
  get canSelectSettlementOutput() {
    return (
      this.page.id === 'consignmentSettlements' &&
      this.can('confirmSettlementOutput') &&
      !this.archiveMode &&
      !this.demoReadOnly
    );
  }
  pickSettlementOutput(row: Row, checked: boolean) {
    if (!this.canSelectSettlementOutput || this.busy) return;
    const id = String(row['id']);
    if (checked && this.outputSelection.size < this.maxSettlementOutputs)
      this.outputSelection.add(id);
    if (!checked) this.outputSelection.delete(id);
  }
  get selectedOutputRows() {
    return this.filtered.filter((r) => this.outputSelection.has(String(r['id'])));
  }
  async prepareSettlementOutput() {
    if (!this.canSelectSettlementOutput || this.busy || !this.selectedOutputRows.length) return;
    const ids = this.selectedOutputRows.map((r) => String(r['id'])),
      context = currentRequestContext();
    this.busy = true;
    this.pageError = '';
    try {
      const docs = await Promise.all(ids.map((id) => api('settlement/' + id)));
      if (context !== currentRequestContext() || !this.canSelectSettlementOutput) return;
      this.outputDocuments = docs;
      this.outputReady = false;
      this.outputRecorded = false;
      this.outputMessage = '';
      this.outputAttempt = null;
      this.begin('settlementBatchOutput');
      this.outputSelection.clear();
    } catch (e) {
      if (context === currentRequestContext()) this.pageError = this.msg(e);
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  async confirmSettlementOutput(channel: 'paper' | 'pdf') {
    if (
      this.panel !== 'settlementBatchOutput' ||
      !this.outputReady ||
      this.outputRecorded ||
      this.busy ||
      (this.outputAttempt && this.outputAttempt.channel !== channel)
    )
      return;
    const context = currentRequestContext();
    const attempt = (this.outputAttempt ??= { channel, key: uuid() });
    this.busy = true;
    this.error = '';
    try {
      const result = await api(
        'op/confirmSettlementOutput',
        { settlementIds: this.outputDocuments.map((r) => String(r['id'])), channel },
        attempt.key,
      );
      if (context !== currentRequestContext()) return;
      this.outputRecorded = true;
      this.outputAttempt = null;
      this.outputMessage = 'خروجی ' + this.asId(result.count) + ' صافی در سابقه ثبت شد.';
      await this.load();
    } catch (e) {
      if (context !== currentRequestContext()) return;
      this.error =
        e instanceof ApiError && (!e.status || e.status >= 500)
          ? 'نتیجهٔ ثبت سابقه هنوز روشن نیست. برای بررسی همان دکمه را دوباره بزنید.'
          : this.msg(e);
      if (e instanceof ApiError && e.status > 0 && e.status < 500) this.outputAttempt = null;
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  get actions() {
    return this.page.buttons.filter((x) => this.can(x[0]));
  }
  get nearDueReport() {
    return this.page.id === 'nearDueCheques' || this.page.id === 'nearDueChequeTotals';
  }
  get filtered() {
    const q = norm(this.query);
    return this.rows.filter(
      (r) =>
        (this.page.id !== 'parties' ||
          !(this.partyGroups.length || this.partyGroup) ||
          (this.partyGroups.length ? this.partyGroups : [this.partyGroup]).some((group) =>
            group === 'none' ? !r['business_roles']?.length : r['business_roles']?.includes(group),
          )) &&
        (!this.nearDueReport ||
          ((!this.dueBand || r['due_band'] === this.dueBand) &&
            (!this.dueDirection || r['direction'] === this.dueDirection))) &&
        (!q ||
          this.page.columns.some(([k, _, mode]) =>
            norm(mode === 'label' ? (names[r[k]] ?? r[k]) : r[k]).includes(q),
          )),
    );
  }
  get cfg() {
    return ops[this.panel];
  }
  get scopedSale() {
    return this.panel === 'sale' && !!this.model['consignmentLot'];
  }
  get scopedSettlement() {
    return this.panel === 'settle' && !!(this.model['settleLot'] || this.model['settleManifest']);
  }
  get anonymousCash() {
    return this.panel === 'sale' && this.model['anonymousCash'] === 'yes';
  }
  get issueReceivable() {
    const raw = this.invoice?.['prior_receivable'];
    if (raw == null || this.issuedDue <= 0n) return null;
    try {
      const prior = BigInt(raw);
      return { prior, total: prior + this.issuedDue };
    } catch {
      return null;
    }
  }
  issueBalanceLabel(value: bigint) {
    return value < 0n ? 'بستانکاری' : value > 0n ? 'بدهی' : 'مانده';
  }
  absolute(value: bigint) {
    return value < 0n ? -value : value;
  }
  percentText(bp: number) {
    return new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(bp / 100) + '٪';
  }
  async saleForConsignment(c: Row, cash = false) {
    await this.open('sale', {
      consignmentLot: String(c['id']),
      anonymousCash: cash ? 'yes' : 'no',
    });
  }
  async batchForConsignment(c: Row) {
    await this.open(
      'consignmentBatch',
      c['lots'] ? { consignmentManifest: String(c['id']) } : { consignmentLot: String(c['id']) },
    );
  }
  get batchLots(): Option[] {
    return (this.consignmentCase?.['lots'] ?? [])
      .filter((l: Row) => +l['remaining_g'] > 0)
      .map((l: Row) => ({
        value: String(l['id']),
        label:
          l['product'] +
          ' · ' +
          l['warehouse'] +
          ' · بار ' +
          this.asId(l['id']) +
          ' · ' +
          this.format(l['remaining_g'], 'weight') +
          ' کیلو',
      }));
  }
  private newBatchLine(): BatchLine {
    return {
      bankAccount: '',
      lot: '',
      mode: 'cash',
      buyer: '',
      weight: '',
      price: '',
      received: '',
      bankReceived: '',
    };
  }
  addBatchLine() {
    if (this.busy || this.uncertain || this.batchLines.length >= 30) return;
    this.batchLines.push(this.newBatchLine());
    this.dirty = true;
    const index = this.batchLines.length - 1;
    if (!window.matchMedia('(pointer: coarse)').matches)
      setTimeout(() => document.getElementById('batch-weight-' + index)?.focus(), 0);
  }
  removeBatchLine(index: number) {
    if (this.batchLines.length < 2 || this.busy || this.uncertain) return;
    this.batchLines.splice(index, 1);
    this.dirty = true;
    setTimeout(
      () =>
        document
          .getElementById('batch-weight-' + Math.min(index, this.batchLines.length - 1))
          ?.focus(),
      0,
    );
  }
  setBatchMode(line: BatchLine, mode: BatchLine['mode']) {
    if (line.mode === mode) return;
    line.mode = mode;
    line.buyer = '';
    line.received = '';
    line.bankReceived = '';
    line.bankAccount = '';
    this.dirty = true;
    this.refreshView();
  }
  private batchNumbers(line: BatchLine) {
    const g = grams(line.weight, 'وزن'),
      price = this.money(line.price, 'نرخ');
    if (g <= 0 || price <= 0) throw Error('وزن و نرخ باید بیشتر از صفر باشند.');
    const value = (BigInt(g) * BigInt(price) + 500n) / 1000n;
    if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
      throw Error('مبلغ این ردیف خارج از محدودهٔ ثبت است.');
    const received =
      line.mode === 'cash' ? Number(value) : this.money(line.received || '0', 'دریافت نقدی');
    const bankReceived =
      line.mode === 'cash' ? 0 : this.money(line.bankReceived || '0', 'دریافت بانکی');
    const due = value - BigInt(received) - BigInt(bankReceived);
    if (due < 0n) throw Error('جمع دریافت‌ها بیشتر از مبلغ فروش است.');
    return { g, price, value, received, bankReceived, due };
  }
  batchRowAmount(line: BatchLine) {
    try {
      return this.batchNumbers(line).value;
    } catch {
      return null;
    }
  }
  get batchTotals() {
    const sum = { weight: 0, cash: 0n, bank: 0n, due: 0n, total: 0n };
    for (const row of this.batchLines) {
      try {
        const x = this.batchNumbers(row);
        sum.weight += x.g;
        sum.cash += BigInt(x.received);
        sum.bank += BigInt(x.bankReceived);
        sum.due += x.due;
        sum.total += x.value;
      } catch {}
    }
    return sum;
  }
  async settleConsignment(c: Row) {
    await this.open('settle', {
      ...(c['lots'] ? { settleManifest: String(c['id']) } : { settleLot: String(c['id']) }),
      owner: String(c['owner_id']),
      rateBp: '',
    });
  }
  get bankOptions() {
    return this.options({ key: 'bankAccount', label: 'حساب بانکی', source: 'bankChoices' });
  }
  positiveMoney(raw: string) {
    try {
      return this.money(raw || '0') > 0;
    } catch {
      return false;
    }
  }
  get selectedCheque() {
    return (this.refs['cheques'] ?? []).find((r) => String(r['id']) === this.model['cheque']);
  }
  get bankFieldVisible() {
    if (this.panel === 'bankReview') return this.model['bankScope'] === 'individual';
    if (!this.bankOptions.length) return false;
    return this.panel === 'sale'
      ? !this.anonymousCash && this.positiveMoney(this.model['bankReceived'])
      : this.panel === 'payment'
        ? this.model['method'] === 'bank'
        : this.panel === 'chequeEvent'
          ? ['paid', 'cleared'].includes(this.model['state']) &&
            !(
              this.model['state'] === 'paid' &&
              (this.selectedCheque?.['book_account_id'] ||
                this.selectedCheque?.['opening_bank_account_id'])
            )
          : false;
  }
  get ownedIntake() {
    return this.panel === 'lot' && this.model['kind'] === 'owned';
  }
  get canPayOwnedIntake() {
    return this.role === 'admin' || this.role === 'accountant';
  }
  get ratedOwnedIntake() {
    return this.ownedIntake && this.model['purchaseBasis'] === 'rate';
  }
  get ownedIntakeTotal() {
    if (!this.ratedOwnedIntake) return null;
    try {
      return (
        (BigInt(grams(this.model['grams'], 'وزن خالص')) *
          BigInt(this.money(this.model['pricePerKg'], 'نرخ خرید')) +
          500n) /
        1000n
      );
    } catch {
      return null;
    }
  }
  get formFields() {
    return (
      this.cfg?.fields
        .filter(
          (f) =>
            (f.key !== 'purchaseBasis' || this.ownedIntake) &&
            (f.key !== 'purchaseMode' || (this.ownedIntake && this.canPayOwnedIntake)) &&
            (f.key !== 'pricePerKg' || this.ratedOwnedIntake) &&
            !(this.ratedOwnedIntake && f.key === 'cost') &&
            (this.panel !== 'manual' || f.key !== 'opening') &&
            (this.panel !== 'cheque' ||
              ((f.key !== 'book' || this.model['direction'] === 'out') &&
                (f.key !== 'leaf' || !!this.model['book']) &&
                (f.key !== 'bankName' || !this.model['book']))) &&
            (f.key !== 'bankAccount' || this.bankFieldVisible) &&
            !(this.anonymousCash && ['buyer', 'received', 'bankReceived'].includes(f.key)) &&
            !(this.scopedSettlement && f.key === 'owner') &&
            !(this.panel === 'send' && f.key === 'dispatchSource' && !this.canDirectPurchase) &&
            !(this.panel === 'send' && f.key === 'warehouse' && !this.directPurchase) &&
            !(this.scopedSend && ['partner', 'kind', 'vehiclePlate'].includes(f.key)) &&
            (f.key !== 'rateBp' || this.panel !== 'settle' || !this.model['commissionRule']) &&
            (f.key !== 'cost' || this.model['kind'] === 'owned') &&
            (f.key !== 'recipient' || this.model['state'] === 'endorsed') &&
            (f.key !== 'invoice' || this.panel !== 'payment' || this.model['kind'] === 'receive'),
        )
        .map((f) => (f.key === 'bankAccount' ? { ...f, required: true } : f)) ?? []
    );
  }
  get currentTitle() {
    return this.isOpening
      ? 'سند افتتاحیه'
      : this.panel === 'partnershipLotItem'
        ? 'قرارداد بار شراکتی'
        : this.panel === 'statementRows'
          ? 'ردیف‌های صورت‌حساب بانک'
          : this.panel === 'statementCandidates'
            ? 'سندهای پیشنهادی برای تطبیق'
            : this.panel === 'statementHistory'
              ? 'تاریخچهٔ تطبیق بانک'
              : this.panel === 'bankReviewItem'
                ? 'نتیجهٔ مقایسهٔ بانک'
                : this.panel === 'partnershipTermsItem'
                  ? 'نسخهٔ قرارداد شراکت'
                  : this.panel === 'consignmentItem'
                    ? this.consignmentCase?.['lots']
                      ? 'پروندهٔ چندکالایی حق‌العمل‌کاری'
                      : 'پروندهٔ بار حق‌العمل‌کاری'
                    : this.scopedSale
                      ? 'فروش همین بار'
                      : this.scopedSettlement
                        ? this.model['settleManifest']
                          ? 'صافی همین پرونده'
                          : 'صافی همین بار'
                        : this.panel === 'storageItem'
                          ? 'رسید خدمت سردخانه'
                          : this.panel === 'intakeItem'
                            ? 'جزئیات بارنامهٔ ورودی'
                            : this.panel === 'partyStatementItem'
                              ? 'گردش طرف‌حساب'
                              : this.panel === 'fiscalItem'
                                ? 'پروندهٔ سال مالی'
                                : this.panel === 'receipt'
                                  ? 'فاکتور فروش'
                                  : this.panel === 'journalItem'
                                    ? 'جزئیات سند مالی'
                                    : this.panel === 'settlementItem'
                                      ? 'برگهٔ صافی'
                                      : this.panel === 'settlementBatchOutput'
                                        ? 'پیش‌نمایش چاپ صافی‌ها'
                                        : (this.cfg?.title ?? '');
  }
  get draftTotal() {
    return this.lines.reduce((a, l) => {
      try {
        const n =
          (BigInt(grams(l.weight)) * BigInt(this.money(l.price, 'نرخ')) + 500n) / 1000n -
          BigInt(this.money(l.discount || '0', 'تخفیف'));
        return a + (n > 0n ? n : 0n);
      } catch {
        return a;
      }
    }, 0n);
  }
  get demoReadOnly() {
    return this.demo && !this.train && this.panel !== 'sale';
  }
  fillSample() {
    this.weighRow = -1;
    if (!this.demo || this.panel !== 'sale' || this.busy || this.uncertain) return;
    const buyer = this.parties.find((p) => p.label.includes('خریدار نمونه')) ?? this.parties[0],
      lot = this.lots[0];
    if (!buyer || !lot) return;
    this.model = {
      ...this.model,
      buyer: buyer.value,
      received: '',
      bankReceived: '',
      anonymousCash: 'no',
    };
    this.lines = [
      { lot: lot.value, weight: '2.5', price: this.format(850000, 'money'), discount: '' },
    ];
    this.dirty = true;
    this.error = '';
    this.refreshView();
  }
  get owing() {
    if (this.anonymousCash) return 0n;
    try {
      const d =
        this.draftTotal -
        BigInt(this.money(this.model['received'] || '0', 'دریافت')) -
        BigInt(this.money(this.model['bankReceived'] || '0', 'بانکی'));
      return d > 0n ? d : 0n;
    } catch {
      return this.draftTotal;
    }
  }
  get draftKey() {
    return (
      'midaan-sale-' +
      this.identity?.id +
      '-' +
      this.identity?.organization?.id +
      '-' +
      (this.identity?.period?.id ?? 'setup')
    );
  }
  rememberDraft() {
    if (
      !this.me ||
      !['sale', 'consignmentBatch'].includes(this.panel) ||
      (!this.dirty && !this.uncertain && !this.busy)
    )
      return;
    try {
      sessionStorage.setItem(
        this.draftKey,
        JSON.stringify({
          kind: this.panel,
          model: this.model,
          lines: this.panel === 'sale' ? this.lines : this.batchLines,
          key: this.requestKey,
          unit: this.unit,
          payload: this.payloadSnapshot,
          uncertain: this.uncertain || this.busy,
        }),
      );
    } catch {}
  }
  forgetDraft() {
    try {
      sessionStorage.removeItem(this.draftKey);
    } catch {}
  }
  async restoreDraft() {
    if (!this.can('sale')) return;
    try {
      const x = JSON.parse(sessionStorage.getItem(this.draftKey) ?? 'null');
      if (!x || !x.model || !Array.isArray(x.lines) || !x.key) return;
      const kind = x.kind === 'consignmentBatch' ? 'consignmentBatch' : 'sale';
      const pageId =
        kind === 'consignmentBatch'
          ? x.model.consignmentManifest
            ? 'consignmentCases'
            : 'consignmentLots'
          : 'invoices';
      if (kind === 'consignmentBatch') {
        const manifest = x.model.consignmentManifest,
          scope = manifest || x.model.consignmentLot;
        if (!this.can(kind) || !scope || !x.lines.length || x.lines.length > 30) return;
        try {
          this.consignmentCase = await api(
            (manifest ? 'consignment-case/' : 'consignment-lot/') + scope,
          );
        } catch {}
      }
      const sales = this.visible.find((p) => p.id === pageId);
      if (sales && this.page.id !== sales.id) await this.go(sales);
      await this.open(kind);
      this.unit = x.unit === 'toman' ? 'toman' : 'rial';
      this.model = x.model;
      if (kind === 'sale') this.lines = x.lines;
      else this.batchLines = x.lines;
      this.requestKey = x.key;
      this.payloadSnapshot = x.payload;
      this.uncertain = !!x.payload && x.uncertain;
      this.dirty = true;
      if (this.uncertain) this.error = 'نتیجهٔ ثبت قبلی نامعلوم است. بررسی دوباره را بزنید.';
      else this.notice = 'پیش‌نویس این صندوق بازیابی شد.';
    } catch {
      this.forgetDraft();
    }
  }
  planner: DashboardPlannerData | null = null;
  plannerLoading = false;
  plannerActionKey = '';
  plannerError = '';
  plannerSavedVersion = 0;
  private plannerRetry: { json: string; key: string } | null = null;
  async loadPlanner(page = 1) {
    const context = currentRequestContext();
    if (!context || this.page.id !== 'dashboard' || this.plannerLoading) return;
    this.plannerLoading = true;
    this.plannerActionKey = 'page:' + page;
    this.refreshView();
    this.plannerError = '';
    try {
      const data = await api('dashboard-planner?chequePage=' + page);
      if (context === currentRequestContext()) this.planner = data;
    } catch (e) {
      if (context === currentRequestContext()) this.plannerError = this.msg(e);
    } finally {
      if (context === currentRequestContext()) {
        this.plannerLoading = false;
        this.plannerActionKey = '';
        this.refreshView();
      }
    }
  }
  async plannerAction(body: DashboardPlannerAction) {
    const context = currentRequestContext();
    if (!context || this.plannerLoading) return;
    this.plannerLoading = true;
    this.plannerActionKey = body.action === 'create' ? 'create' : 'dismiss:' + body.id;
    this.refreshView();
    this.plannerError = '';
    const json = JSON.stringify(body);
    const attempt = this.plannerRetry?.json === json ? this.plannerRetry : { json, key: uuid() };
    this.plannerRetry = attempt;
    try {
      await api('dashboard-planner/notes', body, attempt.key);
      if (context !== currentRequestContext()) return;
      this.plannerRetry = null;
      if (body.action === 'create') this.plannerSavedVersion++;
      const data = await api(
        'dashboard-planner?chequePage=' + (this.planner?.chequePages?.page ?? 1),
      );
      if (context === currentRequestContext()) this.planner = data;
    } catch (e) {
      if (context === currentRequestContext()) this.plannerError = this.msg(e);
    } finally {
      if (context === currentRequestContext()) {
        this.plannerLoading = false;
        this.plannerActionKey = '';
        this.refreshView();
      }
    }
  }
  dashboardChamber: DashboardChamber | null = null;
  private chamberLoadSequence = 0;
  async loadDashboardChamber() {
    const context = currentRequestContext();
    if (!context || this.page.id !== 'dashboard') return;
    const seq = ++this.chamberLoadSequence;
    try {
      const detail: DashboardChamber = await api('dashboard/chamber');
      if (seq === this.chamberLoadSequence && context === currentRequestContext())
        this.dashboardChamber = detail;
    } catch {
      if (seq === this.chamberLoadSequence && context === currentRequestContext())
        this.dashboardChamber = null;
    } finally {
      if (seq === this.chamberLoadSequence && context === currentRequestContext())
        this.refreshView();
    }
  }
  manageDashboardChamber() {
    return this.openOwner(true);
  }
  private ownerFromDashboard = false;
  refreshDashboard() {
    void this.loadDashboardChamber();
    void this.loadPlanner();
    return this.load();
  }
  ownerPanel = false;
  ownerSelection = '';
  ownerDetails: OwnerDetails | null = null;
  ownerNotice = '';
  ownerAccounts: OwnerAccount[] = [];
  ownerAccountSaved = 0;
  ownerChamberSaved = 0;
  private async loadOwnerAccounts() {
    this.ownerAccounts = await api('owner/accounts');
  }
  private async fetchOwner(key: string) {
    if (this.ownerSelection !== key) this.ownerDetails = null;
    this.ownerSelection = key;
    if (key) this.ownerDetails = await api('owner/organizations/' + encodeURIComponent(key));
  }
  async openOwner(fromDashboard = false) {
    if (!this.identity?.platformAdmin || (this.panel && !(await this.close(false)))) return;
    if (this.me && this.onMobile) this.navOpen = false;
    this.ownerFromDashboard = fromDashboard;
    this.ownerPanel = true;
    this.ownerNotice = '';
    void this.router.navigateByUrl('/owner');
    requestAnimationFrame(() => document.getElementById('owner-title')?.focus());
    return this.onboarding('owner', async () => {
      this.organizations = await api('organizations');
      const target = this.identity?.organization?.id ?? this.organizations[0]?.id ?? '';
      await Promise.all([this.fetchOwner(target), this.loadOwnerAccounts()]);
    });
  }
  closeOwner() {
    this.ownerFromDashboard = false;
    this.ownerAccounts = [];
    this.ownerAccountSaved = 0;
    this.ownerChamberSaved = 0;
    this.ownerPanel = false;
    this.ownerDetails = null;
    this.ownerNotice = '';
    this.onboardingError = '';
  }
  backFromOwner() {
    const fromDashboard = this.ownerFromDashboard;
    this.closeOwner();
    if (this.me && this.page.id === 'dashboard') void this.loadDashboardChamber();
    void this.syncSessionRoute();
    requestAnimationFrame(() => {
      const opener = fromDashboard
        ? 'dash-chamber-summary'
        : this.me
          ? this.navOpen
            ? 'workspace-owner-entry'
            : 'nav-toggle'
          : 'onboarding-owner-entry';
      document.getElementById(opener)?.focus();
    });
    if (this.identity?.organization && !this.identity?.period)
      return this.onboarding('owner-back', async () => {
        this.yearCatalog = await api('context/years');
      });
  }
  selectOwner(key: string) {
    return this.onboarding('owner-select', async () => {
      this.ownerNotice = '';
      await this.fetchOwner(key);
    });
  }
  saveOwnerChamber(change: ChamberEdit) {
    return this.onboarding('chamber-save', async () => {
      this.ownerNotice = '';
      const route = change.id
        ? 'owner/organizations/' + encodeURIComponent(change.id)
        : 'organizations';
      const saved = await api(route, {
        ...change.draft,
        ...(change.id ? { revision: change.revision } : {}),
      });
      this.ownerChamberSaved++;
      const current = this.identity;
      if (current?.organization && current.organization.id === saved.id)
        this.identity = { ...current, organization: { ...current.organization, name: saved.name } };
      this.organizations = await api('organizations');
      await this.fetchOwner(saved.id);
      this.ownerNotice = change.id ? 'پروندهٔ حجره به‌روز شد.' : 'حجره ساخته شد.';
    });
  }
  saveOwnerAccount(change: OwnerAccountChange) {
    return this.onboarding('account-save', async () => {
      this.ownerNotice = '';
      const route =
        change.mode === 'create'
          ? 'owner/accounts'
          : 'owner/accounts/' + encodeURIComponent(change.id);
      const payload =
        change.mode === 'create'
          ? {
              username: change.username,
              displayName: change.displayName,
              password: change.password,
            }
          : { displayName: change.displayName, active: change.active };
      await api(route, payload);
      this.ownerAccountSaved++;
      await Promise.all([this.loadOwnerAccounts(), this.fetchOwner(this.ownerSelection)]);
      this.ownerNotice =
        change.mode === 'create' ? 'حساب ثبت شد؛ هنوز دسترسی حجره ندارد.' : 'حساب به‌روز شد.';
    });
  }
  assignOwner(member: OwnerMembership) {
    return this.onboarding('member-save', async () => {
      this.ownerNotice = '';
      const key = this.ownerSelection;
      await api('owner/organizations/' + encodeURIComponent(key) + '/members', member);
      await Promise.all([this.fetchOwner(key), this.loadOwnerAccounts()]);
      this.ownerNotice = 'دسترسی ثبت شد.';
    });
  }
  createOwnerYear(year: OwnerYear) {
    return this.onboarding('year-save', async () => {
      this.ownerNotice = '';
      const key = this.ownerSelection;
      await api('owner/organizations/' + encodeURIComponent(key) + '/years', year);
      await this.fetchOwner(key);
      this.ownerNotice = 'سال مالی تعریف شد.';
    });
  }
  get appDate() {
    return dateFa.format(new Date());
  }
  can(op: string) {
    return !['fiscalCreate', 'user'].includes(op) && canRun(op, this.role);
  }
  onboardingAction = '';
  private async onboarding(key: string, action: () => Promise<void>) {
    if (this.onboardingBusy) return;
    this.onboardingBusy = true;
    this.onboardingAction = key;
    this.refreshView();
    this.onboardingError = '';
    try {
      await action();
    } catch (e) {
      this.onboardingError = this.msg(e);
    } finally {
      this.onboardingBusy = false;
      this.onboardingAction = '';
      this.refreshView();
    }
  }
  private async setIdentity(value: WorkspaceIdentity | null) {
    this.listSequence++;
    this.loading = false;
    this.clearReadActions();
    this.clearOpening();
    this.printSequence++;
    this.printing = false;
    this.identity = value;
    setRequestScope(value?.contextToken ?? null, value?.organization?.id ?? null);
    this.me = null;
    this.outputSelection.clear();
    this.outputDocuments = [];
    this.outputReady = false;
    this.outputRecorded = false;
    this.outputAttempt = null;
    this.statementRows = null;
    this.statementCandidates = null;
    this.statementHistory = null;
    this.statementFilter = null;
    this.statementForm = {};
    this.chosenStatementJournal = null;
    this.bankResult = null;
    this.termsResult = null;
    this.partnershipLotResult = null;
    this.consignmentCase = null;
    this.receiptConsignment = null;
    this.batchReceipt = null;
    this.refs = {};
    this.rows = [];
    this.filters = {};
    this.query = '';
    this.panel = '';
    this.notice = '';
    this.invoice = null;
    this.journal = [];
    this.settlement = null;
    this.fiscal = null;
    this.fiscalStatus = null;
    this.partyStatement = null;
    this.manifest = null;
    this.storageReceipt = null;
    this.clearSettle();
    this.archiveRecord = null;
    this.help = false;
    this.organizations = [];
    this.yearCatalog = null;
    this.closeOwner();
    this.dashboardChamber = null;
    this.chamberLoadSequence++;
    this.planner = null;
    this.plannerError = '';
    this.plannerLoading = false;
    this.plannerActionKey = '';
    this.plannerSavedVersion = 0;
    this.plannerRetry = null;
    if (!value) {
      await this.syncSessionRoute();
      return;
    }
    if (!value.organization) {
      this.organizations = await api('organizations');
      await this.syncSessionRoute();
      return;
    }
    if (!value.period) {
      this.yearCatalog = await api('context/years');
      await this.syncSessionRoute();
      return;
    }
    if (value.period.mode === 'archive') {
      this.archiveRecord = await api('fiscal-year/' + value.period.id);
      await this.syncSessionRoute();
      return;
    }
    const offered: YearCatalog = await api('context/years');
    if (
      value.period.id
        ? !offered.status.usable || String(offered.status.id) !== String(value.period.id)
        : !offered.canSetup
    ) {
      await this.setIdentity(await api('context/organization', { id: value.organization.id }));
      return;
    }
    this.me = { id: value.id, username: value.username, role: value.organization.role };
    this.openTabs = [];
    this.hydratedPage = '';
    const page = this.setupOnly
      ? (this.visible.find((p) => p.id === 'fiscalYears') ?? this.firstPage())
      : (this.routePage() ?? this.firstPage());
    if (page) await this.go(page);
    if (!this.setupOnly) await this.restoreDraft();
    void this.loadFiscal();
    await this.syncSessionRoute();
  }
  async boot() {
    try {
      await this.health();
      await this.setIdentity(await api('me'));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) this.onboardingError = this.msg(e);
    } finally {
      this.booting = false;
      this.refreshView();
      this.markReady();
      await this.syncSessionRoute();
      this.refreshView();
    }
  }
  async health() {
    if (this.requestPending('health')) return;
    try {
      const status = await api('health');
      this.pilot = status.mode === 'pilot';
      this.connected = true;
    } catch {
      this.connected = false;
    } finally {
      this.refreshView();
    }
  }
  auth(b: { mode: 'login' | 'register'; username: string; password: string }) {
    return this.onboarding(b.mode, async () => {
      await this.setIdentity(await api(b.mode, { username: b.username, password: b.password }));
      this.connected = true;
      await this.syncSessionRoute();
    });
  }
  chooseOrg(id: string | null) {
    return this.onboarding('org:' + (id ?? ''), async () => {
      await this.setIdentity(await api('context/organization', { id }));
      await this.syncSessionRoute();
    });
  }
  chooseYear(id: string | null) {
    return this.onboarding('year:' + (id ?? ''), async () => {
      await this.setIdentity(await api('context/year', { id }));
      await this.syncSessionRoute();
    });
  }
  backToOrganizations() {
    return this.chooseOrg(null);
  }
  async changeWorkspace() {
    if (this.panel && !(await this.close(false))) return;
    const org = this.identity?.organization?.id;
    if (org) await this.chooseOrg(org);
  }
  async logout() {
    if (this.panel && !(await this.close(false))) return;
    await this.onboarding('logout', async () => {
      await api('logout', {});
      await this.setIdentity(null);
      await this.syncSessionRoute();
    });
  }
  msg(e: unknown) {
    return e instanceof Error ? e.message : 'خطای ناشناخته.';
  }
  async go(p: Page, group = defaultGroup(p.id)) {
    if (!canViewPage(p, this.role) || (this.panel && !(await this.close(false)))) return false;
    if (p.id !== this.page.id) {
      this.listSequence++;
      this.clearReadActions();
    }
    this.filters[this.page.id] = this.query;
    const samePage = this.page.id === p.id;
    this.page = p;
    this.activeMenu = group;
    this.expandedMenu = group;
    if (!samePage) this.rows = [];
    this.query = this.filters[p.id] ?? '';
    this.cursor = 0;
    this.partyGroup = '';
    this.partyGroups = [];
    this.outputSelection.clear();
    if (this.onMobile) this.navOpen = false;
    this.rememberTab(p);
    this.loading = !['settings', 'bankReconcile', 'bankStatementMatch'].includes(p.id);
    this.refreshView();
    if (!this.syncingRoute && !this.booting) await this.router.navigateByUrl('/' + p.id);
    if (this.page.id !== p.id) return false;
    if (p.id === 'dashboard') {
      void this.loadPlanner();
      void this.loadDashboardChamber();
    }
    await this.load();
    this.hydratedPage = p.id;
    return true;
  }
  async loadFiscal() {
    if (!this.me) return;
    const context = currentRequestContext();
    try {
      const fiscal = await api('data/fiscalStatus');
      if (this.me && context === currentRequestContext()) this.fiscalStatus = fiscal[0] ?? null;
    } catch {
    } finally {
      this.refreshView();
    }
  }
  async load() {
    const sequence = ++this.listSequence;
    const name = this.page.id,
      context = currentRequestContext();
    this.loading = true;
    this.pageError = '';
    this.refreshView();
    if (name === 'settings' || name === 'bankReconcile' || name === 'bankStatementMatch') {
      this.loading = false;
      this.refreshView();
      return;
    }
    try {
      const rows = await api('data/' + name);
      if (
        sequence !== this.listSequence ||
        this.page.id !== name ||
        context !== currentRequestContext()
      )
        return;
      this.rows =
        name === 'parties'
          ? rows.map((r: Row) => ({ ...r, role_label: this.partyLabel(r) }))
          : rows;
      this.connected = true;
    } catch (e) {
      if (
        sequence !== this.listSequence ||
        this.page.id !== name ||
        context !== currentRequestContext()
      )
        return;
      this.pageError = this.msg(e);
      if (e instanceof ApiError && !e.status) this.connected = false;
    } finally {
      if (
        sequence === this.listSequence &&
        this.page.id === name &&
        context === currentRequestContext()
      )
        this.loading = false;
      this.refreshView();
    }
  }
  async lookup(keys: string[]) {
    const context = currentRequestContext();
    const toLoad = [...new Set(keys)].filter((k) => k !== 'invoiceLines');
    const results = await Promise.allSettled(
      toLoad.map(async (k) => {
        const value = await api('data/' + k);
        if (context === currentRequestContext()) this.refs[k] = value;
      }),
    );
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  options(f: Field) {
    if (f.options) {
      if (this.role === 'seller' && this.panel === 'payment') {
        if (f.key === 'kind') return f.options.filter((o) => o.value === 'receive');
        if (f.key === 'method') return f.options.filter((o) => o.value === 'cash');
      }
      return f.options;
    }
    const key = f.source ?? '';
    let rows = key === 'invoiceLines' ? (this.invoice?.['lines'] ?? []) : (this.refs[key] ?? []);
    if (key === 'partnershipLots')
      return (rows as Row[])
        .filter((r) => !r['terms_id'])
        .map((r) => ({
          value: String(r['id']),
          label:
            'بار ' +
            this.asId(r['id']) +
            ' · ' +
            r['product'] +
            ' · ' +
            r['owner'] +
            ' · ' +
            r['warehouse'],
        }));
    if (key === 'partnershipTerms') {
      const lot = (this.refs['partnershipLots'] ?? []).find(
        (r) => String(r['id']) === this.model['lot'],
      );
      return !lot
        ? []
        : (rows as Row[])
            .filter(
              (r) =>
                r['effective_on'] <= lot['intake_day'] &&
                r['shares']?.some(
                  (share: Row) => String(share['party_id']) === String(lot['owner_id']),
                ),
            )
            .map((r) => ({
              value: String(r['id']),
              label:
                r['agreement_code'] +
                ' · ' +
                r['agreement_title'] +
                ' · ' +
                this.format(r['effective_on'], 'date'),
            }));
    }
    if (key === 'invoices' && this.panel === 'partyTransfer')
      rows = rows.filter((r: Row) => Number(r['due']) > 0);
    if (key === 'commissionRules')
      rows = rows.filter(
        (r: Row) => String(r['owner_id']) === this.model['owner'] && r['status'] === 'active',
      );
    if (key === 'fiscalYears')
      rows = rows.filter((r: Row) =>
        this.panel === 'fiscalActivate'
          ? r['state'] === 'fiscal_planned'
          : this.panel === 'fiscalClose'
            ? r['state'] === 'fiscal_active'
            : this.panel === 'fiscalReopen'
              ? r['state'] === 'fiscal_closed'
              : true,
      );
    return (rows as Row[])
      .filter((r) =>
        key === 'lots'
          ? this.panel === 'inventoryCount' || Number(r['remaining_g']) > 0
          : key === 'shipments'
            ? r['state'] === 'open'
            : true,
      )
      .map((r) => ({
        value: String(r['id']),
        label:
          key === 'lots'
            ? 'بار ' +
              this.asId(r['id']) +
              ' · ' +
              r['product'] +
              ' · ' +
              r['owner'] +
              ' · ' +
              this.format(r['remaining_g'], 'weight') +
              ' کیلو'
            : key === 'products'
              ? r['code'] + ' · ' + r['name']
              : key === 'invoiceLines'
                ? (r['product_label'] ?? 'کالا') +
                  ' · ' +
                  this.format(Number(r['grams']) - Number(r['returned_g'] ?? 0), 'weight') +
                  ' کیلو باقیماندهٔ قابل برگشت'
                : key === 'cheques'
                  ? r['ref'] + ' · ' + r['party']
                  : key === 'invoices'
                    ? 'فاکتور ' +
                      this.asId(r['id']) +
                      ' · ' +
                      r['buyer'] +
                      ' · مانده ' +
                      this.format(r['due'], 'money') +
                      ' ' +
                      this.currencyLabel
                    : key === 'shipments'
                      ? 'قلم ' +
                        this.asId(r['id']) +
                        ' · ' +
                        r['product'] +
                        ' · ' +
                        r['partner'] +
                        ' · مانده ' +
                        this.format(r['remaining_g'], 'weight') +
                        ' کیلو'
                      : String(r['name'] ?? r['label'] ?? r['id']),
      }));
  }
  get showShipmentAppend() {
    return this.page.id === 'shipments' && this.can('send');
  }
  canAppendShipment(row: Row) {
    return (
      this.showShipmentAppend &&
      !!row['group_open'] &&
      row['group_root_id'] === null &&
      !row['direct_purchase']
    );
  }
  async appendShipment(row: Row) {
    if (!this.canAppendShipment(row)) return;
    await this.open('send', {
      sendGroup: String(row['id']),
      sendOwner: String(row['owner_id']),
      ownerLabel: row['owner'],
      partnerLabel: row['partner'],
      kind: row['kind'],
      vehiclePlate: row['vehicle_plate'] ?? '',
    });
  }
  get canDirectPurchase() {
    return (
      !this.scopedSend &&
      this.model['kind'] === 'consignment' &&
      ['admin', 'accountant'].includes(this.role)
    );
  }
  get directPurchase() {
    return (
      this.panel === 'send' && this.canDirectPurchase && this.model['dispatchSource'] === 'purchase'
    );
  }
  private newPurchaseLine(): PurchaseLine {
    return { seller: '', product: '', weight: '', price: '', mode: 'credit' };
  }
  get purchaseProducts() {
    return this.options({ key: 'product', label: 'کالا', source: 'products' });
  }
  addPurchaseLine() {
    if (this.purchaseLines.length < 30) {
      this.purchaseLines.push(this.newPurchaseLine());
      this.dirty = true;
    }
  }
  removePurchaseLine(i: number) {
    if (this.purchaseLines.length > 1) {
      this.purchaseLines.splice(i, 1);
      this.dirty = true;
    }
  }
  private purchaseNumbers(line: PurchaseLine) {
    const g = grams(line.weight, 'وزن خرید'),
      price = this.money(line.price, 'نرخ خرید');
    if (!g || !price || g > 1e12 || price > 1e12)
      throw Error('وزن و نرخ خرید باید مثبت و در محدوده باشند.');
    const amount = (BigInt(g) * BigInt(price) + 500n) / 1000n;
    if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER))
      throw Error('مبلغ خرید خارج از محدوده است.');
    return { g, price, amount };
  }
  purchaseAmount(line: PurchaseLine) {
    try {
      return this.purchaseNumbers(line).amount;
    } catch {
      return null;
    }
  }
  get purchaseTotals() {
    const out = { cash: 0n, credit: 0n, weight: 0 };
    for (const line of this.purchaseLines)
      try {
        const n = this.purchaseNumbers(line);
        out[line.mode] += n.amount;
        out.weight += n.g;
      } catch {}
    return out;
  }
  get directShipmentMargin() {
    const active = this.activeShipment,
      net = this.shipmentNet;
    if (!active?.['direct_purchase'] || active['direct_cost'] == null || net === null || net < 0)
      return null;
    try {
      const total = BigInt(active['grams']),
        cost = BigInt(active['direct_cost']);
      const processed = total - BigInt(active['remaining_g']);
      const sold = BigInt(grams(this.model['sold'] || '0')),
        loss = BigInt(grams(this.model['loss'] || '0')),
        returned = BigInt(grams(this.model['returned'] || '0'));
      if (processed + sold + loss + returned > total) return null;
      const val = (g: bigint) => (cost * g + total / 2n) / total;
      const consumed = val(processed + sold + loss) - val(processed);
      return BigInt(net) - consumed;
    } catch {
      return null;
    }
  }
  get scopedSend() {
    return this.panel === 'send' && !!this.model['sendGroup'];
  }
  sendLotOptions(line: SendLine) {
    const first = this.sendLines[0],
      items = this.refs['lots'] ?? [];
    const owner =
      this.model['sendOwner'] ||
      (first !== line && items.find((r) => String(r['id']) === first?.lot)?.['owner_id']);
    return this.lots.filter((option) => {
      const lot = items.find((r) => String(r['id']) === option.value);
      return (
        lot?.['kind'] === this.model['kind'] &&
        (!owner || String(lot['owner_id']) === String(owner)) &&
        !this.sendLines.some((r) => r !== line && r.lot === option.value)
      );
    });
  }
  get sendWeight() {
    return this.sendLines.reduce((a, line) => {
      try {
        return a + grams(line.weight);
      } catch {
        return a;
      }
    }, 0);
  }
  addSendLine() {
    if (this.sendLines.length < 30) {
      this.sendLines.push({ lot: '', weight: '' });
      this.dirty = true;
    }
  }
  removeSendLine(i: number) {
    if (this.sendLines.length > 1) {
      this.sendLines.splice(i, 1);
      this.dirty = true;
    }
  }
  get shipmentNet() {
    try {
      return (
        this.money(this.model['proceeds'] || '0', 'مبلغ فروش') -
        this.money(this.model['fee'] || '0', 'کسورات')
      );
    } catch {
      return null;
    }
  }
  get lots() {
    return this.options({ key: 'lot', label: 'بار', source: 'lots' });
  }
  get activeShipment() {
    return this.refs['shipments']?.find(
      (s) => s['state'] === 'open' && String(s['id']) === this.model['shipment'],
    );
  }
  get shipmentProjection() {
    const s = this.activeShipment;
    if (!s) return null;
    try {
      const before = integer(String(s['remaining_g']), 'ماندهٔ ارسال');
      const left =
        before -
        ['sold', 'returned', 'loss'].reduce((sum, k) => sum + grams(this.model[k] || '0'), 0);
      return { before, left };
    } catch {
      return null;
    }
  }
  get intakeProducts() {
    return this.options({ key: 'product', label: 'کالا', source: 'products' });
  }
  get countingLot() {
    return this.refs['lots']?.find((l) => String(l['id']) === this.model['lot']);
  }
  get manifestEntry() {
    return ['intakeManifest', 'consignmentManifest'].includes(this.panel);
  }
  private newIntakeLine(): IntakeLine {
    return {
      product: '',
      kind: 'consignment',
      weightMode: 'net',
      net: '',
      gross: '',
      tare: '',
      cost: '',
    };
  }
  addIntakeLine() {
    if (this.intakeLines.length < 50) {
      this.intakeLines.push(this.newIntakeLine());
      this.dirty = true;
    }
  }
  setIntakeMode(line: IntakeLine, mode: IntakeLine['weightMode']) {
    line.weightMode = mode;
    this.dirty = true;
  }
  setIntakeKind(line: IntakeLine, kind: IntakeLine['kind']) {
    line.kind = kind;
    this.dirty = true;
  }
  removeIntakeLine(i: number) {
    if (this.intakeLines.length > 1) {
      this.intakeLines.splice(i, 1);
      this.dirty = true;
    }
  }
  get intakeNet() {
    return this.intakeLines.reduce((sum, line) => {
      try {
        return (
          sum +
          Math.max(
            0,
            line.weightMode === 'net' ? grams(line.net) : grams(line.gross) - grams(line.tare),
          )
        );
      } catch {
        return sum;
      }
    }, 0);
  }
  get canCorrectJournal() {
    return (
      !!this.journalRecord &&
      !this.journalRecord['correction_id'] &&
      ['cash_bank_deposit', 'party_transfer'].includes(this.journalRecord['source']) &&
      this.can('journalCorrection')
    );
  }
  async correctJournal() {
    const target = this.journalRecord;
    if (!target || !this.canCorrectJournal) return;
    await this.open('journalCorrection', { journal: String(target['id']) });
  }
  get isOpening() {
    return this.panel === 'manual' && this.model['opening'] === 'yes';
  }
  get journalAccounts() {
    return this.isOpening
      ? this.accounts.filter((a) => ['receivable', 'payable', 'bank', 'opening'].includes(a.value))
      : this.accounts;
  }
  get journalParties() {
    return this.isOpening
      ? [
          ...this.parties,
          ...this.openingPeople
            .filter((p) => p.name.trim())
            .map((p) => ({ value: p.key, label: p.name.trim() + ' (جدید)' })),
        ]
      : this.parties;
  }
  journalNeedsParty(account: string) {
    return !this.isOpening || account === 'receivable' || account === 'payable';
  }
  chooseJournalAccount(line: JournalLine, value: string) {
    line.account = value;
    line.bankAccount = '';
    this.dirty = true;
    if (this.isOpening) {
      if (!this.journalNeedsParty(value)) line.party = '';
      if (value === 'receivable' || value === 'payable')
        line.side = value === 'receivable' ? 'debit' : 'credit';
    }
  }
  addOpeningParty() {
    this.openingPeople.push({
      key: 'new:' + ++this.openingPersonKey,
      name: '',
      phone: '',
      code: '',
      role: 'buyer',
    });
    this.dirty = true;
    const key = this.openingPeople.at(-1)?.key;
    setTimeout(() => document.getElementById('opening-party-' + key)?.focus(), 0);
  }
  removeOpeningParty(i: number) {
    const key = this.openingPeople[i].key;
    for (const row of [...this.entries, ...this.openingCheques])
      if (row.party === key) row.party = '';
    this.openingPeople.splice(i, 1);
    this.dirty = true;
  }
  addOpeningCheque() {
    this.openingCheques.push({
      direction: 'in',
      party: '',
      ref: '',
      bankName: '',
      bankAccount: '',
      amount: '',
      due: '',
    });
    this.dirty = true;
  }
  setOpeningDirection(line: OpeningCheque, value: 'in' | 'out') {
    line.direction = value;
    line.bankAccount = '';
    line.bankName = '';
    this.dirty = true;
  }
  get openingTotals() {
    const sums = { debit: 0n, credit: 0n, incoming: 0n, outgoing: 0n };
    for (const e of this.entries)
      try {
        sums[e.side === 'debit' ? 'debit' : 'credit'] += BigInt(this.money(e.amount));
      } catch {}
    for (const e of this.openingCheques)
      try {
        sums[e.direction === 'in' ? 'incoming' : 'outgoing'] += BigInt(this.money(e.amount));
      } catch {}
    return sums;
  }
  get parties() {
    return this.options({ key: 'party', label: 'طرف حساب', source: 'parties' });
  }
  private clearSettle() {
    this.settleLoadId++;
    this.settleRows = [];
    this.settlePick.clear();
    this.settleHasMore = false;
    this.settleLoading = false;
    this.settleLoadError = '';
    this.settleRefreshRequired = false;
  }
  change(k: string, v: string) {
    if (this.uncertain || (this.panel === 'settle' && this.busy) || this.model[k] === v) return;
    if (this.panel === 'cheque' && k === 'direction') {
      this.model['book'] = '';
      this.model['leaf'] = '';
    }
    if (this.panel === 'cheque' && k === 'book') this.model['leaf'] = '';
    if (this.panel === 'partnershipLotAssign' && k === 'lot') this.model['terms'] = '';
    if (this.panel === 'lot' && k === 'kind' && v !== 'owned') {
      this.model['purchaseMode'] = 'credit';
      this.model['purchaseBasis'] = 'total';
    }
    if (this.panel === 'send' && k === 'kind') this.sendLines = [{ lot: '', weight: '' }];
    if (this.panel === 'settle' && k === 'owner') this.model['commissionRule'] = '';
    this.model[k] = v;
    this.dirty = true;
    if (this.panel === 'settle' && k === 'owner') void this.loadSettlementRows();
    this.refreshView();
  }
  toggleSettlementRow(row: Row, checked: boolean) {
    if (this.busy || this.uncertain || this.settleLoading) return;
    if (checked) this.settlePick.add(String(row['id']));
    else this.settlePick.delete(String(row['id']));
    this.dirty = true;
  }
  private settlementScope() {
    return {
      owner: this.model['owner'] ?? '',
      ...(this.model['settleLot'] ? { lot: this.model['settleLot'] } : {}),
      ...(this.model['settleManifest'] ? { manifest: this.model['settleManifest'] } : {}),
    };
  }
  private settlementRate() {
    const rule = this.model['commissionRule'];
    if (rule) {
      const version = this.refs['commissionRules']?.find(
        (r) =>
          String(r['id']) === rule &&
          String(r['owner_id']) === this.model['owner'] &&
          r['status'] === 'active',
      );
      if (!version) throw Error('نسخهٔ معتبر کارمزد را انتخاب کنید یا درصد را دستی وارد کنید.');
      return integer(String(version['rate_bp']), 'درصد کارمزد');
    }
    const percent = numberText(this.model['rateBp'] || (this.scopedSettlement ? '' : '0'));
    if (!/^\d+(?:\.\d{1,2})?$/.test(percent))
      throw Error('درصد کارمزد را مشخص کنید؛ مثلاً ۸ یا ۷٫۵. برای بدون کارمزد ۰ بزنید.');
    const [whole, fraction = ''] = percent.split('.');
    const rate = integer(whole + fraction.padEnd(2, '0'), 'درصد کارمزد');
    if (rate > 10000) throw Error('درصد باید بین صفر و صد باشد.');
    return rate;
  }
  get settlementDraft() {
    if (!this.settleRows.length || this.settleLoading || this.settleRefreshRequired) return null;
    const rows = this.settleRows.filter((row) => this.settlePick.has(String(row['id'])));
    const gross = rows.reduce((sum, row) => sum + BigInt(row['amount']), 0n);
    let charge: bigint | null = null,
      rate: number | null = null,
      commission: bigint | null = null,
      net: bigint | null = null,
      error = '';
    try {
      if (!rows.length) throw Error('دست‌کم یک قلم برای صافی انتخاب کنید.');
      if (gross > BigInt(Number.MAX_SAFE_INTEGER))
        throw Error('جمع مبلغ از محدودهٔ مجاز بیشتر است. قلم‌های کمتری انتخاب کنید.');
      charge = BigInt(this.money(this.model['charge'] || '0', 'کسورات'));
      rate = this.settlementRate();
      // Match server prorate: once on selected gross, round half up in integer rials.
      commission = (gross * BigInt(rate) + 5000n) / 10000n;
      net = gross - commission - charge;
      if (net < 0n) throw Error('کارمزد و کسورات از جمع فروش بیشتر است.');
    } catch (e) {
      error = this.msg(e);
    }
    return { rows, gross, charge, rate, commission, net, error };
  }
  private settlementQuote(
    fields: {
      owner: string;
      lot?: string;
      manifest?: string;
    } & {
      rateBp: number;
      charge: number;
      commissionRule?: string;
      lineIds?: string[];
    },
  ) {
    const query = new URLSearchParams({
      owner: fields.owner,
      rateBp: String(fields.rateBp),
      charge: String(fields.charge),
    });
    if (fields.commissionRule) query.set('commissionRule', fields.commissionRule);
    if (fields.lot) query.set('lot', fields.lot);
    if (fields.manifest) query.set('manifest', fields.manifest);
    if (fields.lineIds) query.set('lineIds', fields.lineIds.join(','));
    return api('settlement-preview?' + query.toString());
  }
  async loadSettlementRows() {
    if (this.busy || this.uncertain || this.panel !== 'settle') return;
    const refreshRules = this.settleRefreshRequired;
    this.clearSettle();
    this.error = '';
    const scope = this.settlementScope();
    if (!scope.owner) return;
    const sequence = this.settleLoadId,
      drawer = this.requestKey,
      context = currentRequestContext();
    const current = () =>
      sequence === this.settleLoadId &&
      drawer === this.requestKey &&
      context === currentRequestContext() &&
      this.panel === 'settle';
    this.settleLoading = true;
    try {
      // Load only sale candidates. Invalid or incomplete draft values must not prevent loading them.
      const [quote, rules] = await Promise.all([
        this.settlementQuote({ ...scope, rateBp: 0, charge: 0 }),
        refreshRules ? api('data/commissionRules') : Promise.resolve(null),
      ]);
      if (!current()) return;
      if (rules) {
        this.refs['commissionRules'] = rules;
        const picked = this.model['commissionRule'];
        if (
          picked &&
          !rules.some((r: Row) => String(r['id']) === picked && r['status'] === 'active')
        ) {
          this.model['commissionRule'] = '';
          this.model['rateBp'] = '';
        }
      }
      this.settleRows = quote.rows;
      this.settleHasMore = !!quote.hasMore;
      this.settlePick = new Set(this.settleRows.map((row) => String(row['id'])));
    } catch (e) {
      if (current()) this.settleLoadError = this.msg(e);
    } finally {
      if (current()) {
        this.settleLoading = false;
        this.refreshView();
      }
    }
  }
  private async confirmSettlementDraft() {
    const draft = this.settlementDraft;
    if (!draft || draft.error || draft.rate === null)
      throw Error(draft?.error || 'اول فروش‌های این صافی را بازبینی کنید.');
    const rule = this.model['commissionRule'];
    const fields = {
      ...this.settlementScope(),
      rateBp: rule ? 0 : draft.rate,
      charge: Number(draft.charge),
      ...(rule ? { commissionRule: rule } : {}),
      lineIds: draft.rows.map((row) => String(row['id'])),
    };
    const snapshot = (rows: Row[]) =>
      JSON.stringify(
        rows.map((r) => [
          r['id'],
          r['invoice_id'],
          r['lot_id'],
          r['grams'],
          r['returned_g'],
          r['returned_amount'],
          r['amount'],
        ]),
      );
    const quote = await this.settlementQuote(fields);
    if (
      snapshot(quote.rows) !== snapshot(draft.rows) ||
      BigInt(quote.gross) !== draft.gross ||
      Number(quote.rate) !== draft.rate ||
      BigInt(quote.charge) !== draft.charge ||
      BigInt(quote.commission) !== draft.commission ||
      BigInt(quote.net) !== draft.net
    ) {
      this.settleRefreshRequired = true;
      throw Error('اقلام یا مبلغ صافی تغییر کرده است. فروش‌ها را بازخوانی و دوباره بررسی کنید.');
    }
    return { ...fields, note: this.model['note'] ?? '', previewKey: quote.previewKey };
  }
  get storageEstimate() {
    if (this.panel !== 'storageService') return null;
    try {
      const start = parsePersianDate(this.model['starts'] ?? ''),
        end = parsePersianDate(this.model['ends'] ?? '');
      if (!start || !end) return null;
      const days =
        Math.round((Date.parse(asIsoDate(end)) - Date.parse(asIsoDate(start))) / 86400000) + 1;
      if (days < 1 || days > 366) return null;
      return { days, amount: BigInt(days) * BigInt(this.money(this.model['rate'] || '0')) };
    } catch {
      return null;
    }
  }
  begin(op: string) {
    this.origin = document.activeElement as HTMLElement;
    this.panel = op;
    this.error = '';
    this.weighRow = -1;
    this.uncertain = false;
    this.requestKey = uuid();
    this.payloadSnapshot = '';
    this.dirty = false;
  }
  async open(op: string, pre: Record<string, string> = {}) {
    if (this.openingPanel || !this.can(op) || !ops[op]) return;
    if (this.panel && !(await this.close(false))) return;
    if (
      op === 'party' &&
      this.page.id === 'parties' &&
      this.partyRoles.some((x) => x.key === this.partyGroup)
    )
      pre = { businessRoles: this.partyGroup, ...pre };
    const opening = ++this.openingSequence;
    const context = currentRequestContext();
    this.openingPanel = op;
    this.begin(op);
    this.refreshView();
    if (op === 'consignmentBatch') this.batchLines = [this.newBatchLine(), this.newBatchLine()];
    if (op === 'partnershipTermsCreate')
      this.termsShares = [
        { party: '', percent: '' },
        { party: '', percent: '' },
      ];
    if (op === 'settle') this.clearSettle();
    this.model = { ...ops[op].initial, ...pre };
    if (op === 'manual') {
      this.openingPeople = [];
      this.openingCheques = [];
      this.openingPersonKey = 0;
    }
    for (const f of ops[op].fields)
      if (['money', 'num', 'weight'].includes(f.kind ?? '') && this.model[f.key])
        this.model[f.key] = this.tidy(this.model[f.key]);
    this.lines = [
      {
        lot: op === 'sale' ? (pre['consignmentLot'] ?? '') : '',
        weight: '',
        price: '',
        discount: '',
      },
    ];
    this.intakeLines = [this.newIntakeLine()];
    this.entries = [
      { account: '', side: 'debit', party: '', amount: '' },
      { account: '', side: 'credit', party: '', amount: '' },
    ];
    if (op === 'send') {
      this.sendLines = [{ lot: '', weight: '' }];
      this.purchaseLines = [this.newPurchaseLine()];
    }
    if (op === 'settle' && this.model['owner']) void this.loadSettlementRows();
    try {
      await this.lookup([
        ...ops[op].fields.map((f) => f.source ?? '').filter(Boolean),
        ...(op === 'send'
          ? ['lots', 'products']
          : op === 'sale'
            ? ['lots']
            : ['manual', 'consignmentBatch'].includes(op)
              ? ['parties', 'bankChoices']
              : op === 'partnershipTermsCreate'
                ? ['parties']
                : ['intakeManifest', 'consignmentManifest'].includes(op)
                  ? ['products']
                  : []),
      ]);
    } catch (e) {
      if (opening === this.openingSequence && context === currentRequestContext())
        this.error = this.msg(e);
    } finally {
      if (opening === this.openingSequence && context === currentRequestContext()) {
        this.openingPanel = null;
        this.refreshView();
        if (!window.matchMedia('(pointer: coarse)').matches)
          setTimeout(() => {
            if (opening === this.openingSequence) this.focusForm();
          }, 0);
      }
    }
  }
  focusForm() {
    (
      document.querySelector(
        '.drawer .fields input:not([disabled]),.drawer .data-grid input:not([disabled])',
      ) as HTMLElement | null
    )?.focus();
  }
  async close(restoreFocus = true) {
    if (this.busy || this.leavePrompt) return false;
    if (this.uncertain) {
      this.error = 'ابتدا نتیجهٔ ثبت نامعلوم را با دکمهٔ «بررسی دوباره» مشخص کنید.';
      return false;
    }
    if (this.dirty) {
      const discard = await new Promise<boolean>((resolve) => {
        this.leavePrompt = {
          resolve,
          trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        };
        this.refreshView();
      });
      if (!discard) return false;
    }
    const origin = this.origin;
    if (this.panel === 'settlementBatchOutput') {
      this.outputDocuments = [];
      this.outputReady = false;
      this.outputAttempt = null;
    }
    if (this.panel === 'settle') this.clearSettle();
    if (['sale', 'consignmentBatch'].includes(this.panel)) this.forgetDraft();
    this.clearOpening();
    this.printSequence++;
    this.printing = false;
    this.panel = '';
    this.error = '';
    this.dirty = false;
    this.refreshView();
    if (restoreFocus) setTimeout(() => origin?.focus({ preventScroll: true }), 0);
    return true;
  }
  finishLeave(discard: boolean) {
    const next = this.leavePrompt;
    if (!next) return;
    this.leavePrompt = null;
    next.resolve(discard);
    if (!discard) setTimeout(() => next.trigger?.focus({ preventScroll: true }), 0);
  }
  cancelPanel(event: Event) {
    event.preventDefault();
    if (!this.leavePrompt) void this.close();
  }
  weightText(g: number) {
    return (g / 1000).toFixed(3).replace(/\.?0+$/, '');
  }
  setNet(l: SaleLine, v: string) {
    l.weight = v;
    delete l.grossGrams;
    delete l.tareGrams;
    this.dirty = true;
  }
  beginWeigh(i: number) {
    if (this.weighRow === i) {
      this.weighRow = -1;
      return;
    }
    const l = this.lines[i];
    if (!l) return;
    this.weighRow = i;
    this.grossInput = l.grossGrams === undefined ? '' : this.weightText(l.grossGrams);
    this.tareInput = l.tareGrams === undefined ? '' : this.weightText(l.tareGrams);
  }
  useGrossTare() {
    try {
      const l = this.lines[this.weighRow];
      if (!l) return;
      const g = grams(this.grossInput, 'وزن ناخالص'),
        t = grams(this.tareInput, 'وزن ظرف');
      if (g <= t) throw Error('وزن ناخالص باید از وزن ظرف بیشتر باشد.');
      l.weight = this.weightText(g - t);
      l.grossGrams = g;
      l.tareGrams = t;
      this.dirty = true;
      this.weighRow = -1;
      this.error = '';
    } catch (e) {
      this.error = this.msg(e);
    }
  }
  addLine() {
    this.lines.push({ lot: '', weight: '', price: '', discount: '' });
    this.dirty = true;
    setTimeout(() => {
      const el = document.querySelectorAll<HTMLInputElement>('.sale-rows m-select input');
      el[el.length - 1]?.focus();
    }, 0);
  }
  deleteLine(i: number) {
    if (this.lines.length > 1) {
      this.weighRow = -1;
      this.lines.splice(i, 1);
      this.dirty = true;
    }
  }
  addEntry() {
    this.entries.push({ account: '', side: 'debit', party: '', amount: '' });
    this.dirty = true;
  }
  private readPercent(raw: string) {
    const pct = numberText(raw);
    if (!/^\d+(?:\.\d{1,2})?$/.test(pct)) throw Error('درصد را با حداکثر دو رقم اعشار وارد کنید.');
    const [whole, fraction = ''] = pct.split('.');
    const bp = integer(whole + fraction.padEnd(2, '0'), 'درصد');
    if (bp < 1 || bp >= 10000) throw Error('سهم هر شریک باید بیشتر از صفر و کمتر از صد درصد باشد.');
    return bp;
  }
  get totalShare() {
    return this.termsShares.reduce((sum, row) => {
      try {
        return sum + this.readPercent(row.percent);
      } catch {
        return sum;
      }
    }, 0);
  }
  addShare() {
    if (this.termsShares.length < 40) {
      this.termsShares.push({ party: '', percent: '' });
      this.dirty = true;
    }
  }
  private async statementRead(path: string, body: Row, panel: string) {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    try {
      const result = await api('bank-statement/' + path, body);
      if (panel === 'statementRows') this.statementRows = result;
      if (panel === 'statementCandidates') this.statementCandidates = result;
      if (panel === 'statementHistory') this.statementHistory = result;
      this.panel = panel;
      this.dirty = false;
      setTimeout(() => document.getElementById('panel-close')?.focus(), 0);
    } catch (e) {
      this.error = this.msg(e);
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  async loadStatementRows() {
    let fields: Row;
    try {
      fields = this.body();
    } catch (e) {
      this.error = this.msg(e);
      return;
    }
    this.statementFilter = fields;
    this.statementForm = { ...this.model };
    await this.statementRead('rows', fields, 'statementRows');
  }
  async backToStatementRows() {
    if (!this.statementFilter || this.busy || this.uncertain) return;
    await this.statementRead('rows', this.statementFilter, 'statementRows');
  }
  async candidatesForStatement(row: Row) {
    if (this.busy || !this.statementFilter) return;
    await this.statementRead(
      'candidates',
      {
        statementId: String(row['id']),
        from: this.statementFilter['from'],
        through: this.statementFilter['through'],
      },
      'statementCandidates',
    );
  }
  async historyForStatement(row: Row) {
    if (this.busy) return;
    await this.statementRead('history', { statementId: String(row['id']) }, 'statementHistory');
  }
  async chooseStatementJournal(entry: Row) {
    const row = this.statementCandidates?.['statement'];
    if (!row) return;
    this.chosenStatementJournal = entry;
    await this.open('bankStatementLink', {
      statementId: String(row.id),
      journalLineId: String(entry['journal_line_id']),
    });
  }
  async reverseStatementJournal(row: Row) {
    await this.open('bankStatementReverse', { matchId: String(row['match_id']) });
  }
  private bankParams() {
    const dates: Record<string, string> = {};
    for (const key of ['from', 'through']) {
      const value = parsePersianDate(this.model[key] ?? '');
      if (!value) throw Error('تاریخ شروع و پایان را به شمسی وارد کنید.');
      dates[key] = asIsoDate(value);
    }
    const numbers: Record<string, string> = {};
    for (const [key, sign] of [
      ['statementOpening', 'openingSign'],
      ['statementDeposits', ''],
      ['statementWithdrawals', ''],
      ['statementClosing', 'closingSign'],
    ]) {
      const s = numberText(this.model[key] ?? '');
      if (!(this.unit === 'rial' ? /^\d{1,30}$/ : /^\d{1,29}(?:\.\d)?$/).test(s))
        throw Error('هر چهار مبلغ صورت‌حساب را وارد کنید؛ مبلغ ریالی نباید اعشاری باشد.');
      const [whole, fraction = '0'] = s.split('.');
      const abs = this.unit === 'rial' ? BigInt(whole) : BigInt(whole) * 10n + BigInt(fraction);
      numbers[key] = (sign && this.model[sign] === 'minus' ? -abs : abs).toString();
    }
    const individual = this.model['bankScope'] === 'individual',
      account = this.model['bankAccount'];
    if (individual && !account) throw Error('حساب بانکی را انتخاب کنید.');
    return {
      ...dates,
      ...numbers,
      ...(individual
        ? { scope: 'bank_account', statementBasis: 'individual_account', accountId: account }
        : { scope: 'aggregate_bank', statementBasis: 'aggregate_all_accounts' }),
    };
  }
  async compareBank() {
    if (this.busy) return;
    let body: Row;
    try {
      body = this.bankParams();
    } catch (e) {
      this.error = this.msg(e);
      return;
    }
    this.busy = true;
    this.error = '';
    try {
      this.bankResult = await api('bank-reconciliation', body);
      this.panel = 'bankReviewItem';
      this.dirty = false;
      setTimeout(() => document.getElementById('panel-close')?.focus(), 0);
    } catch (e) {
      this.error = this.msg(e);
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  body() {
    if (this.panel === 'consignmentBatch') {
      const manifest = this.model['consignmentManifest'];
      const rows = this.batchLines.map((line, i) => {
        try {
          if (manifest && !line.lot) throw Error('کالا را از همین پرونده انتخاب کنید.');
          if (line.mode === 'named' && !line.buyer) throw Error('خریدار را انتخاب کنید.');
          const x = this.batchNumbers(line);
          if (x.bankReceived && this.bankOptions.length && !line.bankAccount)
            throw Error('حساب بانکی را انتخاب کنید.');
          return {
            mode: line.mode,
            ...(manifest ? { lot: line.lot } : {}),
            grams: x.g,
            price: x.price,
            ...(line.mode === 'named'
              ? {
                  buyer: line.buyer,
                  received: x.received,
                  bankReceived: x.bankReceived,
                  ...(x.bankReceived && line.bankAccount ? { bankAccount: line.bankAccount } : {}),
                }
              : {}),
          };
        } catch (e) {
          throw Error('ردیف ' + this.asId(i + 1) + ': ' + this.msg(e));
        }
      });
      const inForm = this.consignmentCase;
      if (
        inForm &&
        String(inForm['id']) === this.model['consignmentLot'] &&
        rows.reduce((sum, row) => sum + row.grams, 0) > Number(inForm['remaining_g'])
      )
        throw Error('جمع وزن ردیف‌ها بیشتر از ماندهٔ این بار است.');
      if (manifest) {
        const intended = new Map<string, number>();
        for (const row of rows) {
          const key = String(row.lot);
          intended.set(key, (intended.get(key) ?? 0) + row.grams);
        }
        for (const l of (inForm?.['lots'] ?? []) as Row[]) {
          if ((intended.get(String(l['id'])) ?? 0) > Number(l['remaining_g']))
            throw Error('وزن فروش «' + l['product'] + '» از موجودی آن بیشتر است.');
        }
      }
      return manifest ? { manifest, rows } : { lot: this.model['consignmentLot'], rows };
    }
    const out: Row = {};
    for (const f of this.formFields) {
      const raw = this.model[f.key] ?? '';
      const v =
        !raw.trim() &&
        [
          'received',
          'bankReceived',
          'opening',
          'charge',
          'rateBp',
          'sold',
          'returned',
          'loss',
          'proceeds',
          'fee',
        ].includes(f.key) &&
        (f.key !== 'opening' || this.panel === 'open')
          ? '0'
          : raw;
      if (!v.trim() && f.required) throw Error(f.label + ' الزامی است.');
      if (!v.trim() && !f.required) continue;
      if (f.kind === 'date') {
        const date = parsePersianDate(v);
        if (!date) throw Error('تاریخ شمسی معتبر وارد کنید؛ مثلاً ۱۴۰۵/۰۹/۲۷.');
        out[f.key] = asIsoDate(date);
        continue;
      }
      out[f.key] =
        f.kind === 'money'
          ? this.money(v, this.labelUnit(f.label))
          : f.kind === 'num'
            ? integer(v, f.label)
            : f.kind === 'weight'
              ? grams(v, f.label)
              : f.kind === 'identifier'
                ? asciiDigits(v)
                : f.key === 'opening' && this.panel === 'manual'
                  ? v === 'yes'
                  : v;
    }
    if (this.ownedIntake) {
      delete out['purchaseBasis'];
      if (this.ratedOwnedIntake) {
        const cost = this.ownedIntakeTotal;
        if (cost === null || cost < 1n || cost > BigInt(Number.MAX_SAFE_INTEGER))
          throw Error('بهای محاسبه‌شدهٔ خرید نامعتبر است.');
        out['cost'] = Number(cost);
      }
    }
    if (this.panel === 'journalCorrection') out['journal'] = this.model['journal'];
    if (this.editingParty)
      out['businessRoles'] = (this.model['businessRoles'] ?? '').split(',').filter(Boolean);
    if (this.editingDefinition) out['recordId'] = this.model['recordId'];
    if (this.panel === 'sale') {
      if (this.scopedSale) out['consignmentLot'] = this.model['consignmentLot'];
      if (this.anonymousCash) out['anonymousCash'] = true;
    }
    if (this.panel === 'sale') {
      out['lines'] = this.lines.map((l) => {
        if (!l.lot) throw Error('بار هر ردیف را انتخاب کنید.');
        return {
          lot: l.lot,
          grams: grams(l.weight),
          price: this.money(l.price, 'نرخ'),
          discount: this.money(l.discount || '0', 'تخفیف'),
          ...(l.grossGrams !== undefined && l.tareGrams !== undefined
            ? { weightMode: 'gross_tare', grossGrams: l.grossGrams, tareGrams: l.tareGrams }
            : {}),
        };
      });
    }
    if (this.manifestEntry) {
      out['lines'] = this.intakeLines.map((line, i) => {
        if (!line.product) throw Error('کالای قلم ' + this.asId(i + 1) + ' را انتخاب کنید.');
        return {
          product: line.product,
          kind: this.panel === 'consignmentManifest' ? 'consignment' : line.kind,
          weightMode: line.weightMode,
          ...(line.weightMode === 'net'
            ? { grams: grams(line.net, 'وزن خالص') }
            : {
                grossGrams: grams(line.gross, 'وزن ناخالص'),
                tareGrams: grams(line.tare, 'وزن ظرف'),
              }),
          ...(line.kind === 'owned' ? { cost: this.money(line.cost, 'بهای خرید قلم') } : {}),
        };
      });
    }
    if (this.panel === 'send') delete out['dispatchSource'];
    if (this.directPurchase) {
      out['purchaseLines'] = this.purchaseLines.map((line, i) => {
        try {
          if (!line.product || !line.seller) throw Error('کالا و فروشنده را انتخاب کنید.');
          const x = this.purchaseNumbers(line);
          return {
            product: line.product,
            seller: line.seller,
            grams: x.g,
            price: x.price,
            mode: line.mode,
          };
        } catch (e) {
          throw Error('قلم ' + this.asId(i + 1) + ': ' + this.msg(e));
        }
      });
    } else if (this.panel === 'send') {
      out['lines'] = this.sendLines.map((line, i) => {
        if (!line.lot || !this.sendLotOptions(line).some((o) => o.value === line.lot))
          throw Error('بار مبدأ قلم ' + this.asId(i + 1) + ' را از اقلام مجاز انتخاب کنید.');
        const weight = grams(line.weight, 'وزن ارسال');
        const lot = this.refs['lots'].find((r) => String(r['id']) === line.lot);
        if (weight <= 0 || weight > Number(lot?.['remaining_g']))
          throw Error('وزن قلم ' + this.asId(i + 1) + ' باید مثبت و در حد موجودی باشد.');
        return { lot: line.lot, grams: weight };
      });
      if (this.scopedSend) out['group'] = this.model['sendGroup'];
    }
    if (this.panel === 'sentResult') {
      const preview = this.shipmentProjection;
      if (!preview) throw Error('ارسال باز را انتخاب کنید و وزن‌ها را بررسی کنید.');
      if (preview.left < 0 || preview.left === preview.before)
        throw Error('جمع وزن‌ها باید مثبت و حداکثر به اندازهٔ ماندهٔ ارسال باشد.');
      if (this.shipmentNet === null || this.shipmentNet < 0)
        throw Error('کسورات از مبلغ فروش بیشتر است.');
      if (out['loss'] && !out['note']?.trim())
        throw Error('برای ثبت افت، دلیل آن را در توضیحات بنویسید.');
      out['expectedRemainingGrams'] = preview.before;
    }
    if (this.panel === 'bankStatementLink') {
      out['statementId'] = this.model['statementId'];
      out['journalLineId'] = this.model['journalLineId'];
    }
    if (this.panel === 'bankStatementReverse') out['matchId'] = this.model['matchId'];
    if (this.panel === 'bankStatementRecord') out['amount'] = String(out['amount']);
    if (this.panel === 'partnershipTermsCreate') {
      const shares = this.termsShares.map((line) => {
        if (!line.party) throw Error('برای هر سهم یک شریک انتخاب کنید.');
        return { party: line.party, shareBp: this.readPercent(line.percent) };
      });
      if (new Set(shares.map((row) => row.party)).size !== shares.length)
        throw Error('شریک تکراری است.');
      if (this.totalShare !== 10000) throw Error('جمع سهم‌ها باید دقیقاً ۱۰۰ درصد باشد.');
      out['shares'] = shares;
    }
    if (this.panel === 'inventoryCount' && this.countingLot)
      out['expectedGrams'] = String(this.countingLot['remaining_g']);
    if (this.panel === 'manual') {
      const entries = this.isOpening
        ? this.entries.filter((e) => e.account || e.party || e.bankAccount || e.amount.trim())
        : this.entries;
      out['entries'] = entries.map((e) => {
        if (!e.account) throw Error('حساب هر ردیف را انتخاب کنید.');
        if (e.account === 'bank' && (this.isOpening || this.bankOptions.length) && !e.bankAccount)
          throw Error('حساب بانکی ردیف سند را انتخاب کنید.');
        if (this.isOpening && this.journalNeedsParty(e.account) && !e.party)
          throw Error('طرف‌حساب ردیف مانده را انتخاب کنید.');
        const { bankAccount, ...other } = e;
        return {
          ...other,
          ...(e.account === 'bank' && bankAccount ? { bankAccount } : {}),
          amount: this.money(e.amount, 'مبلغ سند'),
        };
      });
      if (this.isOpening) {
        const totals = this.openingTotals;
        if (!entries.length && !this.openingCheques.length)
          throw Error('حداقل یک مانده یا چک اول دوره وارد کنید.');
        if (totals.debit !== totals.credit)
          throw Error('جمع بدهکار و بستانکار ردیف‌های مانده برابر نیست.');
        delete out['opening'];
        out['parties'] = this.openingPeople.map((p) => ({
          ...p,
          code: asciiDigits(p.code),
          phone: asciiDigits(p.phone),
        }));
        out['cheques'] = this.openingCheques.map((q) => {
          const due = parsePersianDate(q.due);
          if (!q.party || !q.ref.trim() || !due)
            throw Error('طرف‌حساب، شناسه و سررسید معتبر هر چک را وارد کنید.');
          if (q.direction === 'out' && !q.bankAccount)
            throw Error('حساب بانکی چک پرداختی را انتخاب کنید.');
          return {
            ...q,
            ref: asciiDigits(q.ref),
            due: asIsoDate(due),
            amount: this.money(q.amount, 'مبلغ چک'),
          };
        });
      }
    }
    return { ...out, ...this.cfg.fixed };
  }
  async showPartyStatement() {
    if (this.busy) return;
    let input: Row;
    try {
      input = this.body();
    } catch (e) {
      this.error = this.msg(e);
      return;
    }
    if (input['from'] && input['through'] && input['from'] > input['through']) {
      this.error = 'تاریخ شروع بعد از پایان است.';
      return;
    }
    this.busy = true;
    this.error = '';
    try {
      const query = new URLSearchParams();
      for (const key of ['from', 'through']) if (input[key]) query.set(key, input[key]);
      this.partyStatement = await api('party-statement/' + input['party'] + '?' + query.toString());
      this.panel = 'partyStatementItem';
      this.dirty = false;
      setTimeout(() => document.getElementById('panel-close')?.focus(), 0);
    } catch (e) {
      this.error = this.msg(e);
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  async save(print = false) {
    if (!this.cfg || this.busy || this.openingPanel || this.saveMode || this.demoReadOnly) return;
    this.saveMode = print ? 'print' : 'save';
    this.refreshView();
    try {
      await this.saveFlow(print);
    } finally {
      this.saveMode = null;
      this.refreshView();
    }
  }
  private async saveFlow(print = false) {
    if (this.panel === 'partyReport') {
      await this.showPartyStatement();
      return;
    }
    if (this.panel === 'bankReview') {
      await this.compareBank();
      return;
    }
    if (this.panel === 'bankStatementBrowse') {
      await this.loadStatementRows();
      return;
    }
    this.error = '';
    if (this.panel === 'sale' && this.weighRow >= 0) {
      this.error = 'قبل از ثبت، وزن خالص را اعمال کنید یا فرم توزین را ببندید.';
      return;
    }
    let body: any;
    try {
      if (this.panel === 'settle' && !this.uncertain) {
        this.busy = true;
        try {
          body = await this.confirmSettlementDraft();
        } catch (e) {
          if (e instanceof ApiError && e.status === 400) this.settleRefreshRequired = true;
          throw e;
        } finally {
          this.busy = false;
          this.refreshView();
        }
      } else body = this.uncertain ? JSON.parse(this.payloadSnapshot) : this.body();
    } catch (e) {
      this.error = this.msg(e);
      this.refreshView();
      return;
    }
    const op = this.panel,
      route = this.isOpening ? 'openingImport' : (this.cfg.route ?? op);
    this.busy = true;
    const snapshot = JSON.stringify(body);
    if (!this.uncertain && this.payloadSnapshot && this.payloadSnapshot !== snapshot)
      this.requestKey = uuid();
    this.payloadSnapshot = snapshot;
    try {
      const r = await api('op/' + route, body, this.requestKey);
      this.connected = true;
      this.uncertain = false;
      this.dirty = false;
      if (['sale', 'consignmentBatch'].includes(op)) this.forgetDraft();
      const savedOrigin = this.origin;
      this.panel = '';
      this.notice = 'ثبت شد' + (r.id ? ' · شماره ' + fa.format(Number(r.id)) : '') + '.';
      if (op === 'lot' && r.payment_id) this.notice += ' وجه از صندوق همین شیفت پرداخت شد.';
      await this.load();
      this.busy = false;
      if (op.startsWith('fiscal')) {
        await this.loadFiscal();
        if (op !== 'fiscalCreate' && this.identity?.organization) {
          await this.chooseOrg(this.identity.organization.id);
          return;
        }
      }
      if (op === 'sale') {
        await this.detail({ id: r.id }, 'invoices', this.model['consignmentLot'] ?? null);
        this.origin = savedOrigin;
        if (print && this.invoice) this.print();
      } else if (op === 'consignmentBatch') {
        this.batchReceipt = {
          scope: String(body.manifest ?? body.lot),
          manifest: body.manifest !== undefined,
          id: String(r.id),
          invoices: (r.invoice_ids as (string | number)[]).map(String),
        };
        this.notice = this.asId(this.batchReceipt.invoices.length) + ' فاکتور ثبت شد.';
        await this.detail(
          { id: this.batchReceipt.scope },
          this.batchReceipt.manifest ? 'consignmentCases' : 'consignmentLots',
        );
      } else if (op === 'bankStatementRecord') {
        const entered = this.model['day'];
        this.statementFilter = {
          accountId: body.accountId,
          from: body.day,
          through: body.day,
          status: 'all',
        };
        this.statementForm = {
          accountId: body.accountId,
          from: entered,
          through: entered,
          status: 'all',
        };
        await this.statementRead('rows', this.statementFilter, 'statementRows');
      } else if (['bankStatementLink', 'bankStatementReverse'].includes(op) && this.statementFilter)
        await this.statementRead('rows', this.statementFilter, 'statementRows');
      else if (op === 'consignmentManifest') await this.detail({ id: r.id }, 'consignmentCases');
      else if (op === 'partnershipLotAssign')
        await this.detail({ id: body.lot }, 'partnershipLots');
      else if (op === 'send' && Array.isArray(r.shipment_ids)) {
        this.notice =
          this.asId(r.shipment_ids.length) + ' قلم برای ارسال ' + this.asId(r.id) + ' ثبت شد.';
        setTimeout(() => savedOrigin?.focus(), 0);
      } else if (route === 'openingImport')
        await this.detail({ id: r.id, note: body.note }, 'journal');
      else if (['cashBankDeposit', 'partyTransfer', 'journalCorrection'].includes(op))
        await this.detail(
          {
            id: r.journal_id,
            note: r.note,
            source:
              op === 'cashBankDeposit'
                ? 'cash_bank_deposit'
                : op === 'partyTransfer'
                  ? 'party_transfer'
                  : 'journal_correction',
          },
          'journal',
        );
      else if (op === 'settle') await this.detail({ id: r.id }, 'settlements');
      else if (op === 'storageService') await this.detail({ id: r.id }, 'storageServices');
      else setTimeout(() => this.origin?.focus(), 0);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        this.uncertain = true;
        if (!e.status) this.connected = false;
        this.error =
          'نتیجهٔ ثبت هنوز معلوم نیست. «بررسی دوباره» همان درخواست را بدون ساخت سند تکراری پیگیری می‌کند.';
      } else {
        this.uncertain = false;
        if (op === 'settle' && e instanceof ApiError && e.status === 400)
          this.settleRefreshRequired = true;
        this.error = this.msg(e);
      }
    } finally {
      this.busy = false;
      this.refreshView();
    }
  }
  async detail(r: Row, source = this.page.id, consignment: string | null = null, manifest = false) {
    if (this.detailKey || this.openingPanel || this.busy) return;
    if (source === 'users' && this.can('userDisplayName')) {
      await this.open('userDisplayName', {
        recordId: String(r['id']),
        name: r['display_name'] || r['username'],
      });
      return;
    }
    if (source === 'products' && this.can('productEdit')) {
      await this.open('productEdit', {
        recordId: String(r['id']),
        name: r['name'],
        code: r['code'],
        unit: String(r['unit_id'] ?? '1'),
        description: r['description'] ?? '',
      });
      return;
    }
    if (source === 'parties' && this.can('partyEdit')) {
      await this.open('partyEdit', {
        recordId: String(r['id']),
        name: r['name'],
        code: r['code'] ?? '',
        phone: r['phone'] ?? '',
        city: r['city'] ?? '',
        businessRoles: (r['business_roles'] ?? []).join(','),
      });
      return;
    }
    if (source === 'partyStatementParties') {
      await this.open('partyReport', { party: String(r['id']) });
      return;
    }
    if (this.panel && !(await this.close(false))) return;
    if (this.detailKey) return;
    const sequence = ++this.detailSequence,
      scope = currentRequestContext(),
      page = this.page.id;
    this.detailKey = source + ':' + r['id'];
    this.refreshView();
    const stale = () =>
      sequence !== this.detailSequence ||
      scope !== currentRequestContext() ||
      page !== this.page.id;
    const read = async (path: string) => {
      const result = await api(path);
      if (stale() || this.panel) throw Error('stale detail');
      return result;
    };
    try {
      if (source === 'invoices') {
        this.invoice = await read('invoice/' + r['id']);
        this.receiptConsignment = consignment;
        this.receiptManifest = manifest;
        this.begin('receipt');
      } else if (source === 'journal') {
        this.journal = await read('journal/' + r['id']);
        this.journalReference = this.asId(r['id']);
        this.journalNote = faDigits(r['note'] ?? '');
        this.journalRecord = r;
        this.begin('journalItem');
      } else if (source === 'settlements' || source === 'consignmentSettlements') {
        this.settlement = await read('settlement/' + r['id']);
        this.begin('settlementItem');
      } else if (source === 'partnershipLots') {
        this.partnershipLotResult = await read('partnership-lot/' + r['id']);
        this.begin('partnershipLotItem');
      } else if (source === 'partnershipTerms') {
        this.termsResult = r;
        this.begin('partnershipTermsItem');
      } else if (source === 'consignmentCases') {
        this.consignmentCase = await read('consignment-case/' + r['id']);
        this.begin('consignmentItem');
      } else if (source === 'consignmentLots') {
        this.consignmentCase = await read('consignment-lot/' + r['id']);
        this.begin('consignmentItem');
      } else if (source === 'storageServices') {
        this.storageReceipt = await read('storage-service/' + r['id']);
        this.begin('storageItem');
      } else if (source === 'fiscalYears') {
        this.fiscal = await read('fiscal-year/' + r['id']);
        this.begin('fiscalItem');
      } else if (source === 'intakeManifests') {
        this.manifest = await read('intake-manifest/' + r['id']);
        this.begin('intakeItem');
      } else return;
      setTimeout(() => document.getElementById('panel-close')?.focus(), 0);
    } catch (e) {
      if (!stale() && !(e instanceof Error && e.message === 'stale detail'))
        this.notice = this.msg(e);
    } finally {
      if (sequence === this.detailSequence) this.detailKey = null;
      this.refreshView();
    }
  }
  showDetail() {
    return (
      this.canEditDefinition ||
      [
        'invoices',
        'journal',
        'settlements',
        'consignmentSettlements',
        'fiscalYears',
        'partyStatementParties',
        'intakeManifests',
        'storageServices',
        'consignmentLots',
        'consignmentCases',
        'partnershipTerms',
        'partnershipLots',
      ].includes(this.page.id)
    );
  }
  format(x: any, kind?: string) {
    if (x === undefined || x === null || x === '') return '—';
    if (kind === 'label') return names[x] ?? x;
    if (kind === 'money') {
      try {
        return displayAmount(x, this.unit);
      } catch {
        return faDigits(x);
      }
    }
    if (kind === 'number') return this.asId(x);
    if (kind === 'weight') return fWeight.format(Number(x) / 1000);
    if (kind === 'date') {
      try {
        if (/^\d{4}-\d{2}-\d{2}$/.test(x))
          return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
            dateStyle: 'short',
            timeZone: 'Asia/Tehran',
          }).format(new Date(x + 'T12:00:00Z'));
        return dateFa.format(new Date(x));
      } catch {
        return faDigits(x);
      }
    }
    if (typeof x === 'number' || typeof x === 'bigint') return this.asId(x);
    return /^[+0-9][0-9 -]*$/.test(String(x)) ? faDigits(x) : String(x);
  }
  ngAfterViewChecked() {
    this.syncPrintPaper();
  }
  syncPrintPaper() {
    const printed = document.getElementById('midaan-print-copy');
    const page = printed ?? document.getElementById('print-area');
    let rule = document.getElementById('midaan-page-size-rule');
    if (!page) {
      rule?.remove();
      return;
    }
    const roll = page.matches('.paper-roll80') ? 80 : page.matches('.paper-roll58') ? 58 : 0;
    let css = page.matches('.paper-a5')
      ? '@page { size: 148mm 210mm; margin:9mm; }'
      : '@page { size: 210mm 297mm; margin:12mm; }';
    if (roll) {
      // Use actual vertical content plus leading/trailing feed for receipt PDF.
      // Extremely long documents paginate rather than using an unbounded page.
      // The dialog original is hidden while the print copy is on the body, so
      // measure the copy when it exists and keep the last valid size if height
      // collapses to zero during print.
      const content = page.querySelector<HTMLElement>('.thermal-content');
      const measured = content?.getBoundingClientRect().height ?? 0;
      if (measured <= 1 && rule?.textContent) return;
      const height = Math.min(
        480,
        Math.max(76, Math.ceil(((measured > 1 ? measured : 224) * 25.4) / 96 + 14)),
      );
      css =
        '@page { size: ' +
        roll +
        'mm ' +
        height +
        'mm; margin:3mm ' +
        (roll === 80 ? 4 : 5) +
        'mm; }';
    }
    if (rule?.textContent === css) return;
    if (!rule) {
      rule = document.createElement('style');
      rule.id = 'midaan-page-size-rule';
      document.head.append(rule);
    }
    rule.textContent = css;
  }
  preparePrint() {
    if (document.getElementById('midaan-print-host')) return;
    const source = document.getElementById('print-area');
    if (!source) return;
    this.syncPrintPaper();
    // Print outside <dialog>'s browser top layer; its viewport height and
    // pagination can otherwise push a short thermal receipt onto another sheet.
    const copy = source.cloneNode(true) as HTMLElement;
    copy.id = 'midaan-print-copy';
    for (const detail of copy.querySelectorAll('details')) detail.open = true;
    const host = document.createElement('div');
    host.id = 'midaan-print-host';
    host.append(copy);
    document.body.append(host);
    this.syncPrintPaper();
  }
  restorePrint() {
    document.getElementById('midaan-print-host')?.remove();
  }
  async print() {
    if (this.printing) return;
    const page = document.getElementById('print-area');
    if (!page) return;
    const sequence = ++this.printSequence;
    this.printing = true;
    this.refreshView();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise(
          (_, reject) =>
            (timeout = setTimeout(
              () => reject(Error('آماده‌سازی چاپ طول کشید. دوباره تلاش کنید.')),
              10000,
            )),
        ),
      ]);
      if (sequence !== this.printSequence || document.getElementById('print-area') !== page) return;
      const batch = this.panel === 'settlementBatchOutput';
      if (batch && !this.outputRecorded) this.outputReady = true;
      window.print();
    } catch (e) {
      if (sequence === this.printSequence) this.error = this.msg(e);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      if (sequence === this.printSequence) this.printing = false;
      this.refreshView();
    }
  }
  exportCsv() {
    const safe = (v: any) => {
      let s = String(v ?? '');
      if (/^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const text =
      '\ufeff' +
      [
        this.page.columns.map((c) => safe(c[1])).join(','),
        ...this.filtered.map((r) =>
          this.page.columns
            .map(([k, _, mode]) =>
              safe(
                mode === 'weight'
                  ? Number(r[k] ?? 0) / 1000
                  : mode === 'label'
                    ? this.format(r[k], mode)
                    : r[k],
              ),
            )
            .join(','),
        ),
      ].join('\r\n');
    const u = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = u;
    a.download = 'midaan-' + this.page.id + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  key(e: KeyboardEvent) {
    if (
      this.ownerPanel ||
      !this.me ||
      this.leavePrompt ||
      e.isComposing ||
      e.defaultPrevented ||
      (e.target instanceof Element && e.target.closest('.date-dialog'))
    )
      return;
    if (e.key === 'Escape') {
      if (this.weighRow >= 0 && this.panel === 'sale') {
        this.weighRow = -1;
        e.preventDefault();
        return;
      }
      if (this.help) {
        this.help = false;
        return;
      }
      if (this.panel) {
        e.preventDefault();
        void this.close();
        return;
      }
      if (
        this.onMobile &&
        this.navOpen &&
        e.target instanceof Element &&
        e.target.closest('.nav')
      ) {
        e.preventDefault();
        this.hideNav();
      }
      return;
    }
    if (e.key === 'F2' && !e.altKey && this.actions.length && !this.panel) {
      e.preventDefault();
      void this.open(this.actions[0][0]);
      return;
    }
    if (e.key === 'F4' && !e.altKey) {
      e.preventDefault();
      (this.panel
        ? document.querySelector<HTMLElement>('.drawer m-select input, .drawer m-combo input')
        : document.getElementById('list-search')
      )?.focus();
      return;
    }
    if (this.panel === 'consignmentBatch' && e.altKey && e.key === 'Insert') {
      e.preventDefault();
      if (!e.repeat) this.addBatchLine();
      return;
    }
    if (e.ctrlKey && e.key === 'Enter' && this.cfg) {
      e.preventDefault();
      if (!e.repeat) void this.save(e.shiftKey);
      return;
    }
    if (e.key === 'Enter' && this.cfg && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      const inputs = [
        ...document.querySelectorAll<HTMLElement>(
          '.drawer input:not([disabled]), .drawer select:not([disabled])',
        ),
      ];
      inputs[inputs.indexOf(e.target) + 1]?.focus();
      return;
    }
    if (
      !this.panel &&
      e.target instanceof HTMLElement &&
      e.target.closest('.table-area') &&
      ['ArrowDown', 'ArrowUp'].includes(e.key)
    ) {
      e.preventDefault();
      this.cursor = Math.max(
        0,
        Math.min(this.filtered.length - 1, this.cursor + (e.key === 'ArrowDown' ? 1 : -1)),
      );
      document.getElementById('row-' + this.cursor)?.focus();
    }
  }
}
