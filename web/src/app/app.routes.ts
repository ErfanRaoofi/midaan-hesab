import { Routes } from '@angular/router';
import { AuthLayout } from '../auth/auth-layout';
import { OwnerLayout } from '../owner/owner-layout';
import { WorkspaceLayout } from '../layout/workspace-layout';
import { ArchivePage } from '../pages/archive-page';
import { DashboardPage } from '../pages/dashboard/dashboard-page';
import { ListPage } from '../pages/list/list-page';
import { SettingsPage } from '../pages/settings/settings-page';
import { BankStatementPage } from '../pages/bank-statement/bank-statement-page';
import { BankReconcilePage } from '../pages/bank-reconcile/bank-reconcile-page';
import {
  archiveGuard,
  homeGuard,
  loginGuard,
  organizationGuard,
  ownerGuard,
  pageGuard,
  workspaceGuard,
  yearGuard,
} from '../core/session.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [homeGuard], component: AuthLayout },
  { path: 'login', component: AuthLayout, canActivate: [loginGuard] },
  { path: 'organizations', component: AuthLayout, canActivate: [organizationGuard] },
  { path: 'years', component: AuthLayout, canActivate: [yearGuard] },
  { path: 'owner', component: OwnerLayout, canActivate: [ownerGuard] },
  { path: 'archive', component: ArchivePage, canActivate: [archiveGuard] },
  {
    path: '',
    component: WorkspaceLayout,
    canActivate: [workspaceGuard],
    children: [
      { path: 'dashboard', component: DashboardPage, canActivate: [pageGuard] },
      { path: 'settings', component: SettingsPage, canActivate: [pageGuard] },
      { path: 'bankStatementMatch', component: BankStatementPage, canActivate: [pageGuard] },
      { path: 'bankReconcile', component: BankReconcilePage, canActivate: [pageGuard] },
      { path: ':pageId', component: ListPage, canActivate: [pageGuard] },
    ],
  },
  { path: '**', canActivate: [homeGuard], component: AuthLayout },
];
