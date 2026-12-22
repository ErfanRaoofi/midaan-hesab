import {
  AfterViewChecked,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FaNumberInput } from './fa-number-input';
import { moneyHint, moneyHintLines, unitName } from '../core/locale';
import type { CurrencyUnit } from '../core/locale';

let moneyHintId = 0;

@Component({
  selector: 'm-money',
  imports: [FormsModule, FaNumberInput],
  template: ` <span
    class="money-field"
    #field
    (mouseenter)="hover = true"
    (mouseleave)="hover = false"
    (focusin)="focused = true"
    (focusout)="blur($event)"
  >
    <input
      faNumber
      [attr.inputmode]="unit === 'toman' ? 'decimal' : 'numeric'"
      [attr.aria-label]="label"
      [attr.aria-describedby]="hint ? hintId : null"
      [ngModel]="value"
      (ngModelChange)="valueChange.emit($event)"
      (blur)="blurred.emit()"
      [placeholder]="placeholder"
      autocomplete="off"
    />
    <span class="money-unit" aria-hidden="true">{{ unitLabel }}</span>
    @if (hintLines; as lines) {
      <span class="money-hint" [id]="hintId">{{ hint }}</span>
      <span class="money-tooltip" #tip popover="manual" role="tooltip">
        <span class="money-tooltip-amount">{{ lines.amount }}</span>
        <span class="money-tooltip-words">{{ lines.words }}</span>
      </span>
    }
  </span>`,
})
export class MoneyInput implements AfterViewChecked {
  @Input() value = '';
  @Input() label = 'مبلغ';
  @Input() unit: CurrencyUnit = 'rial';
  @Input() placeholder = '';
  @Output() valueChange = new EventEmitter<string>();
  @Output() blurred = new EventEmitter<void>();
  @ViewChild('field') private field?: ElementRef<HTMLElement>;
  @ViewChild('tip') private tip?: ElementRef<HTMLElement>;
  readonly hintId = 'money-hint-' + ++moneyHintId;
  hover = false;
  focused = false;
  get unitLabel() {
    return unitName(this.unit);
  }
  get hintLines() {
    return this.value.trim() ? moneyHintLines(this.value, this.unit) : null;
  }
  get hint() {
    return this.value.trim() ? moneyHint(this.value, this.unit) : '';
  }
  blur(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (!this.field?.nativeElement.contains(next)) this.focused = false;
  }
  ngAfterViewChecked() {
    const tip = this.tip?.nativeElement;
    const field = this.field?.nativeElement;
    if (!tip || !field) return;
    const show = !!this.hint && (field.matches(':hover') || field.matches(':focus-within'));
    if (typeof tip.showPopover === 'function') {
      if (show && !tip.matches(':popover-open')) tip.showPopover();
      if (!show && tip.matches(':popover-open')) tip.hidePopover();
    } else tip.hidden = !show;
    if (show) this.place(tip, field);
  }
  private place(tip: HTMLElement, field: HTMLElement) {
    const anchor = field.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0,
      top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? document.documentElement.clientWidth);
    const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
    const gap = 6,
      edge = 8;
    const width = Math.min(Math.max(anchor.width, 180), right - left - 2 * edge);
    const height = tip.offsetHeight || 36;
    const below = bottom - edge - anchor.bottom - gap;
    const openAbove = below < height && anchor.top - gap - top - edge > below;
    const x = Math.min(Math.max(anchor.right - width, left + edge), right - edge - width);
    Object.assign(tip.style, {
      left: x + 'px',
      width: width + 'px',
      top: openAbove ? 'auto' : anchor.bottom + gap + 'px',
      bottom: openAbove ? document.documentElement.clientHeight - anchor.top + gap + 'px' : 'auto',
    });
  }
}
