import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Static markup for the browser review captures. Form properties do not
// survive outerHTML unless the corresponding attributes are set on the copy.
export function payoutPreview(source: HTMLElement): string {
  const copy = source.cloneNode(true) as HTMLElement;
  const options = source.querySelectorAll('option');
  copy.querySelectorAll('option').forEach((option, i) => option.toggleAttribute('selected', options[i]!.selected));
  const inputs = source.querySelectorAll('input');
  copy.querySelectorAll('input').forEach((field, i) => {
    field.setAttribute('value', inputs[i]!.value);
    field.toggleAttribute('checked', inputs[i]!.checked);
  });
  if (source.matches('.trade-workspace')) return copy.outerHTML;
  const workspace = source.closest<HTMLElement>('.trade-workspace')!.cloneNode(false) as HTMLElement;
  workspace.append(copy);
  return workspace.outerHTML;
}

// Only the Playwright capture requests files, in a fresh output directory.
export function captureReview(dialog: HTMLElement, name: 'sale' | 'rounding'): void {
  const dir = process.env.POLKAPOOL_PAYOUT_PREVIEWS;
  if (dir) writeFileSync(join(dir, name + '.html'), payoutPreview(dialog.closest<HTMLElement>('.sheet-backdrop')!), { flag: 'wx' });
}

export function captureStage(state: 'arrived' | 'in' | 'out' | 'complete' | 'invalid' | 'nativeFeeUnavailable' | 'failed' | 'notSent' | 'swapPending' | 'swapExpired' | 'swapUnavailable' | 'impact' | 'small' | 'price' | 'route' | 'upgrade' | 'rpc' | 'mismatch' | 'unavailable' | 'paused' | 'unknown' | 'minimum' | 'leftover') {
  const dir = process.env.POLKAPOOL_STAGED_PREVIEWS;
  if (dir) writeFileSync(join(dir, state + '.html'), payoutPreview(document.querySelector<HTMLElement>('.trade-workspace')!), { flag: 'wx' });
}
