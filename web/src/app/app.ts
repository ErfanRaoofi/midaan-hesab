import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { WorkspaceStore } from '../core/workspace.store';
import { requestPending } from '../core/api-client';

@Component({
  selector: 'midaan-app',
  imports: [RouterOutlet],
  template: ` <span hidden>{{ ws.viewStamp() }}</span>
    @if (ws.booting) {
      <div
        class="splash grid min-h-screen place-content-center justify-items-center gap-3 bg-canvas text-ink"
      >
        <img
          class="brand-mark"
          src="brand/arch-compact.svg"
          width="56"
          height="56"
          alt="حجره‌بان"
        />
        <p>در حال باز کردن میز کار…</p>
      </div>
    }
    @if (requestPending()) {
      <div class="m-pending-global" aria-hidden="true"></div>
    }
    <router-outlet />`,
})
export class App {
  readonly ws = inject(WorkspaceStore);
  readonly requestPending = requestPending;
}
