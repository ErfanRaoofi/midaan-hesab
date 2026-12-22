import { Component, inject } from '@angular/core';
import { WorkspaceOwner } from './workspace-owner';
import { WorkspaceStore } from '../core/workspace.store';

@Component({
  selector: 'm-owner-layout',
  imports: [WorkspaceOwner],
  template: ` <span hidden>{{ ws.viewStamp() }}</span>
    <m-workspace-owner
      [backupEnabled]="ws.pilot && !ws.demo && !ws.train"
      [organizations]="ws.organizations"
      [accounts]="ws.ownerAccounts"
      [accountSaved]="ws.ownerAccountSaved"
      [chamberSaved]="ws.ownerChamberSaved"
      [selected]="ws.ownerSelection"
      [details]="ws.ownerDetails"
      [busy]="ws.onboardingBusy"
      [busyAction]="ws.onboardingAction"
      [error]="ws.onboardingError"
      [notice]="ws.ownerNotice"
      (choose)="ws.selectOwner($event)"
      (saveChamber)="ws.saveOwnerChamber($event)"
      (saveAccount)="ws.saveOwnerAccount($event)"
      (assign)="ws.assignOwner($event)"
      (createYear)="ws.createOwnerYear($event)"
      (back)="ws.backFromOwner()"
      (signOut)="ws.logout()"
    />`,
})
export class OwnerLayout {
  readonly ws = inject(WorkspaceStore);
}
