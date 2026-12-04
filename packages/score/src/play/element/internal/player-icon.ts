import {createTransportIcon} from '@webmusic/ui/transport';

/**
 * Historic standalone icon helper retained for source compatibility: a
 * filled play triangle or pause bars sized by `--webscore-play-icon-size`.
 *
 * @deprecated The players draw the play toggle's own glyph (DEC-112); a
 * custom control uses a toggle with `glyph: 'play'` from
 * `@webmusic/ui/controls`. This helper leaves with `@webmusic/ui/transport`.
 */
export function createPlayerIcon(state: 'play' | 'pause'): SVGSVGElement {
  const svg = createTransportIcon(document, state === 'pause');
  svg.setAttribute('class', 'webscore-play-preset__icon');
  svg.setAttribute('width', 'var(--webscore-play-icon-size, 1.25rem)');
  svg.setAttribute('height', 'var(--webscore-play-icon-size, 1.25rem)');
  return svg;
}
