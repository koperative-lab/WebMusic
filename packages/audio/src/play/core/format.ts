// Pure (DOM-free) helpers shared by the transport elements, split out so they
// are unit-testable without evaluating a custom-element class.

// Transport time as text is Kernel's (DEC-174): both families' Play APIs
// export the one `formatTime`.
export {formatTime} from '@webmusic/kernel/transport';

/** Parse a `loop` attribute: `""`/`"true"` ⇒ whole-clip loop; `"a-b"` ⇒ A–B window. */
export function parseLoopAttr(raw: string | null): boolean | {start: number; end: number} {
  if (raw == null) return false;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'true' || trimmed === 'loop') return true;
  if (trimmed === 'false') return false;
  // A number is written so that its digits can be read in one way only: in several, a long row of them takes minutes.
  const match = trimmed.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))\s*[-:,]\s*(-?(?:\d+(?:\.\d+)?|\.\d+))$/);
  if (match) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) return {start, end};
  }
  return false;
}
