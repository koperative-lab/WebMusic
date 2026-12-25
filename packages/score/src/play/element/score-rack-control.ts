import type {Rack} from "../headless/rack";
import type {Effect} from "../headless/effects";
import {
  RACK_PART_EVENT,
  RACK_SHARE_EVENT,
  isRackPart,
  type RackPartDeclaration,
  type RackPartElementLike,
  type RackShareDetail,
} from "./internal/rack-part";
import {boolAttr, defineOnce, numAttr, WebMusicElement, upgradeProperties} from "./internal/base";
import {mixerSoloAttr, observeModuleContext, provideModuleContext, notifyModuleContext, notifyModuleChange} from '@webmusic/kernel/element';
import {ModuleAudioEnvironment, ModuleContext, moduleScopeChange, sameModuleScope, type ModuleHandle} from '@webmusic/kernel/module';
import {SessionTransport, type ModuleSession} from '@webmusic/kernel/session';
import {audioAvailable, keepSessionPreloaded, preloadEnabled} from './internal/session-preload';
import {ScoreRackModule} from '../headless/score-rack-module';
import {ScorePlayerModule} from '../headless/score-module';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';
import {mountScoreRackDesk, type ScoreRackDeskBinding, type ScoreRackDeskHandle} from './internal/rack-desk';

// The host's box; the desk of objects paints itself from its own stylesheet (DEC-117).
const STYLE = `
:host { display:block; box-sizing:border-box; inline-size:100%; min-inline-size:0; max-inline-size:100%; }
:host([hidden]) { display:none; }
`;

export interface RackControlErrorDetail { operation: "rack-control"; error: unknown; }

/**
 * The mixing desk for a {@link Rack}, and the place that rack is written.
 *
 * ```html
 * <score-player>                     <!-- the transport -->
 *   <score-rack-control></score-rack-control>    <!-- the desk over the same rack -->
 * </score-player>
 * ```
 *
 * A rack member is HEADLESS — a score and a sound, and the rack builds the
 * `ScorePlayer` that plays it — but it can be written down. `<score-rack-part>`
 * declares one, and this element turns the parts inside it into members. A rack
 * assigned to `.rack` works the same way and needs no markup at all.
 *
 * Nesting the desk inside a player is the other DOM relationship: it announces
 * its rack upward, and that player becomes the group's only transport with no
 * wiring step.
 *
 * The rack is the single source of truth. Levels are read back from it rather
 * than mirrored here, and `.rack` takes one from script — an assigned rack is
 * adopted and never disposed, while one this element created is disposed with
 * it.
 *
 * Its own attributes are mostly about what the desk SHOWS: `master`, `mute`
 * and `solo` each add or take away a control. `solo` also names a channel to
 * solo, by its part's id, and `master-volume` sets the master level — the
 * words and settings `<audio-mixer>` takes (DEC-161).
 */
export class RackControlElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-rack-control'];
  static get observedAttributes(): string[] {
    return ["master", "mute", "solo", "master-volume", "preload"];
  }

  private root?: ShadowRoot;
  private handle?: ScoreRackDeskHandle;
  private compatibilityStyle?: HTMLStyleElement;
  private observer?: MutationObserver;
  private assignedRack?: Rack;
  private assignedEffect?: Effect;
  /** Distinguish "never assigned" from an explicit `.effect = undefined`. */
  private effectAssigned = false;
  private notifyMembers?: () => void;
  private unsubscribeMembers?: () => void;
  /**
   * What each child element last declared. Child identity matters: its `id`
   * can change while the score/sound declaration — and live Rack member — stay
   * the same.
   */
  private readonly declared = new Map<RackPartElementLike, RackPartDeclaration>();

  private moduleRack?: ScoreRackModule;
  private modularContext?: ModuleContext;
  private modularUpstream?: ModuleContext;
  private fallbackAudio?: ModuleAudioEnvironment;
  /** The Session an outermost desk owns for its parts (DEC-068 MC-23). */
  private ownedSession?: SessionTransport;
  private sessionPreloadRelease?: () => void;
  private unsubscribeModule?: () => void;
  private readonly moduleParts = new Map<RackPartElementLike, {declaration: RackPartDeclaration; module: ScorePlayerModule}>();

  get module(): ModuleHandle | undefined { return this.moduleRack; }

  /**
   * The Session the desk's parts play in: its own when the desk is outermost,
   * otherwise the enclosing provider's. Commands sent here reach every part.
   */
  get sessionTransport(): ModuleSession | undefined { return this.modularContext?.session; }

  /** Borrow the real engine module represented by a direct child declaration. */
  rackPartModule(part: RackPartElementLike): ModuleHandle | undefined {
    return this.moduleParts.get(part)?.module;
  }

  override disconnectedCallback(): void {
    queueMicrotask(() => { if (!this.isConnected) super.disconnectedCallback(); });
  }

  protected override onMount(): void {

    // One path (DEC-068): the desk is a module Rack, unless a script assigned a
    // Headless Rack, which then backs the same mixer surface.
    this.own(() => this.releaseModuleRack());
    this.own(() => { this.handle?.destroy(); this.handle = undefined; });
    this.own(() => { this.unsubscribeMembers?.(); this.unsubscribeMembers = undefined; });
    this.own(() => { this.observer?.disconnect(); this.observer = undefined; });
    this.own(() => this.releaseRack());
    upgradeProperties(this, ["rack", "effect", "masterVolume"]);
    if (!this.root) this.root = this.attachShadow({mode: "open"});
    this.own(provideModuleContext(this, () => this.assignedRack ? undefined : this.modularContext));
    this.own(observeModuleContext(this, (upstream, state) => this.bindModuleRack(upstream, state)));

    // Parts arrive and leave as markup, and each nudges upward when its own
    // score resolves — which happens long after it was appended.
    if (!this.observer && typeof MutationObserver !== "undefined") {
      this.observer = new MutationObserver(() => this.reconcile());
      this.observer.observe(this, {childList: true});
    }
    this.addEventListener(RACK_PART_EVENT, this.onPartChanged);
    this.own(() => this.removeEventListener(RACK_PART_EVENT, this.onPartChanged));

    // A rack assigned BEFORE connection took the early return in the setter, so
    // the subscription is (re)made here rather than only where it changes.
    this.subscribeMembers();
    this.mountUI();
    this.reconcile();
    this.applyMixAttributes();
    if (this.assignedRack) this.announce();
  }

  /**
   * A rack handed over from script. It replaces one this element created, and
   * is never disposed here — the caller who built it keeps that right.
   */
  private readonly onPartChanged = (): void => { this.reconcile(); };

  set rack(rack: Rack | undefined) {
    if (rack === this.assignedRack) return;
    const backingChanged = !rack !== !this.assignedRack;
    this.assignedRack = rack;
    this.declared.clear();
    if (rack && this.effectAssigned) {
      try { rack.setEffect(this.assignedEffect); }
      catch (error) { this.reportError(error); }
    }
    if (!this.isConnected) return;
    if (backingChanged) {
      // Switching between a module Rack and a borrowed Headless Rack swaps the
      // backing of this desk; remount so members and scope follow it.
      if (!rack) this.announce();
      super.disconnectedCallback();
      super.connectedCallback();
      return;
    }
    this.subscribeMembers();
    this.reconcile();
    this.applyMixAttributes();
    this.announce();
    this.notifyMembers?.();
  }

  get rack(): Rack | undefined {
    return this.assignedRack;
  }

  /**
   * The master level (linear, 1 = unchanged), applied live, as on
   * `<audio-mixer>` (DEC-161). A present `master-volume` attribute wins when a
   * Rack is bound; set before one is, the level waits for it.
   */
  set masterVolume(volume: number) {
    this.setMasterLevel(volume);
  }

  get masterVolume(): number {
    return (this.assignedRack ?? this.moduleRack)?.masterVolume ?? this.pendingMasterVolume ?? 1;
  }

  /** A master level asked for before a Rack was bound. */
  private pendingMasterVolume?: number;
  /** The channel `solo` named that has been soloed: a member that appears later is soloed once. */
  private soloApplied?: string;

  private setMasterLevel(volume: number): void {
    const level = Math.max(0, Number.isFinite(volume) ? volume : 1);
    const rack = this.assignedRack ?? this.moduleRack;
    if (!rack) { this.pendingMasterVolume = level; return; }
    this.pendingMasterVolume = undefined;
    try { rack.setMasterVolume(level); } catch (error) { this.reportError(error); }
    this.notifyMembers?.();
  }

  /** Apply `master-volume` and `solo` to the Rack now bound: a present attribute wins over a waiting property value. */
  private applyMixAttributes(): void {
    if (this.hasAttribute("master-volume")) this.setMasterLevel(numAttr(this, "master-volume", 1, 0));
    else if (this.pendingMasterVolume !== undefined) this.setMasterLevel(this.pendingMasterVolume);
    this.applySoloAttribute(true);
  }

  /**
   * Solo the channel `solo` names — by its part's id, or its member id — and
   * no other; with no channel named, a forced pass clears every solo. A
   * channel that is not there yet is soloed once when it appears.
   */
  private applySoloAttribute(force = false): void {
    const {channel} = mixerSoloAttr(this);
    const rack = this.assignedRack ?? this.moduleRack;
    if (!rack) return;
    if (!channel) {
      if (force && this.soloApplied !== undefined) for (const member of rack.list()) rack.solo(member.id, false);
      this.soloApplied = undefined;
      return;
    }
    if (!force && this.soloApplied === channel) return;
    const labels = new Map([...this.moduleParts.values()].map(({declaration, module}) => [module.id, declaration.id]));
    const target = rack.list().find((member) => member.id === channel || labels.get(member.id) === channel);
    if (!target) { this.soloApplied = undefined; return; }
    // Told before the Rack is: each change of its mix comes back here at once.
    this.soloApplied = channel;
    try {
      for (const member of rack.list()) rack.solo(member.id, member.id === target.id);
    } catch (error) { this.reportError(error); }
  }

  /**
   * Rack-level post-processing on the summed master output.
   *
   * This is the same reusable {@link Effect} recipe accepted by
   * `<score-player>`. An assigned rack is borrowed, but assigning this
   * property deliberately updates that rack's master effect in place.
   */
  set effect(effect: Effect | undefined) {
    if (this.moduleRack && !this.assignedRack) {
      this.moduleRack.setEffect(effect);
      this.effectAssigned = true;
      this.assignedEffect = effect;
      return;
    }
    const rack = this.rack;
    if (rack) {
      try { rack.setEffect(effect); }
      catch (error) {
        // Keep the last successfully applied recipe authoritative. The throw
        // lets a controller roll its pending UI back; the event keeps the
        // component's existing observable error channel intact.
        this.reportError(error);
        throw error;
      }
    }
    this.effectAssigned = true;
    this.assignedEffect = effect;
  }

  get effect(): Effect | undefined {
    if (this.moduleRack && !this.assignedRack) return this.moduleRack.effect;
    const rack = this.rack;
    return rack ? rack.effect : this.assignedEffect;
  }

  /** The borrowed Headless Rack this desk builds into, if one was assigned. */
  private ensureRack(): Rack | undefined {
    return this.assignedRack;
  }

  private releaseRack(): void {
    this.declared.clear();
  }

  private subscribeMembers(): void {
    this.unsubscribeMembers?.();
    const rack = this.rack;
    if (!rack) { this.unsubscribeMembers = undefined; return; }
    // Both: membership decides which faders exist, the mix decides where they
    // sit. Anything else driving the rack — a strip beside this desk, a script
    // — repaints these faders instead of leaving them showing a stale position.
    const stops = [
      rack.on("memberschange", () => { this.applySoloAttribute(); this.notifyMembers?.(); }),
      rack.on("mixchange", () => this.notifyMembers?.()),
    ];
    this.unsubscribeMembers = () => { for (const stop of stops) stop(); };
  }

  /** Tell an ancestor player which rack to drive. */
  private announce(): void {
    this.dispatchEvent(
      new CustomEvent<RackShareDetail>(RACK_SHARE_EVENT, {
        detail: {rack: this.rack},
        bubbles: true,
        composed: true,
      }),
    );
  }

  /**
   * Bring the rack in line with the parts declared inside this element.
   *
   * `Rack.add` on an existing id is a DESTRUCTIVE replace — it disposes the
   * live player and re-appends the member. A child whose declaration identity
   * is unchanged is renamed in place; it is only re-added when its score or
   * sound actually changed.
   */
  private reconcile(): void {
    if (!this.assignedRack) { this.reconcileModuleParts(); return; }
    const declarations: Array<{part: RackPartElementLike; declaration: RackPartDeclaration}> = [];
    for (const part of Array.from(this.children).filter(isRackPart)) {
      try {
        const declaration = part.rackPartDeclaration();
        if (declaration) declarations.push({part, declaration});
      } catch (error) { this.reportError(error); }
    }
    if (declarations.length === 0 && this.declared.size === 0) { this.notifyMembers?.(); return; }

    const rack = this.ensureRack();
    if (!rack) { this.notifyMembers?.(); return; }

    // A part that no longer resolves a declaration (or left the desk) no
    // longer owns a member. Remove these first so their ids are available to
    // parts added in the same DOM mutation.
    const present = new Set(declarations.map(({part}) => part));
    for (const [part, previous] of [...this.declared]) {
      if (present.has(part)) continue;
      this.declared.delete(part);
      try { rack.remove(previous.id); } catch (error) { this.reportError(error); }
    }

    // Never let two elements with the same desired id destructively replace
    // one another. Keep their last valid members intact until the markup is
    // made unambiguous, and surface the invalid declaration to the host.
    const counts = new Map<string, number>();
    for (const {declaration} of declarations) {
      counts.set(declaration.id, (counts.get(declaration.id) ?? 0) + 1);
    }
    const duplicateIds = new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id));
    for (const id of duplicateIds) {
      this.reportError(new Error(`More than one <score-rack-part> declares id "${id}".`));
    }

    const currentOwner = new Map<string, RackPartElementLike>();
    for (const [part, declaration] of this.declared) currentOwner.set(declaration.id, part);

    for (const {part, declaration} of declarations) {
      if (duplicateIds.has(declaration.id)) continue;
      const previous = this.declared.get(part);
      if (
        previous &&
        previous.id === declaration.id &&
        previous.score === declaration.score &&
        previous.sound === declaration.sound
      ) continue;

      // A unique desired declaration can still point at another child's last
      // valid id (for example, halfway through editing two names). Do not use
      // destructive Rack.add or let Rack.rename collide with that member.
      const owner = currentOwner.get(declaration.id);
      if (owner && owner !== part) {
        this.reportError(new Error(`Rack member id "${declaration.id}" is already declared.`));
        continue;
      }

      try {
        const sameIdentity = previous &&
          previous.score === declaration.score &&
          previous.sound === declaration.sound;
        if (previous && previous.id !== declaration.id && sameIdentity) {
          rack.rename(previous.id, declaration.id);
        } else {
          rack.add({
            id: declaration.id,
            score: declaration.score,
            ...(declaration.sound ? {sound: declaration.sound} : {}),
          });
          // A simultaneous id + score/sound change is a true replacement, but
          // it must also remove the obsolete old-id member after the new one
          // has been constructed successfully.
          if (previous && previous.id !== declaration.id) rack.remove(previous.id);
        }
        if (previous) currentOwner.delete(previous.id);
        currentOwner.set(declaration.id, part);
        this.declared.set(part, declaration);
      } catch (error) { this.reportError(error); }
    }
    this.notifyMembers?.();
  }

  /**
   * The rack's members, in the order the parts were WRITTEN.
   *
   * `Rack` appends, and parts resolve their scores over the network, so the
   * rack's own order is whichever file came back first — three parts written
   * lead, bass, pad can end up drawn lead, pad, bass. Order is a view concern
   * and the rack has no reordering API, so the desk sorts rather than the rack
   * being made to. A member with no part of its own (one that came in on an
   * assigned rack) keeps its rack position, after the declared ones.
   */
  private inWrittenOrder<T extends {id: string}>(members: readonly T[]): T[] {
    const written = new Map<string, number>();
    for (const child of Array.from(this.children)) {
      if (!isRackPart(child)) continue;
      if (!this.assignedRack) {
        const record = this.moduleParts.get(child);
        if (record) written.set(record.module.id, written.size);
        continue;
      }
      const declaration = child.rackPartDeclaration();
      if (declaration) written.set(declaration.id, written.size);
    }
    if (written.size === 0) return [...members];
    const place = (member: T, index: number) => written.get(member.id) ?? written.size + index;
    return [...members]
      .map((member, index) => ({member, at: place(member, index)}))
      .sort((a, b) => a.at - b.at)
      .map(({member}) => member);
  }

  protected createMixerBinding(): ScoreRackDeskBinding {
    return {
      // Rendered FROM the rack, not from a copy: a member's level is readable
      // now, so nothing here can drift from the gain node it controls.
      snapshot: () => {
        const rack = this.assignedRack ?? this.moduleRack;
        const members = this.inWrittenOrder<{id: string; volume: number; muted: boolean; solo: boolean}>(rack?.list() ?? []);
        const labels = new Map([...this.moduleParts.values()].map(({declaration, module}) => [module.id, declaration.id]));
        const partStates = Array.from(this.children).filter(isRackPart).map((part) => part.rackPartStatus?.());
        const status = partStates.find((state) => state?.kind === 'error')
          ?? partStates.find((state) => state?.kind === 'loading')
          ?? (members.length === 0 ? {kind: 'waiting' as const, message: 'Waiting for rack parts…'} : undefined);
        return {
          status,
          master: rack?.masterVolume ?? 1,
          channels: members.map((member) => ({
            id: member.id,
            label: labels.get(member.id) ?? member.id,
            value: member.volume,
            muted: member.muted,
            solo: member.solo,
          })),
          disabled: !rack,
        };
      },
      setMaster: (value) => { (this.assignedRack ?? this.moduleRack)?.setMasterVolume(value); },
      setChannel: (id, value) => { (this.assignedRack ?? this.moduleRack)?.setVolume(id, value); },
      ...(boolAttr(this, "mute", true) ? {setMuted: (id: string, muted: boolean) => { (this.assignedRack ?? this.moduleRack)?.mute(id, muted); }} : {}),
      // Mute and solo appear only when the binding can act on them, so the
      // attributes that show them are spelled as the commands being present.
      // The desk's solo is EXCLUSIVE and clears with `null`, while the
      // rack's is per member — so the desk translates rather than forwarding a
      // null id the rack would silently ignore.
      ...(mixerSoloAttr(this).shown
        ? {
            setSolo: (id: string | null) => {
              const rack = this.assignedRack ?? this.moduleRack;
              if (!rack) return;
              for (const member of rack.list()) rack.solo(member.id, member.id === id);
            },
          }
        : {}),
      subscribe: (notify) => {
        this.notifyMembers = notify;
        return () => { this.notifyMembers = undefined; };
      },
    };
  }

  /** The stock desk is a row of strips of UI Kit objects (DEC-117); replace this hook for a desk of your own. */
  protected mountMixerUI(root: ShadowRoot, binding: ScoreRackDeskBinding): ScoreRackDeskHandle {
    const handle = mountScoreRackDesk(root, binding, {
      master: boolAttr(this, "master", true),
      onError: (error) => this.reportError(error),
    });
    this.appendStyle(root);
    return handle;
  }

  protected reportError(error: unknown): void {
    this.dispatchEvent(new CustomEvent<RackControlErrorDetail>("webscore:error", {detail: {operation: "rack-control", error}, bubbles: true, composed: true}));
  }

  attributeChangedCallback(name?: string): void {
    if (name === 'preload') {
      if (this.isConnected) this.syncSessionPreload();
      return;
    }
    if (name === 'master-volume') {
      if (this.isConnected && this.hasAttribute('master-volume')) this.setMasterLevel(numAttr(this, 'master-volume', 1, 0));
      return;
    }
    if (name === 'solo' && this.isConnected) {
      this.mountUI();
      this.applySoloAttribute(true);
      return;
    }
    // Each of these decides whether a control EXISTS, which the desk
    // settles at mount — so the surface is rebuilt rather than repainted.
    if (this.isConnected) this.mountUI();
  }

  private mountUI(): void {
    this.handle?.destroy();
    if (!this.root) return;
    try {
      // The parts render first and the desk under them, so the faders sit
      // beneath the things they are mixing.
      this.root.replaceChildren(this.root.ownerDocument.createElement("slot"));
      this.handle = this.mountMixerUI(this.root, this.createMixerBinding());
    } catch (error) { this.reportError(error); }
  }

  private appendStyle(root: ShadowRoot): void {
    if (!this.compatibilityStyle) { this.compatibilityStyle = root.ownerDocument.createElement("style"); this.compatibilityStyle.textContent = STYLE; }
    root.append(this.compatibilityStyle);
  }

  /** Build the module Rack in the borrowed scope; a borrowed Headless Rack needs none. */
  private bindModuleRack(upstream: ModuleContext | undefined, state: 'ready' | 'pending' | 'missing'): void {
    if (!upstream && state === 'missing' && this.fallbackAudio && this.modularUpstream) return;
    if (sameModuleScope(upstream, this.modularUpstream) && (this.moduleRack || this.assignedRack)) { this.modularUpstream = upstream; return; }
    // A destination-only change re-routes the desk master in place (DEC-065):
    // channels, levels, mute/solo and members stay.
    if (upstream && this.moduleRack && this.modularUpstream && moduleScopeChange(this.modularUpstream, upstream) === 'destination' &&
      this.moduleRack.retarget(this.ownedSession && !upstream.session ? upstream.derive({id: upstream.id, session: this.ownedSession}) : upstream)) {
      this.modularUpstream = upstream;
      return;
    }
    this.releaseModuleRack();
    if (this.assignedRack) { notifyModuleContext(this); return; }
    let scope = upstream;
    if (!upstream && state === 'missing') {
      const audio = this.fallbackAudio = new ModuleAudioEnvironment();
      scope = upstream = new ModuleContext({id: 'score-rack-root', audio, session: this.ownSession(audio)});
    } else if (upstream && !upstream.session) {
      // A desk below a provider without a Session is still the outermost Session root.
      scope = upstream.derive({id: upstream.id, session: this.ownSession(upstream.audio)});
    }
    // The borrowed scope is what later notifications compare against.
    this.modularUpstream = upstream;
    if (scope) {
      this.moduleRack = new ScoreRackModule(scope, {effect: this.assignedEffect, onError: (error) => this.reportError(error)});
      this.modularContext = this.moduleRack.context;
      this.unsubscribeModule = this.moduleRack.subscribe(() => {
        this.applySoloAttribute();
        this.notifyMembers?.();
        notifyModuleChange(this);
      });
      this.reconcileModuleParts();
      this.applyMixAttributes();
      this.syncSessionPreload();
    }
    notifyModuleContext(this);
    notifyModuleChange(this);
    this.notifyMembers?.();
  }

  private reconcileModuleParts(): void {
    const context = this.modularContext;
    if (!context) return;
    const parts = Array.from(this.children).filter(isRackPart);
    for (const [part, record] of [...this.moduleParts]) {
      if (parts.includes(part)) continue;
      this.moduleParts.delete(part);
      record.module.dispose();
      notifyModuleChange(part);
    }
    for (const part of parts) {
      try {
        const declaration = part.rackPartDeclaration();
        const previous = this.moduleParts.get(part);
        if (!declaration) {
          previous?.module.dispose();
          this.moduleParts.delete(part);
          notifyModuleChange(part);
          continue;
        }
        if (previous?.declaration.score === declaration.score && previous.declaration.sound === declaration.sound) {
          previous.declaration = declaration;
          continue;
        }
        previous?.module.dispose();
        this.moduleParts.delete(part);
        // The declared part id is the module and channel ID (DEC-068).
        const module = new ScorePlayerModule(declaration.score, {
          id: declaration.id, context, synth: declaration.sound, onError: (error) => this.reportError(error),
        });
        this.moduleParts.set(part, {declaration, module});
        notifyModuleChange(part);
      } catch (error) { this.reportError(error); }
    }
    this.notifyMembers?.();
  }

  private ownSession(audio: {peek(): BaseAudioContext | undefined}): SessionTransport {
    this.ownedSession = new SessionTransport(() => audio.peek()?.currentTime ?? 0, {
      onOperationError: (_operation, error) => this.reportError(error),
    });
    return this.ownedSession;
  }

  /**
   * An outermost desk owns its Session and preloads every part as it joins
   * (DEC-069): channels, faders and the inserts on them exist before the
   * first play. A desk inside a player borrows that player's preload.
   */
  private syncSessionPreload(): void {
    this.sessionPreloadRelease?.();
    this.sessionPreloadRelease = undefined;
    const session = this.ownedSession;
    const audio = this.modularContext?.audio;
    if (!session || !audio || !preloadEnabled(this)) return;
    this.sessionPreloadRelease = keepSessionPreloaded(session, () => !audio.disposed && audioAvailable(() => audio.peek()),
      (error) => this.reportError(error));
  }

  private releaseModuleRack(): void {
    this.sessionPreloadRelease?.();
    this.sessionPreloadRelease = undefined;
    this.unsubscribeModule?.();
    this.unsubscribeModule = undefined;
    const parts = [...this.moduleParts.values()];
    const rack = this.moduleRack;
    const audio = this.fallbackAudio;
    const session = this.ownedSession;
    this.ownedSession = undefined;
    this.moduleParts.clear();
    this.moduleRack = undefined;
    this.modularContext = undefined;
    this.modularUpstream = undefined;
    this.fallbackAudio = undefined;
    const clean = (callback: () => void) => { try { callback(); } catch (error) { this.reportError(error); } };
    for (const record of parts) clean(() => record.module.dispose());
    clean(() => rack?.dispose());
    clean(() => session?.dispose());
    clean(() => audio?.dispose());
  }
}

/** Register `<score-rack-control>` (or a custom tag). Idempotent and SSR-safe. */
export function defineRackControlElement(tag = "score-rack-control"): void {
  defineOnce(tag, RackControlElement);
}
