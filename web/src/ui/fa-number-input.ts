import { Directive, ElementRef, forwardRef, Input } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import {
  asciiDigits,
  deleteAtGrouping,
  inputDigits,
  isLoneZero,
  liveNumberEntry,
  withoutLeadingZeros,
} from '../core/locale';

@Directive({
  selector: 'input[faNumber]',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => FaNumberInput), multi: true },
  ],
  host: {
    '(beforeinput)': 'beforeInput($event)',
    '(input)': 'read($event)',
    '(compositionstart)': 'composing=true',
    '(compositionend)': 'endComposition($event)',
    '(focus)': 'selectLoneZero()',
    '(mouseup)': 'keepLoneZeroSelection($event)',
    '(click)': 'selectLoneZero()',
    '(blur)': 'onTouched()',
  },
})
export class FaNumberInput implements ControlValueAccessor {
  @Input() faNumber: '' | 'identifier' = '';
  composing = false;
  private lastValue = '';
  private selectionDeletion = false;
  private onChange: (value: string) => void = () => {};
  onTouched: () => void = () => {};
  constructor(private readonly element: ElementRef<HTMLInputElement>) {}
  private get input() {
    return this.element.nativeElement;
  }
  writeValue(value: unknown) {
    const text = String(value ?? '');
    this.lastValue =
      this.faNumber === 'identifier' ? inputDigits(text, false) : liveNumberEntry(text).value;
    if (this.input.value !== this.lastValue) this.input.value = this.lastValue;
  }
  registerOnChange(fn: (value: string) => void) {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void) {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean) {
    this.input.disabled = disabled;
  }
  endComposition(event: Event) {
    this.composing = false;
    this.read(event);
  }
  selectLoneZero() {
    if (this.faNumber === 'identifier' || !isLoneZero(this.input.value)) return;
    this.input.select();
  }
  keepLoneZeroSelection(event: MouseEvent) {
    if (this.faNumber === 'identifier' || !isLoneZero(this.input.value)) return;
    event.preventDefault();
    this.input.select();
  }
  private publish(value: string) {
    this.lastValue = value;
    this.onChange(value);
  }
  beforeInput(event: InputEvent) {
    this.selectionDeletion = false;
    if (
      this.faNumber === 'identifier' ||
      this.composing ||
      event.isComposing ||
      event.defaultPrevented
    )
      return;
    if (this.replaceLoneZero(event)) return;
    if (event.inputType !== 'deleteContentBackward' && event.inputType !== 'deleteContentForward')
      return;
    const el = this.input,
      caret = el.selectionStart;
    if (caret === null) return;
    this.selectionDeletion = caret !== el.selectionEnd;
    if (this.selectionDeletion || !event.cancelable) return;
    const edit = deleteAtGrouping(el.value, caret, event.inputType === 'deleteContentBackward');
    if (!edit) return;
    event.preventDefault();
    el.value = edit.value;
    el.setSelectionRange(edit.start, edit.end);
    this.publish(edit.value);
  }
  private replaceLoneZero(event: InputEvent) {
    if (!isLoneZero(this.input.value) || !event.cancelable) return false;
    if (event.inputType !== 'insertText' && event.inputType !== 'insertFromPaste') return false;
    const incoming = asciiDigits(event.data ?? '');
    if (!incoming) return false;
    event.preventDefault();
    const next = isLoneZero(incoming)
      ? liveNumberEntry(incoming).value
      : withoutLeadingZeros(incoming);
    this.input.value = next;
    this.input.setSelectionRange(next.length, next.length);
    this.publish(next);
    return true;
  }
  read(event: Event) {
    if (this.composing || (event as InputEvent).isComposing) return;
    const el = this.input;
    const raw = el.value;
    const start = el.selectionStart ?? raw.length,
      end = el.selectionEnd ?? start,
      direction = el.selectionDirection;
    const mode = (event as InputEvent).inputType;
    const selected = this.selectionDeletion;
    this.selectionDeletion = false;
    let edit =
      this.faNumber === 'identifier'
        ? { value: inputDigits(raw, false), start, end }
        : liveNumberEntry(raw, start, end);
    if (
      !selected &&
      this.faNumber !== 'identifier' &&
      (mode === 'deleteContentBackward' || mode === 'deleteContentForward') &&
      start === end &&
      this.lastValue[start] === '٬' &&
      this.lastValue.slice(0, start) + this.lastValue.slice(start + 1) === raw
    ) {
      // Non-cancelable mobile deletion may only remove the separator before the input event.
      const backward = mode === 'deleteContentBackward';
      edit = deleteAtGrouping(this.lastValue, start + Number(backward), backward) ?? edit;
    }
    if (
      this.faNumber !== 'identifier' &&
      isLoneZero(this.lastValue) &&
      !isLoneZero(edit.value) &&
      edit.value
    ) {
      const stripped = withoutLeadingZeros(edit.value);
      edit = { value: stripped, start: stripped.length, end: stripped.length };
    }
    if (edit.value !== raw) {
      el.value = edit.value;
      if (el.selectionStart !== null)
        el.setSelectionRange(edit.start, edit.end, direction ?? 'none');
    }
    this.publish(edit.value);
  }
}
