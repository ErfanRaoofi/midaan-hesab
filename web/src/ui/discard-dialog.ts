import { Component, EventEmitter, Output } from '@angular/core';
import { ModalShell } from './modal-shell';
import { Icon } from './icon';

@Component({
  selector: 'm-discard-dialog',
  imports: [ModalShell, Icon],
  template: ` <dialog
    midaanModal
    class="confirm-dialog"
    aria-labelledby="discard-title"
    aria-describedby="discard-text"
    (cancel)="cancel($event)"
  >
    <div class="confirm-content">
      <span class="confirm-mark" aria-hidden="true"><m-icon name="triangle-exclamation" /></span>
      <div>
        <p class="kicker">تغییرات ثبت‌نشده</p>
        <h2 id="discard-title">از این فرم خارج می‌شوید؟</h2>
        <p id="discard-text">
          تغییرات این فرم هنوز ثبت نشده‌اند. اگر خارج شوید، این تغییرات پاک می‌شوند.
        </p>
      </div>
    </div>
    <div class="confirm-actions">
      <button class="ghost" type="button" autofocus (click)="answer.emit(false)">
        ادامهٔ ویرایش
      </button>
      <button class="confirm-danger" type="button" (click)="answer.emit(true)">
        خروج بدون ثبت
      </button>
    </div>
  </dialog>`,
})
export class DiscardDialog {
  @Output() answer = new EventEmitter<boolean>();
  cancel(event: Event) {
    event.preventDefault();
    this.answer.emit(false);
  }
}
