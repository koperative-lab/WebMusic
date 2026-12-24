// The packages' own Components inside the boxes of a graph (DEC-078,
// DEC-081): one Element per box, made, configured, bound and fitted from its
// component's manifest. Studio and exported components do it the same way;
// nothing here branches on which component it is.
//
// Ownership: the caller owns the element and the release function returned
// by a bind call. Analysers, note ports, upstream modules, buffers and the
// module context lent to a player or desk are borrowed from the runtime; an
// element never disposes them. The bind call owns the context provider on the
// box and the channel leases it takes from the Element's module.
//
// A component's published parameters (DEC-100) are handles of its box's
// module, borrowed from the slot: the bind call writes each value to the
// attribute or the parameter of the Element's module that the manifest names,
// and takes back a value the Element's own tools write there.

import {clipFromAudioBuffer} from '@webmusic/audio/io';
import type {SharedBuffers} from '@webmusic/audio/play/headless';
import {defineAudioClipElement} from '@webmusic/audio/view/element';
import {createAudioClipEditor, type AudioClipEditor} from '@webmusic/audio/view/headless';
import {renderAudioDocument} from '@webmusic/audio/play';
import type {AudioClip} from '@webmusic/audio';
import {computeSpectrogram} from '@webmusic/audio/analyze';
import {chordMessage} from './measures';
import {elementFitOf, fitElementHeight, notifyModuleContext, observeElementModule, provideModuleContext} from '@webmusic/kernel/element';
import type {AudioOutputPort, ConnectionLease, ModuleHandle, NoteEvent, NoteOutputPort, ParamHandle, ProjectJsonObject} from '@webmusic/kernel/module';
import {parameterValue, publishedParameterStart, type ComponentManifest} from './manifest';
import {componentSettings} from './presentation';
import type {ComponentSettings} from './settings';
import {OFFICIAL_ELEMENT_TAGS, defineManifestElement} from './registry';
import type {SurfaceSlot} from './surfaces';

type ClipElement = HTMLElement & {editor: AudioClipEditor | undefined; editable: boolean};
/** A module that takes channels: a Rack, or a desk's module (DEC-084). */
type Admitting = ModuleHandle & {admit(module: ModuleHandle, port: AudioOutputPort): ConnectionLease};
type Bound = HTMLElement & {analyser?: AnalyserNode; inputModule?: ModuleHandle | null; module?: ModuleHandle; editor?: unknown} & Record<string, unknown>;
/** An explicit link to no player: a companion bound to it waits, and never plays by itself. */
const UNLINKED = Object.freeze({player: undefined});
// An Element announces a new `module` with either event: a new module, or a new scope that makes one.
// An Element's `module` is followed through Kernel's observeElementModule (DEC-094), which hears both events an
// Element announces a new module with and reports only a change of identity.
const listen = (element: HTMLElement, listener: () => void): (() => void) => observeElementModule(element, () => listener());
const admitting = (module: ModuleHandle | undefined): module is Admitting => typeof (module as Partial<Admitting> | undefined)?.admit === 'function';


/**
 * Register the Element a tag names when it is one of the packages'. Any other
 * tag is its host's to define (DEC-174): a manifest a host adds names its own
 * custom element, which may be defined later — an Element made before then is
 * upgraded.
 */
const defineKnown = (manifest: {readonly tag: string}): void => {
  if (OFFICIAL_ELEMENT_TAGS.includes(manifest.tag)) defineManifestElement(manifest);
};

/**
 * A component's Element, configured from its module's config. The packages'
 * Elements are registered first; a host's own tag is created as it is.
 */
export function createComponentElement(manifest: ComponentManifest, config: ProjectJsonObject, document: Document = globalThis.document): HTMLElement {
  defineKnown(manifest);
  const element = document.createElement(manifest.tag);
  for (const [name, value] of Object.entries(manifest.attributes ?? {})) element.setAttribute(name, value);
  configureComponentElement(element, manifest, config);
  const container = manifest.container;
  if (!container) return element;
  // A declaration works inside its owner: the box holds the owner, and the owner holds the declaration.
  defineKnown(container);
  const outer = document.createElement(container.tag);
  for (const [name, value] of Object.entries(container.attributes ?? {})) outer.setAttribute(name, value);
  outer.append(element);
  return outer;
}

/** The Element a manifest describes, inside the one a host placed: itself, or the declaration inside its container. */
export function componentTarget(element: HTMLElement, manifest: ComponentManifest): HTMLElement {
  // A page may hold the declaration in a container at a tag of its own, so the declaration is what is known by its tag.
  return manifest.container && element.localName !== manifest.tag
    ? element.querySelector<HTMLElement>(`:scope > ${manifest.tag}`) ?? element : element;
}

/** The settings last applied to each Element, so a removed one gives its attribute or property back. */
const applied = new WeakMap<HTMLElement, ComponentSettings>();
/** The attributes a published parameter writes on an Element (DEC-100), with the value it last wrote: a box argument for one waits. */
const driven = new WeakMap<HTMLElement, Map<string, string>>();
/** What a fit writes on an Element while its box is resized: a setting for it waits until the fit lets go. */
const held = new WeakMap<HTMLElement, {readonly attribute?: string; readonly property?: string}>();
/** The attributes a note input writes on an Element while its notes are what the Element follows (DEC-107): a setting for one waits. */
const noted = new WeakMap<HTMLElement, Readonly<Record<string, string>>>();

/**
 * Give an Element the attributes of the note input it follows, or with none
 * give each back: to its setting, then to the manifest's own, then to nothing.
 */
function followNotes(element: HTMLElement, manifest: ComponentManifest, attributes: Readonly<Record<string, string>> | undefined): void {
  const before = noted.get(element);
  if (before === attributes) return;
  if (attributes) noted.set(element, attributes); else noted.delete(element);
  for (const name of Object.keys(before ?? {})) {
    if (attributes && name in attributes) continue;
    const own = applied.get(element)?.attributes[name] ?? manifest.attributes?.[name];
    if (own === undefined) element.removeAttribute(name); else element.setAttribute(name, own);
  }
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
}

/**
 * Apply a config to a component's Element in place: its settings (DEC-085),
 * each attribute over the manifest's own and each custom property on the
 * Element, then each parameter to its attribute. A setting that is gone gives
 * the attribute back to the manifest, or removes it. An attribute marked as a
 * published parameter (DEC-100) is given the value the parameter starts with,
 * and keeps the parameter's own once the Element is bound.
 */
export function configureComponentElement(placed: HTMLElement, manifest: ComponentManifest, config: ProjectJsonObject): void {
  const element = componentTarget(placed, manifest);
  const settings = componentSettings(manifest, config, element.ownerDocument.defaultView?.customElements);
  const before = applied.get(element);
  const hold = held.get(element);
  // An attribute the notes it follows hold (DEC-107) is theirs until they let go, which gives it back to its setting.
  const followed = noted.get(element) ?? {};
  for (const name of Object.keys(before?.attributes ?? {})) {
    if (name in settings.attributes || name === hold?.attribute || name in followed) continue;
    const own = manifest.attributes?.[name];
    if (own === undefined) element.removeAttribute(name); else element.setAttribute(name, own);
  }
  for (const [name, value] of Object.entries(settings.attributes)) {
    if (name !== hold?.attribute && !(name in followed) && element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  for (const name of Object.keys(before?.style ?? {})) {
    if (!(name in settings.style) && name !== hold?.property) element.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(settings.style)) {
    if (name !== hold?.property && element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
  }
  applied.set(element, settings);
  const marked = new Set((manifest.params ?? []).flatMap(parameter => parameter.attribute === undefined ? [] : [parameter.attribute]));
  for (const parameter of manifest.parameters) {
    if (!parameter.attribute || marked.has(parameter.attribute)) continue;
    const value = String(parameterValue(parameter, config));
    if (element.getAttribute(parameter.attribute) !== value) element.setAttribute(parameter.attribute, value);
  }
  // A marked attribute (DEC-100) holds its parameter's value once the Element is bound, and until then the value the
  // parameter starts with, so an Element that is only created shows what its box will hold.
  for (const parameter of manifest.params ?? []) {
    if (parameter.attribute === undefined) continue;
    const value = driven.get(element)?.get(parameter.attribute) ?? String(publishedParameterStart(manifest, parameter, config));
    if (element.getAttribute(parameter.attribute) !== value) element.setAttribute(parameter.attribute, value);
  }
  if (manifest.configure) {
    const values: Record<string, unknown> = {...config};
    for (const parameter of manifest.parameters) values[parameter.name] = parameterValue(parameter, config);
    manifest.configure(element, values);
  }
}

/** True when a changed config needs a new binding, not only new attributes: a parameter the host binds, or ports that follow the config. */
export function rebindsOnConfig(manifest: ComponentManifest): boolean {
  return !!manifest.portsFor || manifest.parameters.some(parameter => parameter.buffer);
}

/**
 * Options of `bindComponentElement`: the callback inside a gesture, the shared
 * buffers a buffer parameter names, whether a shown buffer may be edited, and
 * where errors go.
 */
export interface ComponentBindOptions {
  /** Runs inside a pointer or key gesture on the Element, so the caller can resume audio there. */
  readonly onGesture?: () => void;
  /** The shared buffers a buffer parameter names. */
  readonly buffers?: {readonly store: SharedBuffers; readonly context: BaseAudioContext};
  /** Let a shown buffer be edited and written back. */
  readonly editableBuffers?: boolean;
  readonly onError?: (error: unknown) => void;
}

/**
 * Bind a component's Element to its slot through the members its manifest
 * names: `analyser`, `inputModule` and the note output of `module`, and a
 * shared buffer for a buffer parameter. A player or desk is lent the graph's
 * module context on its box — the Element's parent, which must be there and
 * should be bound before the Element connects — its desk inputs are admitted
 * through `module`, its own `module` is what a source cord carries, and its
 * asset is assigned to the property the manifest names. Each published
 * parameter of its box (DEC-100) is written to the attribute or the parameter
 * of `module` the manifest names. Returns the release
 * function; take a player or desk off the page before calling it, so that
 * losing the lent context does not make it start a Session of its own.
 */
export function bindComponentElement(element: HTMLElement, manifest: ComponentManifest, slot: SurfaceSlot, config: ProjectJsonObject, options: ComponentBindOptions = {}): () => void {
  // The box holds what the host placed; bindings reach the Element the manifest describes.
  const placed = element;
  element = componentTarget(placed, manifest);
  const view = element as Bound;
  const releases: (() => void)[] = [];
  const report = (error: unknown) => { if (options.onError) options.onError(error); else queueMicrotask(() => { throw error; }); };
  if (manifest.scope || manifest.ports.some(port => port.bind === 'context')) {
    const box = placed.parentElement;
    if (!box) throw new Error(`The ${manifest.name} component must be inside its box before it is bound.`);
    // The Element finds its context through the box, as a player nested in another finds its.
    releases.push(provideModuleContext(box, () => slot.context.current));
    releases.push(slot.context.subscribe(() => notifyModuleContext(box)));
  }
  if (manifest.ports.some(port => port.bind === 'insert')) releases.push(bindInsert(view, slot, report));
  // Refreshed by the buffer binding below when it changes the view's clip.
  let refreshSpectrogram = () => {};
  if (manifest.spectrogram) {
    const spectrogram = bindSpectrogram(view, slot, report);
    refreshSpectrogram = spectrogram.refresh;
    releases.push(spectrogram.release);
  }
  if (manifest.ports.some(port => port.bind === 'admit')) {
    let admittedTo: ModuleHandle | undefined, admitted: readonly unknown[] | undefined;
    const leases: ConnectionLease[] = [];
    const retire = () => {
      for (const lease of leases.splice(0)) { try { lease.release(); } catch (error) { report(error); } }
      admittedTo = admitted = undefined;
    };
    // Admitting and releasing notify the desk, which re-enters here: run once more afterwards instead.
    let busy = false, again = false;
    const admit = () => {
      if (busy) { again = true; return; }
      busy = true;
      try {
        do {
          again = false;
          const module = view.module, channels = slot.channels.current;
          if (module === admittedTo && channels === admitted) continue;
          retire();
          if (!admitting(module) || !channels) continue;
          admittedTo = module; admitted = channels;
          for (const channel of channels) {
            try { leases.push(module.admit(channel.module, channel.port)); } catch (error) { report(error); }
          }
        } while (again);
      } finally { busy = false; }
    };
    admit();
    releases.push(slot.channels.subscribe(admit));
    const unlisten = listen(element, admit);
    releases.push(() => { unlisten(); retire(); });
  }
  if (slot.forwardsElement || manifest.keeps || manifest.ports.some(port => port.family === 'source' && port.direction === 'output')) {
    let provided: {module: ModuleHandle; release: () => void} | undefined;
    const forward = () => {
      const module = view.module;
      if (module === provided?.module) return;
      provided?.release();
      provided = module ? {module, release: slot.element.provide(module)} : undefined;
    };
    forward();
    const unlisten = listen(element, forward);
    const releaseOwner = slot.elementOwner.provide(element);
    releases.push(() => { unlisten(); releaseOwner(); provided?.release(); provided = undefined; });
  }
  if (manifest.asset) {
    const property = manifest.asset.property;
    const plays = manifest.asset.kind;
    let given: unknown;
    const assign = () => {
      // Once a view edits its score (DEC-086) a player plays the document: it is never given a score and an editor at once.
      const document = plays === 'score' ? slot.document.current : undefined;
      if (document) {
        if (view.editor === document) return;
        try {
          if (view[property] !== undefined) view[property] = undefined;
          view.editor = document;
        } catch (error) { report(error); }
        return;
      }
      // A document let go (a reverted score) gives the asset back.
      if (plays === 'score' && view.editor !== undefined) { try { view.editor = undefined; } catch (error) { report(error); } }
      const value = slot.asset.current, before = given;
      given = value;
      if (value !== undefined) { if (view[property] !== value) view[property] = value; }
      // What the box no longer has goes with it, but not what the page gave the Element itself. Only a clip or a score reads back as it was given.
      else if (before !== undefined && ((plays !== 'clip' && plays !== 'score') || view[property] === before)) {
        try { view[property] = undefined; } catch (error) { report(error); }
      }
    };
    assign();
    releases.push(slot.asset.subscribe(assign));
    if (plays === 'score') releases.push(slot.document.subscribe(assign));
  }
  if (manifest.edits === 'score') {
    // `editable` is the author's switch (DEC-086): while it is on, the view borrows the document of the box its cord
    // comes from; off, it borrows none and follows that box as any view does.
    const lend = () => {
      const on = element.hasAttribute('editable') && element.getAttribute('editable') !== 'false';
      const editor = on ? slot.lender.current?.() : undefined;
      if (view.editor === editor) return;
      try { view.editor = editor; } catch (error) { report(error); }
    };
    lend();
    releases.push(slot.lender.subscribe(lend));
    const Observer = element.ownerDocument.defaultView?.MutationObserver;
    const observer = Observer ? new Observer(lend) : undefined;
    observer?.observe(element, {attributes: true, attributeFilter: ['editable']});
    releases.push(() => { observer?.disconnect(); if (view.editor !== undefined) { try { view.editor = undefined; } catch (error) { report(error); } } });
  }
  // A box may take a source and notes through the one member (DEC-107): it follows the source while a cord brings
  // one, and otherwise the notes cabled to it, with the attributes the note input names for as long as it does.
  // With nothing cabled it follows nothing, as a box with a source input alone does.
  const followedSource = manifest.ports.find(port => port.bind === 'inputModule' && port.family === 'source' && port.direction === 'input');
  const followedNotes = manifest.ports.find((port): port is Extract<ComponentManifest['ports'][number], {family: 'note'; direction: 'input'}> =>
    port.bind === 'inputModule' && port.family === 'note' && port.direction === 'input');
  if (followedNotes) {
    const apply = () => {
      const source = followedSource ? slot.source.current : undefined;
      const notes = source || (followedSource && !slot.notesCabled.current) ? undefined : slot.noteSource.current;
      followNotes(element, manifest, notes ? followedNotes.attributes : undefined);
      // Explicit null while nothing is there to follow: the Element then borrows nothing by containment.
      view.inputModule = source ?? notes ?? null;
    };
    apply();
    releases.push(slot.noteSource.subscribe(apply));
    if (followedSource) releases.push(slot.source.subscribe(apply), slot.notesCabled.subscribe(apply));
    releases.push(() => followNotes(element, manifest, undefined));
  }
  for (const port of manifest.ports) {
    if (port.bind === 'source') { releases.push(bindSend(element, view, port.id, slot, report)); continue; }
    if (port.bind === 'measure') {
      // A chord is the Element's own measurement (DEC-144): it says when it changes, and the box sends it.
      if (port.measure === 'chord') {
        const changed = (event: Event) => {
          const detail = (event as CustomEvent<{chord?: string; midis?: readonly number[]}>).detail ?? {};
          const time = slot.context.current?.audio.peek?.()?.currentTime;
          try { slot.measure.current?.('chord', chordMessage(detail.chord, detail.midis ?? [], time)); } catch (error) { report(error); }
        };
        element.addEventListener('webscore:chordchange', changed);
        releases.push(() => element.removeEventListener('webscore:chordchange', changed));
      }
      continue;
    }
    if (port.bind === 'context' || port.bind === 'admit' || port.bind === 'insert' || (port.family === 'source' && port.direction === 'output')) continue;
    if (port.bind === 'player') {
      const apply = () => { view.player = slot.sourceOwner.current ?? UNLINKED; };
      apply();
      releases.push(slot.sourceOwner.subscribe(apply));
    } else if (port.bind === 'analyser') {
      const apply = () => { view.analyser = slot.analyser.current; };
      apply();
      releases.push(slot.analyser.subscribe(apply));
    } else if (port.bind === 'inputModule' || port.bind === 'moduleTarget') {
      // Bound above, with the notes, when the box takes both through `inputModule`.
      if (followedNotes && port.bind === 'inputModule') continue;
      // Explicit null while nothing is cabled: the Element then borrows nothing by containment.
      const provided = slot.source;
      const member = port.bind;
      const apply = () => { view[member] = provided.current ?? null; };
      apply();
      releases.push(provided.subscribe(apply));
    } else {
      // A note output of the Element's module, by its own ID (a player's `scored`, DEC-143), else its first: followed
      // when the module arrives — a player makes its module once its score is there — and when it is replaced.
      let followed: NoteOutputPort | undefined, unfollow: (() => void) | undefined;
      let watched: ModuleHandle | undefined, unwatch: (() => void) | undefined;
      let retry: ReturnType<typeof setTimeout> | undefined, tries = 0, released = false;
      const outputs = (module: ModuleHandle | undefined) => (module?.ports?.() ?? []).filter(item => item.family === 'note' && item.direction === 'output') as NoteOutputPort[];
      const relay = () => {
        if (released) return;
        const module = view.module as ModuleHandle | undefined;
        if (module !== watched) { unwatch?.(); watched = module; unwatch = module?.subscribe?.(relay); }
        const candidates = outputs(module);
        const output = candidates.find(item => item.id === port.id) ?? candidates[0];
        if (output !== followed) {
          unfollow?.();
          followed = output;
          unfollow = output?.subscribe((event: NoteEvent) => {
            try { slot.notes.current?.(event); } catch (error) { report(error); }
          });
        }
        if (!output && tries++ < 100) retry = setTimeout(relay, 100);
      };
      relay();
      releases.push(() => { released = true; if (retry) clearTimeout(retry); unfollow?.(); unwatch?.(); });
    }
  }
  for (const parameter of manifest.parameters) {
    if (!parameter.buffer || !options.buffers) continue;
    const name = String(parameterValue(parameter, config));
    if (!name) continue;
    const {store, context} = options.buffers;
    if (parameter.buffer === 'clip') {
      // Read-only: the buffer's samples are the Element's clip, and follow the buffer.
      // A buffer past io's decoded-size limits shows nothing and is reported.
      const show = () => {
        const buffer = store.get(name);
        try { view.clip = buffer ? clipFromAudioBuffer(buffer) : undefined; } catch (error) { view.clip = undefined; report(error); }
        refreshSpectrogram();
      };
      show();
      const unsubscribe = store.subscribe(name, show);
      releases.push(() => { unsubscribe(); view.clip = undefined; });
      continue;
    }
    if (parameter.buffer === 'take') {
      // Each finished take replaces the buffer, so whatever plays or shows it has the recording.
      const keep = (event: Event) => {
        const clip = (event as CustomEvent<{clip?: {toAudioBuffer(context: BaseAudioContext): AudioBuffer}}>).detail?.clip;
        if (!clip) return;
        try { store.set(name, clip.toAudioBuffer(context)); } catch (error) { report(error); }
      };
      element.addEventListener('webaudio:recorded', keep);
      releases.push(() => element.removeEventListener('webaudio:recorded', keep));
      continue;
    }
    // A setting can turn editing off; it never lends an editor the host does not.
    const editable = options.editableBuffers && componentSettings(manifest, config, element.ownerDocument.defaultView?.customElements).attributes.editable !== 'false';
    if (name) releases.push(bindBufferView(element, name, options.buffers.store, options.buffers.context, {editable, onError: options.onError}));
  }
  if (manifest.params?.length) releases.push(bindPublishedParameters(element, manifest, slot, report));
  const gesture = () => options.onGesture?.();
  placed.addEventListener('pointerdown', gesture);
  placed.addEventListener('keydown', gesture);
  return () => {
    placed.removeEventListener('pointerdown', gesture);
    placed.removeEventListener('keydown', gesture);
    for (const release of releases.reverse()) release();
  };
}

const within = (handle: ParamHandle, value: number): number => Math.min(handle.descriptor.range.max, Math.max(handle.descriptor.range.min, value));

/**
 * Write each published parameter of the box (DEC-100) where its manifest
 * says, for as long as the box's module offers it: a rebuilt module offers
 * new handles, and the Element follows those. Returns the release function,
 * which leaves the Element with the values it has.
 */
function bindPublishedParameters(element: HTMLElement, manifest: ComponentManifest, slot: SurfaceSlot, report: (error: unknown) => void): () => void {
  const written = new Map<string, string>();
  driven.set(element, written);
  const stops: (() => void)[] = [];
  const follow = () => {
    for (const stop of stops.splice(0)) stop();
    written.clear();
    const surface = slot.params.current;
    for (const parameter of manifest.params ?? []) {
      const handle = surface?.get(parameter.name);
      if (!handle || handle.snapshot.disposed) continue;
      if (parameter.attribute !== undefined) stops.push(followAttribute(element, parameter.attribute, handle, written, report));
      else if (parameter.parameter !== undefined) stops.push(followModuleParameter(element, parameter.parameter, handle, report));
    }
  };
  follow();
  const unsubscribe = slot.params.subscribe(follow);
  return () => {
    unsubscribe();
    for (const stop of stops.splice(0)) stop();
    if (driven.get(element) === written) driven.delete(element);
  };
}

/** A marked attribute: the parameter's value is written to it, and a number written there by anything else is the parameter's. */
function followAttribute(element: HTMLElement, attribute: string, handle: ParamHandle, written: Map<string, string>, report: (error: unknown) => void): () => void {
  const write = () => {
    if (handle.snapshot.disposed) return;
    const text = String(handle.snapshot.baseValue);
    written.set(attribute, text);
    if (element.getAttribute(attribute) !== text) element.setAttribute(attribute, text);
  };
  write();
  const unsubscribe = handle.subscribe(snapshot => { if (!snapshot.disposed) write(); });
  const Observer = element.ownerDocument.defaultView?.MutationObserver;
  // The Element's own tools may write the attribute, as a scope's timebase control does.
  const observer = Observer ? new Observer(() => {
    if (handle.snapshot.disposed) return;
    const raw = element.getAttribute(attribute);
    const value = raw === null || raw.trim() === '' ? NaN : Number(raw);
    // Removed, or not a number: the parameter's value comes back.
    if (!Number.isFinite(value)) { write(); return; }
    try { handle.setBaseValue(within(handle, value)); } catch (error) { report(error); }
    // A value outside the range was moved into it: the attribute says what the parameter holds.
    if (handle.snapshot.baseValue !== value) write();
  }) : undefined;
  observer?.observe(element, {attributes: true, attributeFilter: [attribute]});
  return () => { unsubscribe(); observer?.disconnect(); written.delete(attribute); };
}

/**
 * A parameter the Element's `module` already holds: it takes the box's value
 * when it appears and on every change, and a write the Element makes to it —
 * its own fader — is the box's. Followed through a module that is replaced.
 */
function followModuleParameter(element: HTMLElement, id: string, handle: ParamHandle, report: (error: unknown) => void): () => void {
  const view = element as Bound;
  let module: ModuleHandle | undefined, target: ParamHandle | undefined;
  let releaseModule: (() => void) | undefined, releaseTarget: (() => void) | undefined;
  let stopped = false;
  const push = () => {
    if (!target || target.snapshot.disposed || handle.snapshot.disposed) return;
    try { target.setBaseValue(within(target, handle.snapshot.baseValue)); } catch (error) { report(error); }
  };
  const resolve = () => {
    if (stopped) return;
    const next = view.module;
    if (next !== module) {
      releaseModule?.();
      module = next;
      // A module may hold its parameters only once it is prepared.
      releaseModule = next?.subscribe?.(resolve);
    }
    const found = module?.params?.get(id);
    const live = found && !found.snapshot.disposed ? found : undefined;
    if (live === target) return;
    releaseTarget?.();
    target = live;
    let revision = live?.snapshot.baseRevision;
    releaseTarget = live?.subscribe(snapshot => {
      if (live !== target) return;
      if (snapshot.disposed) { queueMicrotask(resolve); return; }
      if (snapshot.baseRevision === revision || handle.snapshot.disposed) return;
      revision = snapshot.baseRevision;
      try { handle.setBaseValue(within(handle, snapshot.baseValue)); } catch (error) { report(error); }
    });
    push();
  };
  resolve();
  const unlisten = listen(element, resolve);
  const unsubscribe = handle.subscribe(snapshot => { if (!snapshot.disposed) push(); });
  return () => {
    stopped = true;
    unlisten(); unsubscribe(); releaseModule?.(); releaseTarget?.();
    module = target = undefined;
  };
}

type Insert = HTMLElement & {context?: BaseAudioContext; readonly input?: AudioNode; readonly output?: AudioNode};

/**
 * Send the audio port `id` of the Element's module into its box's bus
 * (DEC-108), whenever the Element has a module: a microphone opened and closed
 * by its own button is cabled while it is open, and the send is released when
 * it closes, so the bus reaches silence rather than a stale node.
 */
function bindSend(element: HTMLElement, view: Bound, id: string, slot: SurfaceSlot, report: (error: unknown) => void): () => void {
  let sent: {module: ModuleHandle; bus: AudioNode; lease: ConnectionLease} | undefined;
  const release = () => { const previous = sent; sent = undefined; try { previous?.lease.release(); } catch (error) { report(error); } };
  const apply = () => {
    const module = view.module, bus = slot.sends.current?.get(id);
    if (module === sent?.module && bus === sent?.bus) return;
    release();
    const port = module && bus ? module.getPort?.(id) : undefined;
    if (!module || !bus || !port) return;
    try { sent = {module, bus, lease: port.send(bus)}; } catch (error) { report(error); }
  };
  apply();
  const unlisten = listen(element, apply);
  const unsubscribe = slot.sends.subscribe(apply);
  return () => { unlisten(); unsubscribe(); release(); };
}

/**
 * Put an insert Element between its box's ends: give it the graph's
 * AudioContext, then connect the box's input to its `input` and its `output`
 * to the box's output. The Element builds its chain when it connects, so the
 * ends are joined once it has one; its boundary nodes stay the same while its
 * context does. Returns the release function, which disconnects only those
 * two edges.
 */
function bindInsert(view: Bound, slot: SurfaceSlot, report: (error: unknown) => void): () => void {
  const element = view as unknown as Insert;
  let joined: {from: AudioNode; into: AudioNode; out: AudioNode; to: AudioNode} | undefined;
  let released = false;
  const part = () => {
    if (!joined) return;
    const {from, into, out, to} = joined;
    joined = undefined;
    try { from.disconnect(into); } catch { /* Already apart. */ }
    try { out.disconnect(to); } catch { /* Already apart. */ }
  };
  const join = () => {
    if (released) return;
    const ends = slot.insert.current;
    if (!ends) { part(); return; }
    if (element.context !== ends.context) {
      try { element.context = ends.context; } catch (error) { report(error); return; }
    }
    const into = element.input, out = element.output;
    // Not built yet: it builds when it connects, and says so with `webscore:chainchange` (DEC-094).
    if (!into || !out) { part(); return; }
    if (joined?.from === ends.input && joined.into === into && joined.out === out && joined.to === ends.output) return;
    part();
    try {
      ends.input.connect(into);
      out.connect(ends.output);
      joined = {from: ends.input, into, out, to: ends.output};
    } catch (error) { report(error); }
  };
  join();
  const unsubscribe = slot.insert.subscribe(join);
  element.addEventListener('webscore:chainchange', join);
  return () => {
    released = true;
    unsubscribe();
    element.removeEventListener('webscore:chainchange', join);
    part();
  };
}

/** At most this many columns: a long recording is drawn coarser, not slower. */
const SPECTROGRAM_FRAMES = 2048;
const SPECTROGRAM_FFT = 1024;

/**
 * While the view's `type` is `spectrogram`, give it the spectrogram of the clip
 * it shows (`resolvedClip`, DEC-094): its own, or its player's — the track its
 * cord comes from. Recomputed when that clip changes; released with the binding.
 */
function bindSpectrogram(view: Bound, slot: SurfaceSlot, report: (error: unknown) => void): {refresh(): void; release(): void} {
  const element = view as unknown as HTMLElement & {clip?: AudioClip; resolvedClip?: AudioClip; spectrogram?: unknown};
  let drawn: AudioClip | undefined;
  let watched: EventTarget | undefined;
  // A player announces a new clip with either event.
  const sourceEvents = ['webaudio:sourcechange', 'webaudio:loaded', 'webaudio:playerchange'];
  const update = () => {
    const owner = slot.sourceOwner.current as (EventTarget & {clip?: AudioClip}) | undefined;
    if (owner !== watched) {
      for (const name of sourceEvents) watched?.removeEventListener(name, update);
      watched = owner;
      for (const name of sourceEvents) watched?.addEventListener(name, update);
    }
    const clip = element.getAttribute('type') === 'spectrogram' ? element.resolvedClip ?? element.clip ?? owner?.clip : undefined;
    if (clip === drawn) return;
    drawn = clip;
    try {
      const channel = clip?.channelData(0);
      if (!clip || !channel) { if (element.spectrogram !== undefined) element.spectrogram = undefined; return; }
      element.spectrogram = computeSpectrogram(channel, clip.sampleRate, {fftSize: SPECTROGRAM_FFT, maxFrames: SPECTROGRAM_FRAMES});
    } catch (error) { report(error); }
  };
  update();
  const unsubscribe = slot.sourceOwner.subscribe(update);
  const Observer = element.ownerDocument.defaultView?.MutationObserver;
  // `type` changes with the box's argument; `.clip` with the buffer, whose binding calls refresh.
  const observer = Observer ? new Observer(update) : undefined;
  observer?.observe(element, {attributes: true, attributeFilter: ['type']});
  return {refresh: update, release: () => {
    unsubscribe();
    observer?.disconnect();
    for (const name of sourceEvents) watched?.removeEventListener(name, update);
    if (drawn !== undefined) { try { element.spectrogram = undefined; } catch (error) { report(error); } }
  }};
}

/**
 * Make a component's Element as tall as its box (DEC-080): the part that
 * draws takes the height its tools and readouts leave, and follows the box
 * when it is resized. The fit is the one the Element declares (DEC-094), or
 * the manifest's in its place; Kernel's `fitElementHeight` applies it. The
 * element must already be inside the box, which sets its width.
 *
 * All of the component is shown whatever the box (DEC-099): one that cannot
 * be laid out as small as its box — its drawing is at its least height, it
 * has no fit and is taller, or what it holds is wider — is scaled down to
 * it, so a box never cuts a component off and never has to be scrolled.
 * Returns the release function, which gives the element its own size back.
 */
export function fitComponentElement(element: HTMLElement, manifest: ComponentManifest, box: HTMLElement | null = element.parentElement): () => void {
  const fit = manifest.fit ?? elementFitOf(element);
  if (!box || typeof element.ownerDocument.defaultView?.ResizeObserver !== 'function') return () => {};
  // No fit: its height is its own, and only the scale follows the box.
  if (!fit) return fitElementHeight(element, box, {contain: true});
  // While the box is resized the fit owns the height: a setting for it waits (DEC-085).
  const setAtStart = applied.get(element)?.attributes.height;
  held.set(element, fit.kind === 'token' ? {property: fit.property} : {attribute: 'height'});
  const release = fitElementHeight(element, box, {fit, contain: true, restore: initial => fit.kind === 'token'
    // The height a setting gave the token comes back with the natural size.
    ? applied.get(element)?.style[fit.property] ?? null
    // The height comes back to its setting as it is now, or to what the Element had before any setting.
    : applied.get(element)?.attributes.height ?? (setAtStart === undefined ? initial : manifest.attributes?.height ?? null)});
  return () => { held.delete(element); release(); };
}

/** Options of `bindBufferView`: whether the waveform may be edited, and where a failed write goes. */
export interface BufferViewOptions {
  /** Allow editing; each committed edit is rendered and written back to the buffer. */
  readonly editable?: boolean;
  readonly onError?: (error: unknown) => void;
}

/**
 * Show a named buffer in an `<audio-clip>`, following its changes. With
 * `editable`, a committed edit is rendered and written back, so everything
 * that plays the buffer hears it. Returns the release function.
 */
export function bindBufferView(element: HTMLElement, name: string, buffers: SharedBuffers, context: BaseAudioContext, options: BufferViewOptions = {}): () => void {
  defineAudioClipElement();
  const view = element as ClipElement;
  let editor: AudioClipEditor | undefined;
  let written: AudioBuffer | undefined;
  let job = 0;
  view.setAttribute('aria-label', `Buffer ${name}`);
  if (options.editable) {
    view.setAttribute('tools', 'delete trim silence gain fade zoom history');
    view.editable = true;
  }
  const show = () => {
    const buffer = buffers.get(name);
    if (buffer && buffer === written) return;
    editor?.dispose();
    try {
      editor = buffer ? createAudioClipEditor(clipFromAudioBuffer(buffer)) : undefined;
    } catch (error) {
      editor = undefined;
      options.onError?.(error);
    }
    view.editor = editor;
  };
  const commit = () => {
    const current = editor;
    if (!current) return;
    const mine = ++job;
    void renderAudioDocument(current).then(clip => {
      if (mine !== job || current !== editor) return;
      written = clip.toAudioBuffer(context);
      buffers.set(name, written);
    }).catch(error => options.onError?.(error));
  };
  show();
  const unsubscribe = buffers.subscribe(name, show);
  view.addEventListener('webaudio:editcommit', commit);
  return () => {
    job++;
    unsubscribe();
    view.removeEventListener('webaudio:editcommit', commit);
    view.editor = undefined;
    editor?.dispose();
  };
}
