import { AfterViewInit, Directive, ElementRef, OnDestroy } from '@angular/core';

// Put both panel and confirmation in the top layer; the browser contains focus.
@Directive({ selector: 'dialog[midaanModal]' })
export class ModalShell implements AfterViewInit, OnDestroy {
  constructor(private readonly host: ElementRef<HTMLDialogElement>) {}
  ngAfterViewInit() {
    const dialog = this.host.nativeElement;
    if (!dialog.open) dialog.showModal();
  }
  ngOnDestroy() {
    const dialog = this.host.nativeElement;
    if (dialog.open) dialog.close();
  }
}
