import {createControlGlyph} from '@webmusic/ui/controls';

/**
 * Historic standalone icon helper retained for source compatibility: the play
 * or pause glyph the players' play toggle draws (DEC-125), sized by
 * `--webscore-play-icon-size`.
 *
 * @deprecated The players draw the play toggle's own glyph (DEC-115); a
 * custom control uses a toggle with `glyph: 'play'` from
 * `@webmusic/ui/controls`, or `createControlGlyph` for the glyph alone.
 */
export function createPlayerIcon(state: 'play' | 'pause'): SVGSVGElement {
  const svg = createControlGlyph(document, state === 'pause' ? 'pause' : 'play');
  svg.setAttribute('class', 'webscore-play-preset__icon');
  svg.setAttribute('width', 'var(--webscore-play-icon-size, 1.25rem)');
  svg.setAttribute('height', 'var(--webscore-play-icon-size, 1.25rem)');
  return svg;
}
