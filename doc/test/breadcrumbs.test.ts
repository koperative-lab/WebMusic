import {describe, expect, it} from 'vitest';
import {UI_OBJECT_FAMILIES} from '../shared/ui-presenter-catalog';
import {getBreadcrumbs, type Breadcrumb} from '../src/site/breadcrumbs';
import {navigationTree} from '../src/site/navigation';
import {sitePages} from './site-pages';

const pages = sitePages();
const tree = navigationTree(pages);
const crumbs = (pathname: string, title: string, base = '/'): Breadcrumb[] => getBreadcrumbs({pathname, base, title, tree});
/** The same as one line, `Label /route/ > … > Current`. */
const way = (...args: Parameters<typeof crumbs>): string => crumbs(...args).map(({label, href}) => href ? `${label} ${href}` : label).join(' > ');

describe('documentation breadcrumbs', () => {
  it.each([
    ['/score/element/analyze/score-chord/', '<score-chord>', 'Score /score/ > Components /score/element/ > Analyze /score/element/#analyze'],
    ['/audio/element/view/audio-live/', '<audio-live>', 'Audio /audio/ > Components /audio/element/ > View /audio/element/#view'],
    // The function a class is listed under is a heading, not a step.
    ['/score/headless/play/rack/', 'Rack', 'Score /score/ > Headless /score/headless/ > Play /score/headless/#play'],
    ['/audio/headless/analyze/audio-meter/', 'AudioMeterController', 'Audio /audio/ > Headless /audio/headless/ > Analyze /audio/headless/#analyze'],
    ['/score/api/play/', '@webmusic/score/play', 'Score /score/ > API /score/api/'],
    ['/bridge/headless/score-audio-session/', 'createScoreAudioSession', 'Bridge /bridge/ > Headless /bridge/headless/'],
    ['/bridge/api/component/element/', '@webmusic/bridge/component/element', 'Bridge /bridge/ > API /bridge/api/'],
    ['/kernel/headless/param-handle/', 'ParamHandle', 'Kernel /kernel/ > Headless /kernel/headless/ > Graphs /kernel/headless/#graphs'],
    ['/kernel/api/filter/', '@webmusic/kernel/filter', 'Kernel /kernel/ > API /kernel/api/ > Building blocks /kernel/api/#building-blocks'],
    // Guides and Objects have no page of their own.
    ['/bridge/composition/', 'Playback composition', 'Bridge /bridge/'],
    ['/kernel/blocks/', 'Build a sound', 'Kernel /kernel/'],
    ['/agent-toolkit/skills/', 'Skills', 'Agent Toolkit /agent-toolkit/'],
    ...UI_OBJECT_FAMILIES.map((family) => [`/uikit/${family.slug}/`, family.label, 'UI Kit /uikit/']),
  ])('leads to %s through its section, part and group', (pathname, title, parents) => {
    expect(way(pathname!, title!)).toBe(`WebMusic / > ${parents} > ${title}`);
  });

  it.each([
    ['/score/', 'Score', 'Score'], ['/audio/', 'Audio', 'Audio'], ['/bridge/', 'Bridge', 'Bridge'],
    ['/uikit/', 'UI Kit', 'UI Kit'], ['/kernel/', 'Kernel', 'Kernel'], ['/agent-toolkit/', 'Agent Toolkit', 'Agent Toolkit'],
    ['/score/element/', 'Score Components', 'Score /score/ > Components'], ['/audio/headless/', 'Audio Headless', 'Audio /audio/ > Headless'],
    ['/bridge/headless/', 'Headless', 'Bridge /bridge/ > Headless'], ['/kernel/headless', 'Headless', 'Kernel /kernel/ > Headless'],
    ['/score/api/', '@webmusic/score', 'Score /score/ > API'], ['/uikit/api/', '@webmusic/ui', 'UI Kit /uikit/ > API'],
    ['/kernel/api/', '@webmusic/kernel', 'Kernel /kernel/ > API'], ['/bridge/api/', '@webmusic/bridge', 'Bridge /bridge/ > API'],
  ])('names the page %s by its place, once', (pathname, title, line) => {
    expect(way(pathname, title)).toBe(`WebMusic / > ${line}`);
  });

  it('adds the deployment base to every link once, and reads a path with or without it', () => {
    const line = 'WebMusic /WebMusic/ > Kernel /WebMusic/kernel/ > Headless /WebMusic/kernel/headless/ > Graphs /WebMusic/kernel/headless/#graphs > ParamHandle';
    expect(way('/WebMusic/kernel/headless/param-handle/?demo=1#details', 'ParamHandle', '/WebMusic/')).toBe(line);
    expect(way('/WebMusic/kernel/headless/param-handle', 'ParamHandle', '/WebMusic')).toBe(line);
    // A path that only starts with the same letters is not under the base.
    expect(way('/WebMusical/kernel/', 'Page not found', '/WebMusic/')).toBe('WebMusic /WebMusic/ > Page not found');
  });

  it.each(['/', '/introduction', '/introduction/', '/introduction?reset-cache=1'])('treats %s as the homepage', (route) => {
    for (const base of ['/', '/WebMusic/']) {
      expect(crumbs((base === '/' ? '' : base.slice(0, -1)) + route, 'Introduction', base)).toEqual([{label: 'WebMusic'}]);
    }
    expect(crumbs('/WebMusic', 'Introduction', '/WebMusic/')).toEqual([{label: 'WebMusic'}]);
  });

  it('uses the page title on a start page and does not invent hierarchy for a route that is not listed', () => {
    expect(way('/quick-start', 'Quick Start')).toBe('WebMusic / > Quick Start');
    expect(way('/headless/', 'Find by task')).toBe('WebMusic / > Find by task');
    for (const route of ['/404/', '/score/not-a-page/', '/uikit/no-such-category/', '/bridge/missing/']) {
      expect(way(route, 'Page not found')).toBe('WebMusic / > Page not found');
    }
  });

  it('gives every page a way that starts at its section and ends without a link', () => {
    for (const {id, title} of pages.filter((page) => page.id !== 'index')) {
      const items = crumbs(`/${id}/`, title);
      expect(items.at(-1)!.href).toBeUndefined();
      expect(items.slice(0, -1).every((item) => item.href)).toBe(true);
      const section = `/${id.split('/')[0]}/`;
      if (id.includes('/')) expect(items[1]?.href).toBe(section);
    }
  });
});
