import { PendingButton, Loading } from '../ui/pending';
import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiError, api } from '../core/api-client';
import { ModalShell } from '../ui/modal-shell';

type RecordKind = 'deployed' | 'rollback';
type EventKind = RecordKind | 'published' | 'observed';
type Precision = 'exact' | 'date' | 'unknown';
type ReleaseEvent = {
  id: string;
  kind: EventKind;
  sha: string;
  version: string | null;
  at: string | null;
  precision: Precision;
  summary: string[];
  digest: string | null;
};
type ReleaseHistory = {
  mode: 'pilot' | 'standard' | 'demo';
  current: {
    sha: string | null;
    version: string | null;
    buildAt: string | null;
    changes: string[];
    digest?: string | null;
  };
  events: ReleaseEvent[];
  commits: { sha: string; at: string; summary: string }[];
};

@Component({
  selector: 'm-owner-releases',
  imports: [PendingButton, Loading, FormsModule, ModalShell],
  templateUrl: './owner-releases.html',
  styleUrl: './owner-releases.css',
})
export class OwnerReleases implements OnInit {
  readonly data = signal<ReleaseHistory | null>(null);
  readonly loading = signal(false);
  readonly recording = signal(false);
  readonly error = signal('');
  readonly recordError = signal('');
  readonly notice = signal('');
  readonly pending = signal<RecordKind | null>(null);
  readonly search = signal('');
  readonly eventFilter = signal<EventKind | 'all'>('all');
  expectedSha = '';
  pinnedDigest: string | null = null;
  digest = '';
  confirmed = false;
  private returnFocus: HTMLElement | null = null;
  private readonly exactDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Tehran',
  });
  private readonly onlyDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-arabext', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

  ngOnInit() {
    void this.reload();
  }
  modeLabel(value: ReleaseHistory['mode']) {
    return { pilot: 'محیط عملیاتی (پایلوت)', standard: 'محیط استاندارد', demo: 'محیط تمرینی' }[
      value
    ];
  }
  kindLabel(kind: EventKind) {
    return {
      deployed: 'استقرار تأییدشده',
      rollback: 'بازگشت نسخهٔ تأییدشده',
      published: 'انتشار در مخزن / رجیستری',
      observed: 'نسخهٔ مشاهده‌شده',
    }[kind];
  }
  date(at: string | null, precision: Precision = 'exact') {
    if (!at || precision === 'unknown') return 'زمان نامشخص';
    const value = new Date(at);
    if (!Number.isFinite(value.getTime())) return 'زمان نامشخص';
    return precision === 'date'
      ? this.onlyDate.format(value) + ' (فقط تاریخ)'
      : this.exactDate.format(value) + ' (تهران)';
  }
  filteredEvents(history: ReleaseHistory) {
    const query = this.search()
      .trim()
      .toLowerCase()
      .replace(/[۰-۹٠-٩]/g, (d) =>
        String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x6f0 ? 0x6f0 : 0x660)),
      );
    return history.events.filter(
      (e) =>
        (this.eventFilter() === 'all' || this.eventFilter() === e.kind) &&
        (!query ||
          [e.sha, e.version, e.digest, ...e.summary].some((v) => v?.toLowerCase().includes(query))),
    );
  }
  filteredCommits(history: ReleaseHistory) {
    const query = this.search()
      .trim()
      .toLowerCase()
      .replace(/[۰-۹٠-٩]/g, (d) =>
        String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x6f0 ? 0x6f0 : 0x660)),
      );
    return history.commits.filter(
      (c) =>
        !query || c.sha.toLowerCase().includes(query) || c.summary.toLowerCase().includes(query),
    );
  }
  canRecord(data: ReleaseHistory | null) {
    return !!(
      data?.mode === 'pilot' &&
      data.current.sha &&
      /^[a-f0-9]{40}$/.test(data.current.sha)
    );
  }
  digestValid() {
    return !this.digest.trim() || /^sha256:[a-f0-9]{64}$/.test(this.digest.trim());
  }
  private message(e: unknown) {
    return e instanceof ApiError ? e.message : 'ارتباط با بخش تاریخچهٔ انتشار برقرار نشد.';
  }
  async reload() {
    if (this.loading() || this.recording()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      this.data.set(await api('owner/releases'));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.loading.set(false);
    }
  }
  openRecord(kind: RecordKind, event: Event) {
    const data = this.data();
    if (this.loading() || this.recording() || !this.canRecord(data) || !data?.current.sha) return;
    this.expectedSha = data.current.sha;
    this.pinnedDigest = data.current.digest ?? null;
    this.digest = this.pinnedDigest ?? '';
    this.confirmed = false;
    this.notice.set('');
    this.recordError.set('');
    this.returnFocus = event.currentTarget as HTMLElement;
    this.pending.set(kind);
  }
  cancel(event?: Event) {
    event?.preventDefault();
    if (this.recording()) return;
    this.closeConfirmation();
  }
  private closeConfirmation() {
    this.pending.set(null);
    this.confirmed = false;
    this.digest = '';
    this.pinnedDigest = null;
    this.expectedSha = '';
    this.recordError.set('');
    const target = this.returnFocus;
    this.returnFocus = null;
    requestAnimationFrame(() => target?.focus());
  }
  async record() {
    const kind = this.pending();
    if (
      !kind ||
      !this.expectedSha ||
      !this.confirmed ||
      !this.digestValid() ||
      this.recording() ||
      !this.canRecord(this.data())
    )
      return;
    this.recording.set(true);
    this.recordError.set('');
    this.notice.set('');
    const expectedSha = this.expectedSha;
    try {
      const current: ReleaseHistory = await api('owner/releases');
      this.data.set(current);
      if (
        !this.canRecord(current) ||
        current.current.sha !== expectedSha ||
        (current.current.digest ?? null) !== this.pinnedDigest
      ) {
        this.closeConfirmation();
        this.error.set('نسخهٔ اجراشده تغییر کرده است. وضعیت تازه را بررسی و دوباره تأیید کنید.');
        return;
      }
      await api('owner/releases/record', {
        kind,
        confirmed: true,
        expectedSha,
        digest: this.digest.trim() || null,
      });
      this.closeConfirmation();
      this.notice.set('سابقه ثبت شد. این عملیات نسخهٔ اجراشده را تغییر نداد.');
      try {
        this.data.set(await api('owner/releases'));
      } catch {
        this.data.set(null);
        this.error.set('سابقه ثبت شد؛ دریافت فهرست تازه ممکن نبود. دوباره تازه‌سازی کنید.');
      }
    } catch (e) {
      this.recordError.set(this.message(e));
    } finally {
      this.recording.set(false);
    }
  }
}
