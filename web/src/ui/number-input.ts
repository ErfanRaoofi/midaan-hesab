import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FaNumberInput } from './fa-number-input';

@Component({
  selector: 'm-number',
  imports: [FormsModule, FaNumberInput],
  template: ` <input
    faNumber
    [attr.faNumber]="identifier ? 'identifier' : null"
    [attr.inputmode]="identifier ? (phone ? 'tel' : null) : decimal ? 'decimal' : 'numeric'"
    [attr.aria-label]="label"
    [ngModel]="value"
    (ngModelChange)="valueChange.emit($event)"
    (blur)="blurred.emit()"
    autocomplete="off"
    [readOnly]="readonly"
  />`,
})
export class NumberInput {
  @Input() value = '';
  @Input() label = '';
  @Input() decimal = false;
  @Input() identifier = false;
  @Input() phone = false;
  @Input() readonly = false;
  @Output() valueChange = new EventEmitter<string>();
  @Output() blurred = new EventEmitter<void>();
}
