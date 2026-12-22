import { AfterViewInit, Directive, ElementRef, Input, OnDestroy } from '@angular/core';

// Keep the list in its combobox DOM for focus/ARIA, but paint it in the browser's top layer.
@Directive({ selector: '[optionOverlay]', host: { popover: 'manual' } })
export class OptionOverlay implements AfterViewInit, OnDestroy {
  @Input({ required: true }) optionOverlay!: HTMLElement;
  private observing?: ResizeObserver;
  private readonly listeners = new AbortController();
  private frame = 0;
  private scrollport: HTMLElement | null = null;
  constructor(private readonly host: ElementRef<HTMLElement>) {}
  ngAfterViewInit() {
    const list = this.host.nativeElement;
    if (typeof list.showPopover !== 'function') return; // CSS absolute-position fallback, still outside document flow.
    this.scrollport = this.optionOverlay.closest('.drawer-body');
    list.showPopover();
    const signal = this.listeners.signal;
    window.addEventListener('scroll', this.schedule, { capture: true, passive: true, signal });
    window.addEventListener('resize', this.schedule, { passive: true, signal });
    window.visualViewport?.addEventListener('resize', this.schedule, { passive: true, signal });
    window.visualViewport?.addEventListener('scroll', this.schedule, { passive: true, signal });
    this.observing = new ResizeObserver(this.schedule);
    this.observing.observe(this.optionOverlay);
    this.observing.observe(list);
    this.position();
  }
  private readonly schedule = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.position();
      });
  };
  private position() {
    const list = this.host.nativeElement;
    const anchor = this.optionOverlay.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0,
      top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? document.documentElement.clientWidth);
    const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
    const gap = 4,
      edge = 6,
      max = 176;
    const clip = this.scrollport?.getBoundingClientRect();
    const limitTop = Math.max(top, clip?.top ?? top);
    const limitBottom = Math.min(bottom, clip?.bottom ?? bottom);
    const visible = anchor.height > 0 && anchor.bottom > limitTop && anchor.top < limitBottom;
    list.style.visibility = visible ? '' : 'hidden';
    const below = Math.max(0, limitBottom - edge - anchor.bottom - gap),
      above = Math.max(0, anchor.top - gap - limitTop - edge);
    const wanted = Math.min(max, list.scrollHeight + 2);
    const openAbove = below < wanted && above > below;
    const width = Math.max(0, Math.min(anchor.width, right - left - 2 * edge));
    const x = Math.min(Math.max(anchor.left, left + edge), right - edge - width);
    Object.assign(list.style, {
      left: x + 'px',
      width: width + 'px',
      top: openAbove ? 'auto' : anchor.bottom + gap + 'px',
      bottom: openAbove ? document.documentElement.clientHeight - anchor.top + gap + 'px' : 'auto',
      maxHeight: Math.floor(Math.min(max, openAbove ? above : below)) + 'px',
    });
    // An early keyboard open can occur during the drawer entrance.
    if (
      this.scrollport?.parentElement
        ?.getAnimations()
        .some((animation) => animation.playState === 'running')
    )
      this.schedule();
  }
  ngOnDestroy() {
    this.listeners.abort();
    this.observing?.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
  }
}
