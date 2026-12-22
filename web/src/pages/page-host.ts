import { Directive, inject } from '@angular/core';
import { WorkspaceStore } from '../core/workspace.store';

@Directive()
export class PageHost {
  readonly ws = inject(WorkspaceStore);
  readonly viewStamp = this.ws.viewStamp;
}
