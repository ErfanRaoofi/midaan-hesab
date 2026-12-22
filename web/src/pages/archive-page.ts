import { PendingButton, Loading } from '../ui/pending';
import { AfterViewChecked, Component, HostListener, inject } from '@angular/core';
import { FiscalReview } from './fiscal-review';
import { PaperHeading } from '../ui/paper-heading';
import { WorkspaceStore } from '../core/workspace.store';

@Component({
  selector: 'm-archive-page',
  imports: [PendingButton, Loading, FiscalReview, PaperHeading],
  templateUrl: './archive.html',
})
export class ArchivePage implements AfterViewChecked {
  readonly ws = inject(WorkspaceStore);
  @HostListener('window:beforeprint') preparePrint() {
    this.ws.preparePrint();
  }
  @HostListener('window:afterprint') restorePrint() {
    this.ws.restorePrint();
  }
  ngAfterViewChecked() {
    this.ws.syncPrintPaper();
  }
}
