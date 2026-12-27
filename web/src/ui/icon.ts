import { Component, Input } from '@angular/core';

export const iconGlyphs = {
  'gauge-high': '\uf625',
  'file-invoice': '\uf570',
  'boxes-stacked': '\uf468',
  handshake: '\uf2b5',
  'layer-group': '\uf5fd',
  'clipboard-list': '\uf46d',
  'clipboard-check': '\uf46c',
  truck: '\uf0d1',
  'clock-rotate-left': '\uf1da',
  percent: '\u0025',
  snowflake: '\uf2dc',
  'scale-balanced': '\uf24e',
  'money-bill-transfer': '\ue528',
  'money-check': '\uf53c',
  'cash-register': '\uf788',
  book: '\uf02d',
  'chart-column': '\ue0e3',
  'right-left': '\uf362',
  sitemap: '\uf0e8',
  ruler: '\uf545',
  box: '\uf466',
  'address-book': '\uf2b9',
  warehouse: '\uf494',
  user: '\uf007',
  lock: '\uf023',
  eye: '\uf06e',
  'eye-slash': '\uf070',
  'rotate-left': '\uf2ea',
  'calendar-check': '\uf274',
  vault: '\ue2c5',
  users: '\uf0c0',
  'file-lines': '\uf15c',
  'calendar-days': '\uf073',
  'building-columns': '\uf19c',
  link: '\uf0c1',
  'code-compare': '\ue13a',
  'file-contract': '\uf56c',
  calendar: '\uf133',
  gear: '\uf013',
  'book-open': '\uf518',
  'calendar-day': '\uf783',
  calculator: '\uf1ec',
  bars: '\uf0c9',
  xmark: '\uf00d',
  plus: '\u002b',
  'magnifying-glass': '\uf002',
  rotate: '\uf2f1',
  'right-from-bracket': '\uf2f5',
  'chevron-down': '\uf078',
  keyboard: '\uf11c',
  'circle-small': '\ue122',
  'arrow-left': '\uf060',
  'arrow-up-left': '\ue09d',
  'arrow-trend-up': '\ue098',
  'box-archive': '\uf187',
  clock: '\uf017',
  'triangle-exclamation': '\uf071',
  inbox: '\uf01c',
  check: '\uf00c',
  print: '\uf02f',
  pen: '\uf304',
  trash: '\uf1f8',
} as const;

export type IconName = keyof typeof iconGlyphs;

@Component({
  selector: 'm-icon',
  template: `<span
    class="fa-icon"
    [class.fa-regular]="weight === 'regular'"
    [attr.data-icon]="name"
    aria-hidden="true"
  ></span>`,
})
export class Icon {
  @Input({ required: true }) name!: IconName;
  @Input() weight: 'solid' | 'regular' = 'solid';
}
