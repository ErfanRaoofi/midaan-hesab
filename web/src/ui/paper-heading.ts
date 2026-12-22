import { Component, Input } from '@angular/core';

@Component({
  selector: 'm-paper-heading',
  template: ` <header class="paper-masthead">
      <div class="paper-brand">
        <img class="paper-mark" src="brand/arch-compact.svg" width="31" height="31" alt="" />
        <div>
          <strong>{{ organization || 'حجره‌بان' }}</strong><span
            >{{ organization ? 'حجره‌بان · ' : '' }}حسابداری میدان بار</span
          >
        </div>
      </div>
      <div class="paper-format">
        <span dir="ltr">{{ size }}</span>
        @if (demo) {
          <small>سند تمرینی، فاقد اعتبار</small>
        }
      </div>
    </header>
    <div class="paper-title">
      <div>
        <h3>{{ title }}</h3>
        @if (caption) {
          <p>{{ caption }}</p>
        }
      </div>
      @if (reference || date) {
        <dl class="paper-reference">
          @if (reference) {
            <dt>مرجع</dt>
            <dd>{{ reference }}</dd>
          }
          @if (date) {
            <dt>تاریخ</dt>
            <dd>{{ date }}</dd>
          }
        </dl>
      }
    </div>`,
})
export class PaperHeading {
  @Input({ required: true }) title = '';
  @Input({ required: true }) size: 'A4' | 'A5' = 'A5';
  @Input() caption = '';
  @Input() reference = '';
  @Input() date = '';
  @Input() organization = '';
  @Input() demo = false;
}
