import { PendingButton, Loading } from '../ui/pending';
import { AfterViewChecked, Component, HostListener, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { WorkspaceMenu } from './workspace-menu';
import { Select } from '../ui/select';
import { MoneyInput } from '../ui/money-input';
import { NumberInput } from '../ui/number-input';
import { FaNumberInput } from '../ui/fa-number-input';
import { ModalShell } from '../ui/modal-shell';
import { DiscardDialog } from '../ui/discard-dialog';
import { PersianDatePicker } from '../ui/persian-date-picker';
import { PaperHeading } from '../ui/paper-heading';
import { FiscalReview } from '../pages/fiscal-review';
import { WorkspaceStore } from '../core/workspace.store';
import { Icon } from '../ui/icon';

@Component({
  selector: 'm-workspace-layout',
  imports: [
    PendingButton,
    Loading,
    RouterOutlet,
    NgTemplateOutlet,
    FormsModule,
    WorkspaceMenu,
    Select,
    MoneyInput,
    NumberInput,
    FaNumberInput,
    ModalShell,
    DiscardDialog,
    PersianDatePicker,
    PaperHeading,
    FiscalReview,
    Icon,
  ],
  templateUrl: './workspace-layout.html',
})
export class WorkspaceLayout implements AfterViewChecked {
  readonly ws = inject(WorkspaceStore);
  private mobileNav = this.ws.onMobile;
  @HostListener('window:resize') syncNavForViewport() {
    this.mobileNav = this.ws.syncNavForViewport(this.mobileNav);
  }
  @HostListener('window:pagehide') rememberDraft() {
    this.ws.rememberDraft();
  }
  @HostListener('window:beforeprint') preparePrint() {
    this.ws.preparePrint();
  }
  @HostListener('window:afterprint') restorePrint() {
    this.ws.restorePrint();
  }
  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent) {
    this.ws.key(e);
  }
  ngAfterViewChecked() {
    this.ws.syncPrintPaper();
  }
}
