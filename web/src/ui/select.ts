import {
  ChangeDetectorRef,
  ElementRef,
  Component,
  EventEmitter,
  HostListener,
  Input,
  Output,
  OnChanges,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FaNumberInput } from './fa-number-input';
import { OptionOverlay } from './option-overlay';
import { asciiDigits, faDigits } from '../core/locale';
import type { Option } from '../catalog/config';

function norm(s: unknown) {
  return asciiDigits(s)
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/٬/g, '')
    .trim()
    .toLowerCase();
}
let selectId = 0;
const PAGE = 12;
@Component({
  selector: 'm-select',
  imports: [FormsModule, FaNumberInput, OptionOverlay],
  template: ` <div class="combo" (focusout)="blur($event)">
    <div class="combo-control" #anchor>
      <input
        #input
        faNumber="identifier"
        type="text"
        [id]="uid"
        role="combobox"
        autocomplete="off"
        [attr.aria-label]="label"
        [attr.aria-expanded]="shown"
        [attr.aria-controls]="shown ? uid + '-list' : null"
        [attr.aria-activedescendant]="shown && pageItems.length ? uid + '-' + index : null"
        [ngModel]="text"
        [disabled]="disabled"
        (ngModelChange)="type($event)"
        (focus)="openFromInput()"
        (click)="openFromInput()"
        (keydown)="key($event)"
        placeholder="جست‌وجو یا انتخاب…"
      />
      <button
        type="button"
        class="combo-toggle"
        [disabled]="disabled"
        [attr.aria-label]="'فهرست ' + label"
        [attr.aria-expanded]="shown"
        [attr.aria-controls]="shown ? uid + '-list' : null"
        (mousedown)="$event.preventDefault()"
        (click)="toggle($event)"
      >
        <span class="combo-chevron" aria-hidden="true"></span>
      </button>
    </div>
    @if (shown) {
      <ul
        class="options"
        [optionOverlay]="anchor"
        [id]="uid + '-list'"
        role="listbox"
        [attr.aria-label]="label"
      >
        @for (item of pageItems; track item.value; let i = $index) {
          <li role="presentation">
            <button
              type="button"
              tabindex="-1"
              role="option"
              [id]="uid + '-' + i"
              [attr.aria-selected]="i === index"
              (mousedown)="$event.preventDefault()"
              (click)="pick($event, item)"
            >
              {{ item.label }}
            </button>
          </li>
        } @empty {
          <li class="muted options-empty" role="presentation">نتیجه‌ای نیست</li>
        }
        @if (pageCount > 1) {
          <li class="options-pager" role="presentation">
            <button
              type="button"
              class="ghost"
              [disabled]="page === 0"
              (mousedown)="$event.preventDefault()"
              (click)="turn(-1)"
            >
              قبلی
            </button>
            <span>{{ pageLabel }}</span>
            <button
              type="button"
              class="ghost"
              [disabled]="page >= pageCount - 1"
              (mousedown)="$event.preventDefault()"
              (click)="turn(1)"
            >
              بعدی
            </button>
          </li>
        }
      </ul>
    }
  </div>`,
})
export class Select implements OnChanges {
  @Input() options: Option[] = [];
  @Input() label = '';
  @Input() value = '';
  @Input() disabled = false;
  @Output() valueChange = new EventEmitter<string>();
  uid = 'select-' + ++selectId;
  text = '';
  query = '';
  shown = false;
  index = 0;
  page = 0;
  constructor(
    private readonly host: ElementRef<HTMLElement>,
    private readonly view: ChangeDetectorRef,
  ) {}
  @HostListener('document:click', ['$event']) dismissOutside(e: MouseEvent) {
    if (this.shown && !this.host.nativeElement.contains(e.target as Node)) {
      this.text = this.options.find((x) => x.value === this.value)?.label ?? '';
      this.shown = false;
    }
  }
  ngOnChanges() {
    if (!this.shown) this.text = this.options.find((x) => x.value === this.value)?.label ?? '';
  }
  get matches() {
    const q = norm(this.query);
    return this.options.filter((x) => !q || norm(x.label).includes(q) || norm(x.value) === q);
  }
  get pageCount() {
    return Math.max(1, Math.ceil(this.matches.length / PAGE));
  }
  get pageItems() {
    const start = this.page * PAGE;
    return this.matches.slice(start, start + PAGE);
  }
  get pageLabel() {
    return faDigits(this.page + 1) + ' / ' + faDigits(this.pageCount);
  }
  open() {
    if (this.shown) return;
    this.shown = true;
    this.query = '';
    this.page = Math.floor(
      Math.max(
        0,
        this.matches.findIndex((o) => o.value === this.value),
      ) / PAGE,
    );
    this.index = Math.max(
      0,
      this.pageItems.findIndex((o) => o.value === this.value),
    );
  }
  openFromInput() {
    this.open();
    this.view.detectChanges();
  }
  toggle(e: MouseEvent) {
    e.preventDefault();
    if (this.shown) this.shown = false;
    else this.open();
    this.view.detectChanges();
  }
  pick(e: MouseEvent, item: Option) {
    e.preventDefault();
    e.stopPropagation();
    this.select(item);
    this.view.detectChanges();
  }
  type(x: string) {
    this.text = x;
    this.query = x;
    this.shown = true;
    this.page = 0;
    this.index = 0;
    if (this.value) {
      this.value = '';
      this.valueChange.emit('');
    }
  }
  select(x: Option) {
    this.value = x.value;
    this.text = x.label;
    this.valueChange.emit(x.value);
    this.shown = false;
  }
  turn(step: number) {
    this.page = Math.min(this.pageCount - 1, Math.max(0, this.page + step));
    this.index = 0;
    this.view.detectChanges();
  }
  blur(e: FocusEvent) {
    const root = e.currentTarget as HTMLElement;
    if (e.relatedTarget && root.contains(e.relatedTarget as Node)) return;
    const exact = this.matches.find((o) => norm(o.label) === norm(this.text));
    if (!this.value && exact) this.select(exact);
    this.text = this.options.find((x) => x.value === this.value)?.label ?? '';
    this.shown = false;
  }
  key(e: KeyboardEvent) {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && this.shown) {
      e.preventDefault();
      e.stopPropagation();
      this.shown = false;
      return;
    }
    if (e.key === 'PageDown' && this.shown) {
      e.preventDefault();
      this.turn(1);
      return;
    }
    if (e.key === 'PageUp' && this.shown) {
      e.preventDefault();
      this.turn(-1);
      return;
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      if (!this.shown) {
        this.open();
        this.view.detectChanges();
        return;
      }
      this.index = Math.min(
        Math.max(0, this.index + (e.key === 'ArrowDown' ? 1 : -1)),
        Math.max(0, this.pageItems.length - 1),
      );
      const option = document.getElementById(this.uid + '-' + this.index),
        list = option?.closest('.options');
      if (option && list) {
        const item = option.getBoundingClientRect(),
          box = list.getBoundingClientRect();
        if (item.top < box.top) list.scrollTop += item.top - box.top;
        else if (item.bottom > box.bottom) list.scrollTop += item.bottom - box.bottom;
      }
      return;
    }
    if (e.key === 'Enter' && this.shown && this.pageItems.length) {
      e.preventDefault();
      e.stopPropagation();
      this.select(this.pageItems[this.index] ?? this.pageItems[0]);
    }
  }
}
