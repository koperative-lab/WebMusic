import {describe, expect, it} from 'vitest';
import {registerStretchWorklet} from '../../src/play/core/stretch-worklet';

// An audio context's own registry: a name is taken for good.
function fakeScope() {
  const registered = new Map<string, unknown>();
  const scope = {
    sampleRate: 48000, currentFrame: 0,
    AudioWorkletProcessor: class {port = {} as MessagePort;},
    registerProcessor(name: string, processor: unknown) {
      if (registered.has(name)) throw new Error(`already registered: ${name}`);
      registered.set(name, processor);
    },
  };
  return {scope, registered};
}

describe('stretch worklet', () => {
  it('registers its processor once in a context that two copies of the package share', () => {
    const {scope, registered} = fakeScope();
    registerStretchWorklet(scope);
    const [[name, first]] = registered;
    // A page and a component it hosts each carry the package.
    expect(() => registerStretchWorklet(scope)).not.toThrow();
    expect([...registered]).toEqual([[name, first]]);
    const other = fakeScope();
    registerStretchWorklet(other.scope);
    expect([...other.registered.keys()]).toEqual([name]);
  });
});
