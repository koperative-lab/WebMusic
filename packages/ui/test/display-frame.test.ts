// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  DISPLAY_FRAME_LEAST,
  DISPLAY_ROLES,
  defaultDisplayPalette,
  displayFrameStyle,
  displayFrameStyleContract,
  mountDisplayFrame,
  parseDisplayColor,
} from '../src/stage';
import {colorSchemeListeners} from '../../../test/color-scheme';
import {readTokenChain} from '../../../test/style-contract';

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function host(): {element: HTMLElement; root: ShadowRoot} {
  const element = document.createElement('div');
  document.body.append(element);
  return {element, root: element.attachShadow({mode: 'open'})};
}

describe('the display frame (DEC-168)', () => {
  it('builds one frame with its probe, named after the tag it is given', () => {
    const {root} = host();
    const handle = mountDisplayFrame(root, {tag: 'score-chord'});
    expect(handle.frame.getAttribute('part')).toBe('frame score-chord-frame');
    expect(handle.probe.getAttribute('part')).toBe('score-chord-palette');
    expect(handle.probe.getAttribute('aria-hidden')).toBe('true');
    expect(handle.probe.parentElement).toBe(handle.frame);
    expect(root.querySelectorAll('style')).toHaveLength(1);
    handle.destroy();
    expect(root.childNodes).toHaveLength(0);
  });

  it('reads the same tokens under every tag, each in the chain its contract declares', () => {
    for (const tag of ['score-chord', 'audio-meter', 'audio-level']) {
      const css = displayFrameStyle({tag});
      const contract = displayFrameStyleContract({tag});
      const suffixes = contract.tokens.filter((token) => token.name.startsWith(`--wm-${tag}-`)).map((token) => token.name.slice(`--wm-${tag}-`.length));
      expect(suffixes).toEqual(['height', 'min-height', 'background', 'border', 'padding', 'radius', ...DISPLAY_ROLES]);
      for (const token of contract.tokens) {
        if (!css.includes(token.name)) continue;
        const chain = readTokenChain(css, token.name);
        expect(chain, `${tag} ${token.name}`).toBeDefined();
        expect(chain!.via, `${tag} ${token.name}`).toEqual(token.via);
        expect(chain!.fallback, `${tag} ${token.name}`).toBe(token.fallback);
      }
      // None of the tag's tokens is declared, so a page's value always reaches it; only the inner stage's are set.
      expect(css).not.toMatch(new RegExp(`--wm-${tag}-[a-z-]+:`));
      expect(css.match(/--wm-[a-z-]+(?=:)/g)?.every((name) => name.startsWith('--wm-stage-'))).toBe(true);
      expect(css).not.toMatch(/--wm-analysis-|--wm-meter-|--wameter-|-surface-(?:background|border|padding|radius)[,)]/);
      expect(contract.attributes).toEqual(['theme', 'size', 'width', 'height']);
      expect(contract.parts.map((part) => part.name)).toEqual([`${tag}-frame`, `${tag}-palette`, `${tag}-stage`]);
    }
  });

  it('follows the width at the display\'s aspect between its floor and the size cap, or takes a fixed height', () => {
    const {root} = host();
    const {frame, setBox} = mountDisplayFrame(root, {tag: 'audio-meter'});
    setBox({aspect: 2.6, size: 'md'});
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('2.6');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-md, 144px)');
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('');
    setBox({aspect: 1.6, size: 'lg', minHeight: 180});
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-lg, 216px)');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('180px');
    setBox({aspect: 1.6, size: 'sm'});
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('var(--wm-surface-sm, 72px)');
    // A fixed height is the frame's however small: the floor gives way (DEC-099).
    setBox({aspect: 1.6, size: 'lg', height: '32px', minHeight: 180});
    expect(frame.style.getPropertyValue('--wui-display-height')).toBe('32px');
    expect(frame.style.getPropertyValue('--wui-display-max-height')).toBe('32px');
    expect(frame.style.getPropertyValue('--wui-display-min-height')).toBe('0px');
    setBox({aspect: Number.NaN, size: 'md'});
    expect(frame.style.getPropertyValue('--wui-display-aspect')).toBe('3');
    // The drawing fills a row of the frame: Safari takes a height of 100% from the aspect ratio alone, past the cap and the padding.
    expect(displayFrameStyle({tag: 'audio-meter'})).toContain('display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);');
  });

  it('gives its default vertical padding to the drawing where the frame is small, whatever made it so', () => {
    const watchers = new Map<Element, () => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(readonly resized: () => void) {}
      observe(element: Element) { watchers.set(element, this.resized); }
      disconnect() { watchers.clear(); }
    });
    const {frame, setBox, destroy} = mountDisplayFrame(host().root, {tag: 'audio-meter'});
    const height = vi.spyOn(frame, 'offsetHeight', 'get');
    const paddingAt = (pixels: number, told: () => void) => {
      height.mockReturnValue(pixels);
      told();
      return frame.style.getPropertyValue('--wui-display-padding');
    };
    // At once where the box is set, for what is measured or drawn before the browser tells of a new size.
    expect(paddingAt(40, () => setBox({aspect: 3, size: 'md', height: '100%'}))).toBe('min(4px,.6rem) .6rem');
    expect([DISPLAY_FRAME_LEAST, 40, 144].map((pixels) => paddingAt(pixels, watchers.get(frame)!)))
      .toEqual(['min(0px,.6rem) .6rem', 'min(4px,.6rem) .6rem', 'min(56px,.6rem) .6rem']);
    // A padding of the page's own wins.
    expect(displayFrameStyle({tag: 'audio-meter'})).toContain(
      'padding:var(--wm-audio-meter-padding,var(--wm-component-padding,var(--wui-display-padding,.6rem)))');
    expect(DISPLAY_FRAME_LEAST).toBe(32);
    destroy();
    expect(watchers.size).toBe(0);
  });

  it('writes a width on its host and removes only the width it wrote', () => {
    const {element, root} = host();
    element.style.width = '400px';
    const handle = mountDisplayFrame(root, {tag: 'audio-level'});
    handle.setBox({aspect: 3, size: 'md'});
    expect(element.style.width).toBe('400px');
    handle.setBox({aspect: 3, size: 'md', width: '240px'});
    expect(element.style.width).toBe('240px');
    handle.setBox({aspect: 3, size: 'md'});
    expect(element.style.width).toBe('');
    element.style.width = '300px';
    handle.setBox({aspect: 3, size: 'md'});
    expect(element.style.width).toBe('300px');
    handle.setBox({aspect: 3, size: 'md', width: '200px'});
    handle.destroy();
    expect(element.style.width).toBe('');
  });

  it('reads each role from its probe property, keeps it for half a second, and reads again when told', () => {
    const {root} = host();
    const handle = mountDisplayFrame(root, {tag: 'score-scale'});
    expect(handle.palette(0, 'mono')).toEqual(defaultDisplayPalette('mono'));
    handle.probe.style.color = 'rgb(1, 2, 3)';
    handle.probe.style.setProperty('border-left-color', '#ff0000');
    handle.probe.style.setProperty('caret-color', 'transparent');
    handle.frame.style.backgroundColor = 'rgb(10, 20, 30)';
    expect(handle.palette(100, 'mono').foreground).toEqual([17, 17, 17]);
    handle.invalidatePalette();
    const palette = handle.palette(200, 'color');
    expect(palette.theme).toBe('color');
    expect(palette.foreground).toEqual([1, 2, 3]);
    expect(palette.danger).toEqual([255, 0, 0]);
    // A colour that paints nothing keeps the default.
    expect(palette.muted).toEqual([119, 119, 119]);
    expect(palette.background).toEqual([10, 20, 30]);
    handle.probe.style.color = 'rgb(9, 9, 9)';
    expect(handle.palette(600, 'color').foreground).toEqual([1, 2, 3]);
    expect(handle.palette(701, 'color').foreground).toEqual([9, 9, 9]);
    // A new theme is read at once.
    expect(handle.palette(702, 'mono').theme).toBe('mono');
  });

  /** Frames come when a test asks for one. */
  const frames = () => vi.useFakeTimers({toFake: ['requestAnimationFrame', 'cancelAnimationFrame']});

  it('says while it is watched that what the canvas is drawn with has changed, and reads the palette again', () => {
    frames();
    const observers: Array<{notify: () => void; watched: Element[]}> = [];
    vi.stubGlobal('ResizeObserver', class {
      watched: Element[] = [];
      constructor(readonly notify: () => void) { observers.push(this); }
      observe(element: Element) { this.watched.push(element); }
      disconnect() { this.watched = []; }
    });
    const {root} = host(), drawn: number[][] = [];
    const handle = mountDisplayFrame(root, {tag: 'score-scale'});
    handle.probe.style.color = 'rgb(1, 2, 3)';
    handle.palette(100, 'mono');
    // What changed while nobody watched is read when somebody does.
    handle.probe.style.color = 'rgb(2, 3, 4)';
    const release = handle.watch(() => { drawn.push([...handle.palette(100, 'mono').foreground]); });
    expect(handle.palette(100, 'mono').foreground).toEqual([2, 3, 4]);
    // A colour starts a transition on the probe, which is told of before the callbacks of the frame that shows it.
    handle.probe.style.color = 'rgb(4, 5, 6)';
    handle.probe.dispatchEvent(new Event('transitionrun', {bubbles: true}));
    vi.advanceTimersToNextFrame();
    expect(drawn).toEqual([[4, 5, 6]]);
    // A font that has arrived gives the words in it another size.
    // Beside the one that measures the frame, one watches the probe's words.
    const letters = observers.find(each => each.watched.includes(handle.probe))!;
    expect(letters.watched).toEqual([handle.probe]);
    handle.probe.style.color = 'rgb(7, 8, 9)';
    letters.notify();
    expect(drawn).toEqual([[4, 5, 6], [7, 8, 9]]);
    release();
    handle.probe.dispatchEvent(new Event('transitionrun'));
    vi.advanceTimersToNextFrame();
    expect([drawn.length, letters.watched]).toEqual([2, []]);
  });

  it('is drawn again once for all that changes in a frame', () => {
    frames();
    const schemes = colorSchemeListeners(), changed = vi.fn();
    const handle = mountDisplayFrame(host().root, {tag: 'score-scale'}), release = handle.watch(changed);
    const dark = () => { for (const listener of schemes) listener(); for (const _ of DISPLAY_ROLES) handle.probe.dispatchEvent(new Event('transitionrun', {bubbles: true})); };
    dark();
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    expect(changed).toHaveBeenCalledTimes(1);
    dark();
    vi.advanceTimersToNextFrame();
    expect(changed).toHaveBeenCalledTimes(2);
    // One that is let go before its frame comes draws nothing in it.
    dark();
    release();
    vi.advanceTimersToNextFrame();
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('watches every colour the palette holds', () => {
    const probe = /:where\(\.palette\)\{([^}]*)\}/.exec(displayFrameStyle({tag: 'score-scale'}))![1]!;
    const written = [...probe.matchAll(/([a-z-]*color):/g)].map(match => match[1]!).sort();
    expect(/transition:([^;]*)/.exec(probe)![1]!.split(',').map(each => each.split(' ')[0]).sort()).toEqual(written);
    expect(written).toHaveLength(DISPLAY_ROLES.length + 1);
  });

  it('hears of a change of the system\'s colour scheme by itself, only while it is watched', () => {
    frames();
    const schemes = colorSchemeListeners(), changed = vi.fn();
    const handle = mountDisplayFrame(host().root, {tag: 'score-scale'});
    // The page would keep the frame, and the Element round it, as long as it is open.
    expect(schemes.size).toBe(0);
    const release = handle.watch(changed);
    for (const listener of schemes) listener();
    vi.advanceTimersToNextFrame();
    expect(changed).toHaveBeenCalledTimes(1);
    release();
    expect(schemes.size).toBe(0);
    handle.watch(changed);
    handle.watch(() => {});
    expect(schemes.size).toBe(2);
    handle.destroy();
    expect(schemes.size).toBe(0);
  });

  it('parses the colours a computed style gives', () => {
    expect(parseDisplayColor('rgb(1, 2, 3)')).toEqual({rgb: [1, 2, 3], alpha: 1});
    expect(parseDisplayColor('rgba(1 2 3 / 50%)')).toEqual({rgb: [1, 2, 3], alpha: 0.5});
    expect(parseDisplayColor('#0f08')).toEqual({rgb: [0, 255, 0], alpha: 136 / 255});
    expect(parseDisplayColor('#12345')).toBeUndefined();
    expect(parseDisplayColor('var(--wm-foreground)')).toBeUndefined();
    expect(parseDisplayColor(undefined)).toBeUndefined();
  });
});
