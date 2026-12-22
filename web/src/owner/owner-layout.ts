import { Component, inject } from '@angular/core';
import { WorkspaceOwner } from './workspace-owner';
import { WorkspaceStore } from '../core/workspace.store';

@Component({
  selector: 'm-owner-layout',
  imports: [WorkspaceOwner],
  template: ` <span hidden>{{ ws.viewStamp() }}</span>
    <m-workspace-owner
      [organizations]="ws.organizations"
      [selected]="ws.ownerSelection"
      [details]="ws.ownerDetails"
      [busy]="ws.onboardingBusy"
      [error]="ws.onboardingError"
      [notice]="ws.ownerNotice"
      (choose)="ws.selectOwner($event)"
      (createOrg)="ws.createOwnerOrg($event)"
      (assign)="ws.assignOwner($event)"
      (createYear)="ws.createOwnerYear($event)"
      (back)="ws.backFromOwner()"
      (signOut)="ws.logout()"
    />`,
})
export class OwnerLayout {
  readonly ws = inject(WorkspaceStore);
}
