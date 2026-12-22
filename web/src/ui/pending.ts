import { Component, Directive, Input } from '@angular/core';

/** A pending button keeps its label/bounds; its owner supplies the exact operation and
 * the native disabled condition. No new focus targets or intercepted clicks. */
@Directive({
  selector: 'button[mPending]',
  host: {
    '[attr.aria-busy]': 'pending ? "true" : null',
    '[class.m-pending]': 'pending',
  },
})
export class PendingButton {
  @Input({ alias: 'mPending', required: true }) pending = false;
}

/** In-place loading status, with a skeleton where there is not yet a real dataset. */
@Component({
  selector: 'm-loading',
  template: `
    <div [class.m-skeleton]="skeleton" class="m-loading" role="status">
      <span class="m-spinner" aria-hidden="true"></span>
      <span>{{ label }}</span>
      @if (skeleton) {
        <div class="m-skeleton-lines" aria-hidden="true"><i></i><i></i><i></i></div>
      }
    </div>
  `,
})
export class Loading {
  @Input() label = 'در حال دریافت اطلاعات…';
  @Input() skeleton = false;
}
