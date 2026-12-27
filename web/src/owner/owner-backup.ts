import { PendingButton } from '../ui/pending';
import { Component, signal, DestroyRef, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { beginRequest } from '../core/api-client';

@Component({
  selector: 'm-owner-backup',
  imports: [PendingButton, FormsModule],
  template: `
    <section class="backup" aria-labelledby="backup-title">
      <header>
        <span>مدیریت سامانه / پشتیبان‌گیری</span>
        <h2 id="backup-title">پشتیبان‌گیری از پایگاه داده</h2>
        <p>
          یک فایل رمزدار از اطلاعات همهٔ حجره‌ها و سال‌های مالی روی دستگاهتان ذخیره کنید. این کار هیچ
          رکوردی را تغییر نمی‌دهد.
        </p>
      </header>
      <div class="scope">
        <strong>کل سامانه</strong
        ><small>شامل داده‌های مالی، کاربران و دسترسی‌ها؛ بدون نشست‌های ورود فعال.</small>
      </div>
      <form (ngSubmit)="download()">
        @if (!code()) {
          <button id="backup-start" type="button" class="primary" (click)="generate()">
            آماده‌سازی پشتیبان
          </button>
        } @else {
          <label for="backup-key">۱. کد بازیابی را جدا از فایل ذخیره کنید</label>
          <div class="key-row">
            <input
              id="backup-key"
              dir="ltr"
              [value]="code()"
              readonly
              autocomplete="off"
              spellcheck="false"
              (focus)="$any($event.target).select()"
            />
            <button class="ghost" type="button" (click)="copy()">کپی کد</button>
          </div>
          <small
            >بدون این کد، فایل باز نمی‌شود. آن را در مدیر رمزتان نگه دارید، نه کنار فایل.</small
          >
          <label class="check"
            ><input type="checkbox" name="saved" [(ngModel)]="saved" [disabled]="loading()" /> کد
            بازیابی را ذخیره کردم</label
          >
          <label for="backup-password">۲. رمز ورود سازنده</label>
          <input
            type="password"
            id="backup-password"
            name="password"
            dir="ltr"
            autocomplete="current-password"
            maxlength="200"
            [(ngModel)]="password"
            [disabled]="loading()"
            required
          />
          <div class="key-row">
            <button
              type="submit"
              class="primary"
              [mPending]="loading()"
              [disabled]="loading() || !saved || !password"
            >
              {{ loading() ? 'در حال آماده‌سازی…' : 'دانلود فایل رمزدار' }}
            </button>
            <button type="button" class="ghost" (click)="reset()">
              {{ loading() ? 'لغو دانلود' : 'بستن فرم' }}
            </button>
          </div>
        }
      </form>
      @if (message()) {
        <p role="status" class="success">{{ message() }}</p>
      }
      @if (error()) {
        <p role="alert" class="failure">{{ error() }}</p>
      }
      <footer>
        بازیابی از داخل این صفحه انجام نمی‌شود. برای بازیابی، فایل و کد را در اختیار مدیر نصب
        بگذارید تا ابتدا روی پایگاه جدا امتحان کند.
      </footer>
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .backup {
        background: var(--paper);
        border: 1px solid var(--line);
        border-radius: 20px;
        padding: clamp(16px, 4vw, 36px);
        display: grid;
        gap: 18px;
      }
      h2,
      p {
        margin: 0;
      }
      header {
        display: grid;
        gap: 8px;
      }
      header span,
      small,
      footer {
        color: var(--muted);
        font-size: 0.86rem;
      }
      h2 {
        color: var(--text);
        font-size: clamp(1.3rem, 4vw, 1.8rem);
      }
      .scope {
        background: var(--pale);
        border-radius: 12px;
        padding: 14px;
        display: grid;
        gap: 5px;
      }
      form {
        display: grid;
        gap: 10px;
        justify-items: start;
      }
      input:not([type='checkbox']) {
        min-width: 0;
        width: min(100%, 32ch);
      }
      #backup-key {
        width: min(100%, 57ch);
        font-family: monospace;
        font-size: 0.82rem;
      }
      .check {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .key-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        width: 100%;
        align-items: center;
      }
      .success,
      .failure {
        padding: 10px 12px;
        border-radius: 8px;
      }
      .success {
        background: var(--ok-bg);
      }
      .failure {
        background: var(--danger-bg);
        color: var(--danger);
      }
      footer {
        border-top: 1px solid var(--line);
        padding-top: 12px;
      }
    `,
  ],
})
export class OwnerBackup {
  readonly code = signal('');
  readonly loading = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  saved = false;
  password = '';
  private request: AbortController | null = null;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.request?.abort();
      this.password = '';
      this.code.set('');
    });
  }
  generate() {
    this.reset();
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    this.code.set(hex.match(/.{6}/g)!.join('-'));
    requestAnimationFrame(() => document.getElementById('backup-key')?.focus());
  }
  reset() {
    this.request?.abort();
    this.request = null;
    this.loading.set(false);
    this.saved = false;
    this.password = '';
    this.code.set('');
    this.message.set('');
    this.error.set('');
    requestAnimationFrame(() => document.getElementById('backup-start')?.focus());
  }
  async copy() {
    try {
      await navigator.clipboard.writeText(this.code());
      this.message.set('کد بازیابی کپی شد.');
    } catch {
      document.getElementById('backup-key')?.focus();
      this.message.set('کد را با گزینهٔ کپی دستگاه بردارید.');
    }
  }
  async download() {
    if (!this.saved || !this.code() || !this.password || this.loading()) return;
    const finish = beginRequest('owner/backup', 'POST');
    const controller = new AbortController();
    this.request = controller;
    this.loading.set(true);
    this.error.set('');
    this.message.set('');
    const body = JSON.stringify({ password: this.password, recoveryCode: this.code() });
    this.password = '';
    try {
      const response = await fetch('/api/owner/backup', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Midaan-Backup': '1' },
        body,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(115_000)]),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw Error(
          typeof data.message === 'string' ? data.message : 'فایل آماده نشد. دوباره تلاش کنید.',
        );
      }
      const name = response.headers
        .get('Content-Disposition')
        ?.match(/^attachment; filename="(hojrehban-[\dTZ-]+\.dump\.gpg)"$/)?.[1];
      if (!name || response.headers.get('Content-Type') !== 'application/octet-stream')
        throw Error('پاسخ سرور فایل پشتیبان معتبر نیست.');
      const blob = await response.blob();
      if (!blob.size || blob.size !== Number(response.headers.get('Content-Length')))
        throw Error('فایل کامل دریافت نشد.');
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob),
        link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      this.saved = false;
      this.code.set('');
      this.message.set('فایل به مرورگر تحویل داده شد. پوشهٔ دانلود دستگاه را بررسی کنید.');
      requestAnimationFrame(() => document.getElementById('backup-start')?.focus());
    } catch (error) {
      if (!controller.signal.aborted)
        this.error.set(
          error instanceof Error && error.name === 'Error' && error.message !== 'Failed to fetch'
            ? error.message
            : 'دریافت پشتیبان کامل نشد. ارتباط را بررسی و دوباره تلاش کنید.',
        );
    } finally {
      finish();
      if (this.request === controller) {
        this.request = null;
        this.loading.set(false);
      }
    }
  }
}
