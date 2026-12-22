import { PendingButton, Loading } from '../ui/pending';
import { ChangeDetectorRef, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FaNumberInput } from '../ui/fa-number-input';
import { faDigits } from '../core/locale';

export type ChamberPhone = { label: string; number: string };
export type ChamberProfile = {
  hallNumber: string;
  boothNumber: string;
  address: string;
  phones: ChamberPhone[];
  image: string | null;
};
export type ChamberDraft = ChamberProfile & { name: string };
export type ChamberEdit =
  | { id: string; revision: number; draft: ChamberDraft }
  | { draft: ChamberDraft; id?: undefined; revision?: undefined };
export type ChamberPerson = {
  username: string;
  role: string;
  displayName: string;
  active: boolean;
};
export const newChamber = (): ChamberDraft => ({
  name: '',
  hallNumber: '',
  boothNumber: '',
  address: '',
  phones: [],
  image: null,
});

@Component({
  selector: 'm-chamber-editor',
  imports: [PendingButton, Loading, FormsModule, FaNumberInput],
  templateUrl: './chamber-editor.html',
  styleUrl: './chamber-editor.css',
})
export class ChamberEditor {
  readonly faDigits = faDigits;
  @Input({ required: true }) draft!: ChamberDraft;
  @Input() editing = false;
  @Input() busy = false;
  @Input() error = '';
  @Input() discarding = false;
  @Output() save = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();
  @Output() discard = new EventEmitter<void>();
  @Output() continueEditing = new EventEmitter<void>();
  photoBusy = false;
  photoError = '';
  private uploadVersion = 0;
  private readonly cd = inject(ChangeDetectorRef);

  addPhone() {
    if (!this.busy && this.draft.phones.length < 12)
      this.draft.phones.push({ label: '', number: '' });
  }
  removePhone(index: number) {
    if (!this.busy) this.draft.phones.splice(index, 1);
  }
  removePhoto() {
    this.uploadVersion++;
    this.draft.image = null;
    this.photoError = '';
    this.photoBusy = false;
  }
  async selectPhoto(event: Event) {
    const element = event.target as HTMLInputElement,
      file = element.files?.[0];
    element.value = '';
    if (!file || this.busy) return;
    const version = ++this.uploadVersion;
    this.photoError = '';
    this.photoBusy = false;
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 12 * 1024 * 1024
    ) {
      this.photoError = 'یک تصویر JPG، PNG یا WebP تا ۱۲ مگابایت انتخاب کنید.';
      return;
    }
    this.photoBusy = true;
    let map: ImageBitmap | undefined;
    try {
      map = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (map.width * map.height > 80_000_000) throw Error('overlarge source');
      const scale = Math.min(1, 900 / Math.max(map.width, map.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(map.width * scale));
      canvas.height = Math.max(1, Math.round(map.height * scale));
      const draw = canvas.getContext('2d', { alpha: false });
      if (!draw) throw Error('canvas unavailable');
      draw.fillStyle = '#fff';
      draw.fillRect(0, 0, canvas.width, canvas.height);
      draw.drawImage(map, 0, 0, canvas.width, canvas.height);
      let image = '';
      for (const quality of [0.84, 0.72, 0.6, 0.46]) {
        image = canvas.toDataURL('image/jpeg', quality);
        if (image.length <= 327703) break;
      }
      if (!image.startsWith('data:image/jpeg;base64,') || image.length > 327703)
        throw Error('overlarge optimized photo');
      if (version === this.uploadVersion) this.draft.image = image;
    } catch {
      if (version === this.uploadVersion)
        this.photoError = 'تصویر خوانده نشد یا خیلی بزرگ است. تصویر دیگری انتخاب کنید.';
    } finally {
      map?.close();
      if (version === this.uploadVersion) {
        this.photoBusy = false;
        this.cd.markForCheck();
      }
    }
  }
}
