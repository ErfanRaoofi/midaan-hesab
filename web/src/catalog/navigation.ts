import { access, ops, pages } from './config';
import type { Page } from './config';
import type { IconName } from '../ui/icon';

export type MenuItem = {
  page: Page;
  name: string;
  action?: string;
  preset?: Record<string, string>;
};
export type MenuGroup = { id: string; name: string; icon: IconName; items: MenuItem[] };
const item = (
  id: string,
  name?: string,
  action?: string,
  preset?: Record<string, string>,
): MenuItem => {
  const page = pages.find((p) => p.id === id);
  if (!page) throw Error('Unknown menu page: ' + id);
  return { page, name: name ?? page.name, action, preset };
};
export const overview = item('dashboard');
export const menuGroups: MenuGroup[] = [
  {
    id: 'definitions',
    name: 'تعاریف',
    icon: 'book-open',
    items: [
      item('chartSetup'),
      item('parties'),
      item('products'),
      item('measurementUnits'),
      item('fiscalYears'),
      item('users'),
      item('chequebooks'),
      item('cashboxes', 'تعریف صندوق'),
      item('bankAccounts', 'تعریف حساب بانکی'),
      item('warehouses', 'تعریف انبار و سردخانه'),
      item('commissionRules'),
      item('partnershipTerms'),
      item('partnershipLots'),
    ],
  },
  {
    id: 'daily',
    name: 'دفتر روزانه',
    icon: 'calendar-day',
    items: [
      item('invoices'),
      item('intakeManifests'),
      item('lots'),
      item('shifts'),
      item('cashboxes'),
      item('transfers'),
      item('days'),
    ],
  },
  {
    id: 'consignment',
    name: 'حق‌العمل‌کاری',
    icon: 'handshake',
    items: [item('consignmentLots'), item('consignmentCases'), item('consignmentSettlements')],
  },
  {
    id: 'accounting',
    name: 'حسابداری',
    icon: 'calculator',
    items: [
      item('journal'),
      item('journal', 'سند افتتاحیه', 'manual', { opening: 'yes' }),
      item('payments'),
    ],
  },
  {
    id: 'warehouse',
    name: 'بخش سردخانه',
    icon: 'warehouse',
    items: [
      item('warehouses'),
      item('movements'),
      item('inventoryCounts'),
      item('storageServices'),
    ],
  },
  {
    id: 'bank',
    name: 'بانک',
    icon: 'building-columns',
    items: [
      item('bankAccounts'),
      item('bankReconcile'),
      item('bankStatementMatch'),
      item('cheques'),
      item('cheques', 'ثبت چک', 'cheque'),
      item('cheques', 'تغییر وضعیت چک', 'chequeEvent'),
    ],
  },
  {
    id: 'shipper',
    name: 'باربارکن',
    icon: 'truck',
    items: [
      item('shipments', 'فهرست بارهای ارسالی'),
      item('shipments', 'ارسال بار', 'send'),
      item('shipments', 'ثبت نتیجهٔ ارسال', 'sentResult'),
      item('shipmentResults'),
    ],
  },
  {
    id: 'billing',
    name: 'صافی و فاکتور',
    icon: 'file-invoice',
    items: [item('settlements'), item('invoices', 'فهرست فاکتورها'), item('adjustments')],
  },
  {
    id: 'reports',
    name: 'گزارشات حسابداری',
    icon: 'chart-column',
    items: [
      item('balances'),
      item('partyStatementParties'),
      item('nearDueCheques'),
      item('nearDueChequeTotals'),
    ],
  },
  { id: 'tools', name: 'امکانات', icon: 'gear', items: [item('settings')] },
];
export function canViewPage(page: Page, role: string) {
  return role === 'admin' || !page.roles || page.roles.includes(role);
}
export function canRun(action: string, role: string) {
  return role === 'admin' || !!access[ops[action]?.route ?? action]?.includes(role);
}
export function groupsForRole(role: string): MenuGroup[] {
  return menuGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (entry) => canViewPage(entry.page, role) && (!entry.action || canRun(entry.action, role)),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
export function defaultGroup(pageId: string) {
  return (
    menuGroups.find((group) =>
      group.items.some((entry) => entry.page.id === pageId && !entry.action),
    )?.id ?? ''
  );
}
