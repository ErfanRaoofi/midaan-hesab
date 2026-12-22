import { Component, inject } from '@angular/core';
import { WorkspaceEntry } from './workspace-entry';
import { WorkspaceStore } from '../core/workspace.store';

@Component({
  selector: 'm-auth-layout',
  imports: [WorkspaceEntry],
  templateUrl: './auth-layout.html',
})
export class AuthLayout {
  readonly ws = inject(WorkspaceStore);
}
