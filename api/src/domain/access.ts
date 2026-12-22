import { fail } from '../shared/core.js';
import { fiscalActions } from './fiscal.js';

export type Actor = { id: number; role: string; username: string };
const writes: Record<string, string[]> = {
  dashboardPlannerNote: ['accountant', 'seller', 'warehouse'],
  partyTransfer: ['accountant'],
  journalCorrection: ['accountant'],
  cashBankDeposit: ['accountant'],
  openingImport: ['accountant'],
  confirmSettlementOutput: ['accountant'],
  userDisplayName: [],
  measurementUnit: ['warehouse', 'accountant'],
  productEdit: ['warehouse', 'accountant'],
  partyEdit: ['accountant'],
  chequebook: ['accountant'],
  bankStatementRecord: ['accountant'],
  bankStatementLink: ['accountant'],
  bankStatementReverse: ['accountant'],
  bankAccountCreate: ['accountant'],
  partnershipTermsCreate: ['accountant'],
  partnershipLotAssign: ['accountant'],
  storageService: ['accountant'],
  commissionRuleCreate: ['accountant'],
  intakeManifest: ['warehouse'],
  consignmentManifest: ['warehouse'],
  inventoryCount: ['warehouse', 'accountant'],
  party: ['seller', 'accountant', 'warehouse'],
  product: ['warehouse', 'accountant'],
  warehouse: ['warehouse'],
  lot: ['warehouse'],
  loss: ['warehouse', 'accountant'],
  move: ['warehouse'],
  open: ['seller', 'accountant'],
  close: ['seller', 'accountant'],
  sale: ['seller', 'accountant'],
  consignmentBatch: ['seller', 'accountant'],
  return: ['accountant'],
  settle: ['accountant'],
  payment: ['accountant', 'seller'],
  cheque: ['accountant'],
  chequeEvent: ['accountant'],
  send: ['warehouse', 'accountant'],
  sentResult: ['accountant'],
  manual: ['accountant'],
  closeDay: ['accountant'],
  cashbox: ['accountant'],
  cashTransfer: ['accountant'],
};
export function allow(action: string, a: Actor) {
  if (fiscalActions.has(action)) {
    if (a.role !== 'admin') fail('مدیریت سال مالی فقط برای مدیر مجاز است.');
    return;
  }
  if (!Object.hasOwn(writes, action) && action !== 'user') fail('عملیات ناشناخته است.');
  if (a.role !== 'admin' && !writes[action]?.includes(a.role))
    fail('برای این عملیات دسترسی ندارید.');
}
