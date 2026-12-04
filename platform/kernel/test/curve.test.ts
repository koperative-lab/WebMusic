// A drawn curve (DEC-105): the pure shape, and the module that holds one.
import {afterEach, describe, expect, it} from 'vitest';
import {Curve} from '../src/message';
import {
  CURVE_MOST_POINTS, DEFAULT_CURVE, MODULE_CONTROL, ModuleAudioEnvironment, ModuleContext, ModuleProjectRuntime, ProjectPluginRegistry, checkModuleConformance, createStructurePlugins,
  curveBend, curveFromList, curveToList, curveValueAt, normalizeCurve, parseMessage, parseModuleProject, sampleCurve, type Message,
} from '../src/module';
import {createMessagePlugins} from '../src/message';
import {FakeContext} from './processor-fakes';

const disposables: {dispose(): void}[] = [];
afterEach(() => { for (const item of disposables.splice(0)) item.dispose(); });
const make = (options: ConstructorParameters<typeof Curve>[0] = {}) => { const curve = new Curve(options); disposables.push(curve); return curve; };
const lists = (curve: Curve) => { const sent: number[][] = []; curve.outputs.curve.subscribe((value: Message) => sent.push(value.atoms.map(atom => atom.value as number))); return sent; };

describe('a curve as data (DEC-105)', () => {
  it('keeps points in order on the unit square, with its ends at the ends', () => {
    expect(normalizeCurve([{x: 0.8, y: 2}, {x: 0.2, y: -1, bend: 4}, {x: 0.5, y: 0.5, bend: 0}])).toEqual([{x: 0, y: 0, bend: 1}, {x: 0.5, y: 0.5}, {x: 1, y: 1}]);
    // Two points at one place are a step, in the order they came.
    expect(normalizeCurve([{x: 0, y: 0}, {x: 0.5, y: 0}, {x: 0.5, y: 1}, {x: 1, y: 1}]).map(point => [point.x, point.y])).toEqual([[0, 0], [0.5, 0], [0.5, 1], [1, 1]]);
    // Nothing, or one point, is a level line.
    expect([normalizeCurve(undefined), normalizeCurve([{x: 0.3, y: 0.4}])]).toEqual([[{x: 0, y: 0}, {x: 1, y: 0}], [{x: 0, y: 0.4}, {x: 1, y: 0.4}]]);
    expect(normalizeCurve(Array.from({length: 200}, (_, index) => ({x: index / 199, y: 0.5})))).toHaveLength(CURVE_MOST_POINTS);
    expect(Object.isFrozen(normalizeCurve([{x: 0, y: 0}, {x: 1, y: 1}])[0])).toBe(true);
  });

  it('reads a level anywhere along it: straight, bent either way, and across a step', () => {
    const ramp = normalizeCurve([{x: 0, y: 0}, {x: 1, y: 1}]);
    expect([curveValueAt(ramp, 0), curveValueAt(ramp, 0.25), curveValueAt(ramp, 1), curveValueAt(ramp, 2), curveValueAt(ramp, Number.NaN)]).toEqual([0, 0.25, 1, 1, 0]);
    expect(curveValueAt(DEFAULT_CURVE, 0.75)).toBeCloseTo(0.5);
    // A bend above zero stays near where it starts and turns late; below zero it turns early.
    const late = normalizeCurve([{x: 0, y: 0, bend: 1}, {x: 1, y: 1}]), early = normalizeCurve([{x: 0, y: 0, bend: -1}, {x: 1, y: 1}]);
    expect(curveValueAt(late, 0.5)).toBeLessThan(0.1);
    expect(curveValueAt(early, 0.5)).toBeGreaterThan(0.9);
    expect([curveBend(0, 0.7), curveBend(1, 0.7), curveBend(0.5, 0)]).toEqual([0, 1, 0.5]);
    const step = normalizeCurve([{x: 0, y: 0.2}, {x: 0.5, y: 0.2}, {x: 0.5, y: 0.9}, {x: 1, y: 0.9}]);
    expect([curveValueAt(step, 0.49), curveValueAt(step, 0.5), curveValueAt(step, 0.51)]).toEqual([0.2, 0.9, 0.9]);
  });

  it('samples a line with both ends, and a cycle without its last', () => {
    const ramp = normalizeCurve([{x: 0, y: 0}, {x: 1, y: 1}]);
    expect(sampleCurve(ramp, 5)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(sampleCurve(ramp, 4, true)).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it('goes to a list of numbers and back, and refuses a list that is no curve', () => {
    const curve = normalizeCurve([{x: 0, y: 0.1, bend: 0.5}, {x: 0.4, y: 1}, {x: 1, y: 0}]);
    expect(curveToList(curve)).toEqual([0, 0.1, 0.5, 0.4, 1, 0, 1, 0, 0]);
    expect(curveFromList(curveToList(curve))).toEqual(curve);
    for (const bad of [[], [0, 0, 0], [0, 0, 0, 1, 1], [0, 0, 0, 1, Number.NaN, 0], [0, 0, 0, 1, '1', 0]]) expect(curveFromList(bad)).toBeUndefined();
  });
});

describe('Curve, the module that holds one (DEC-105)', () => {
  it('holds a rise and a fall until it is given points, and saves what it holds', () => {
    const curve = make();
    expect([Curve.type, curve.kind, curve.points]).toEqual(['webmusic.curve', 'curve', DEFAULT_CURVE]);
    expect(curve.snapshot()).toEqual({points: [{x: 0, y: 0, bend: 0}, {x: 0.5, y: 1, bend: 0}, {x: 1, y: 0, bend: 0}], most: 64});
    expect(curve.exportOptions()).toEqual({points: [[0, 0], [0.5, 1], [1, 0]]});
    const saved = make({points: [[0, 1, -0.5], [0.25, 0.123456], [1, 0]]});
    expect(saved.exportOptions()).toEqual({points: [[0, 1, -0.5], [0.25, 0.1235], [1, 0]]});
    expect(make(saved.exportOptions() as never).points).toEqual(normalizeCurve([{x: 0, y: 1, bend: -0.5}, {x: 0.25, y: 0.1235}, {x: 1, y: 0}]));
    expect(saved.valueAt(0.25)).toBeCloseTo(0.123456);
    expect(() => make({points: [[0, 0], ['a' as never, 1]]})).toThrow('points are [x, y]');
    expect(curve.capabilities.get(MODULE_CONTROL)!.kind).toBe('curve');
  });

  it('takes a list, sends it on, and keeps it silently after set', () => {
    const curve = make(), sent = lists(curve);
    curve.inputs.curve.receive(parseMessage('0 0 0 0.25 1 0.5 1 0.5 0'));
    expect(curve.points).toEqual([{x: 0, y: 0}, {x: 0.25, y: 1, bend: 0.5}, {x: 1, y: 0.5}]);
    expect(sent).toEqual([[0, 0, 0, 0.25, 1, 0.5, 1, 0.5, 0]]);
    curve.inputs.curve.receive(parseMessage('set 0 1 0 1 0 0'));
    expect([curve.points.length, sent.length]).toEqual([2, 1]);
    curve.inputs.curve.receive(parseMessage('bang'));
    expect(sent[1]).toEqual([0, 1, 0, 1, 0, 0]);
    // A list that is no curve changes nothing.
    curve.inputs.curve.receive(parseMessage('0 1 0 1'));
    expect([curve.points.length, sent.length]).toEqual([2, 2]);
  });

  it('moves, bends, adds and removes one point, keeping the ends and the order', () => {
    const curve = make(), sent = lists(curve);
    const send = (text: string) => curve.inputs.curve.receive(parseMessage(text));
    send('add 0.25 0.5');
    expect(curve.points.map(point => point.x)).toEqual([0, 0.25, 0.5, 1]);
    // A point stays between its neighbours, and an end stays at its end.
    send('point 1 0.9 0.8');
    send('point 0 0.4 0.3');
    expect(curve.points.map(point => [point.x, point.y])).toEqual([[0, 0.3], [0.5, 0.8], [0.5, 1], [1, 0]]);
    send('bend 0 -0.5');
    expect(curve.points[0]).toEqual({x: 0, y: 0.3, bend: -0.5});
    send('remove 1');
    send('remove 0');
    send('remove 9');
    expect(curve.points.map(point => point.x)).toEqual([0, 0.5, 1]);
    expect(sent).toHaveLength(5);
    for (let index = 0; index < 80; index++) send(`add ${index / 100} 0.5`);
    expect(curve.points).toHaveLength(CURVE_MOST_POINTS);
  });

  it('passes module conformance and is restored by a project', async () => {
    const report = await checkModuleConformance(() => { const module = new Curve({id: 'm'}); return {module, dispose: () => module.dispose()}; }, {expectedId: 'm'});
    expect(report.failures).toEqual([]);
    const plugins = new ProjectPluginRegistry();
    for (const plugin of [...createStructurePlugins(), ...createMessagePlugins()]) plugins.register(plugin);
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: new FakeContext() as unknown as BaseAudioContext}), plugins});
    disposables.push(runtime);
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'drawn', contexts: [{id: 'root'}],
      modules: [{id: 'shape', contextId: 'root', plugin: {id: 'webmusic.curve', version: '1.0.0'}, config: {points: [[0, 0.5], [0.3, 1, 0.25], [1, 0.5]]}}]}));
    expect(runtime.snapshot().unresolved).toEqual([]);
    expect(runtime.exportProject().modules[0]!.config).toEqual({points: [[0, 0.5], [0.3, 1, 0.25], [1, 0.5]]});
    void ModuleContext;
  });
});
