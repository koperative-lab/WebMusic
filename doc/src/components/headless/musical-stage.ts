/**
 * A number as the Score Headless demos print it: four places after the point,
 * so a position in quarters or seconds reads alike everywhere and a label
 * keeps its width while the music moves. Not a number reads as a dash.
 */
export function decimal(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  // A rounding residue below the last place is zero, not negative zero.
  return (Math.abs(value) < 0.00005 ? 0 : value).toFixed(4);
}

export function renderNoteChips(root: HTMLElement, labels: readonly string[], empty = 'No notes'): void {
  root.replaceChildren();
  if (!labels.length) { root.textContent = empty; return; }
  for (const label of labels) {
    const chip = document.createElement('span');
    chip.className = 'wm-hl-music__chip';
    chip.textContent = label;
    root.append(chip);
  }
}
