/**
 * The published package directories, relative to the repository root, in
 * dependency/publish order. EVERY gate script derives its scan list from
 * here (check-architecture, check-package-exports, license-gate,
 * release-manifests), so adding a package to the policy automatically puts
 * it under every gate — no script keeps its own copy of this list.
 */
export const packageDirectories = Object.freeze([
  "packages/kernel",
  "packages/ui",
  "packages/score",
  "packages/audio",
  "packages/bridge",
]);

/**
 * Deliberate public package surface for the consolidated monorepo's five
 * packages. Updating a package's exports is an API decision, so the manifest
 * and this policy must change together. Family packages (@webmusic/score,
 * @webmusic/audio) nest their tables per capability — a capability is a
 * first-level directory under the package's `src/`.
 */
export const expectedPublicEntries = Object.freeze({
  "@webmusic/kernel": [
    ".",
    "./events",
    "./element",
    "./worker",
    "./audio-context",
    "./player",
    "./drivers",
    "./effect",
    "./block",
    "./source",
    "./signal",
    "./filter",
    "./dynamics",
    "./channel",
    "./tone",
    "./module",
    "./port",
    "./parameter",
    "./modulation",
    "./project",
    "./meter",
    "./transport",
    "./tick",
    "./session",
    "./processor",
    "./processor-worklet",
    "./sequence",
    "./message",
    "./react",
    "./package.json",
  ],
  "@webmusic/ui": [
    ".",
    "./envelope",
    "./eq",
    "./harmony",
    "./controls",
    "./pitch",
    "./keyboard",
    "./fretboard",
    "./signal",
    "./stage",
    "./status",
    "./timeline",
    "./package.json",
  ],
  "@webmusic/score": [
    ".",
    "./io",
    "./io/load",
    "./io/formats",
    "./io/worker-client",
    "./io/worker-protocol",
    "./io/worker",
    "./view",
    "./view/headless",
    "./view/render",
    "./view/element",
    "./view/auto",
    "./view/global",
    "./play",
    "./play/headless",
    "./play/headless/player",
    "./play/headless/instrument",
    "./play/headless/effect",
    "./play/headless/mixer",
    "./play/headless/modulation",
    "./play/headless/midi",
    "./play/headless/recorder",
    "./play/drivers",
    "./play/element",
    "./play/auto",
    "./play/global",
    "./analyze",
    "./analyze/headless",
    "./analyze/render",
    "./analyze/element",
    "./analyze/auto",
    "./analyze/global",
    "./analyze/worker-client",
    "./analyze/worker-protocol",
    "./analyze/worker",
    "./react",
    "./package.json",
  ],
  "@webmusic/audio": [
    ".",
    "./io",
    "./io/load",
    "./io/formats",
    "./io/worker-client",
    "./io/worker-protocol",
    "./io/worker",
    "./view",
    "./view/headless",
    "./view/render",
    "./view/element",
    "./view/auto",
    "./view/global",
    "./play",
    "./play/headless",
    "./play/headless/player",
    "./play/headless/instrument",
    "./play/headless/effect",
    "./play/headless/mixer",
    "./play/headless/recorder",
    "./play/headless/buffer",
    "./play/drivers",
    "./play/element",
    "./play/auto",
    "./play/global",
    "./analyze",
    "./analyze/headless",
    "./analyze/render",
    "./analyze/element",
    "./analyze/auto",
    "./analyze/global",
    "./analyze/transcribe",
    "./analyze/worker-client",
    "./analyze/worker-protocol",
    "./analyze/worker",
    "./react",
    "./package.json",
  ],
  "@webmusic/bridge": [".", "./component", "./component/element", "./app", "./component/global", "./package.json"],
});

/**
 * Build entries that intentionally have no public export, per package.
 * `worker-url.ts` anchors the analyze worker URL to `dist/analyze/` (entry
 * modules keep a deterministic dist path even when their code is hoisted
 * into chunks). `style.ts` holds the tables of the style contracts, which the
 * UI Kit's root exports: as a file of their own, a bundler leaves them out of
 * a page that takes one presenter from the root.
 */
export const internalBuildEntries = Object.freeze({
  "@webmusic/ui": ["style.ts"],
  "@webmusic/score": ["analyze/worker-url.ts"],
});

/**
 * Capability dependency DAG over each family package's `src/<capability>/`
 * directories. A relative import from capability A into capability B is
 * reviewed here. The package root barrel (`src/index.ts`) is the `root`
 * pseudo-capability.
 */
export const capabilityDependencies = Object.freeze({
  "@webmusic/score": Object.freeze({
    root: ["core"],
    core: [],
    io: ["core"],
    view: ["core", "io"],
    play: ["core", "io"],
    analyze: ["core", "io"],
    react: ["core", "io", "view", "play", "analyze"],
  }),
  "@webmusic/audio": Object.freeze({
    root: ["core"],
    core: [],
    io: ["core"],
    view: ["core", "io", "play"],
    play: ["core", "io"],
    analyze: ["core", "io", "play"],
    react: ["core", "io", "view", "play", "analyze"],
  }),
});

/**
 * Files that only alias another capability's module, by package: each may
 * import its one target, across the capability DAG, and must consist of
 * re-exports alone. None remain: `<audio-meter>`'s names left View with
 * DEC-172.
 */
export const capabilityAliases = Object.freeze({});

/** Domain families with reviewed capability contracts in this checkout. */
export const domainFamilies = Object.freeze(
  Object.keys(capabilityDependencies).map((name) => name.slice('@webmusic/'.length)),
);

/**
 * Feature capabilities (Play, Analyze, View) have four source responsibilities.
 * Document editing is part of View, not a separate capability.
 * `core` is deliberately internal: it is the reusable
 * implementation floor, not an additional semver surface. The capability
 * ROOT is the API (`./api` is not published; `src/api/` stays as the
 * internal implementation the root barrel forwards).
 */
const featureLayersFor = (capabilities) =>
  Object.freeze(
    Object.fromEntries(
      capabilities.map((capability) => [
        capability,
        Object.freeze({
          core: `${capability}/core/index.ts`,
          api: `${capability}/api/index.ts`,
          headless: `${capability}/headless/index.ts`,
          element: `${capability}/element/index.ts`,
        }),
      ]),
    ),
  );

export const requiredFeatureLayers = Object.freeze({
  "@webmusic/score": featureLayersFor(["play", "analyze", "view"]),
  "@webmusic/audio": featureLayersFor(["play", "analyze", "view"]),
});

/**
 * Public entrypoints that deliberately are not dual ESM/CommonJS modules.
 * Their export-map conditions and artifact checks must reflect their runtime
 * shape instead of treating a `default` condition as a JavaScript default
 * export.
 */
export const expectedPublicEntryKinds = Object.freeze({
  "@webmusic/score": Object.freeze({
    "./view/global": "browser-iife",
    "./play/global": "browser-iife",
    "./analyze/global": "browser-iife",
  }),
  "@webmusic/audio": Object.freeze({
    "./view/global": "browser-iife",
    "./play/global": "browser-iife",
    "./analyze/global": "browser-iife",
  }),
  "@webmusic/bridge": Object.freeze({
    "./component/global": "browser-iife",
  }),
});

/** Browser-IIFE global contract per `./…/global` entry, keyed by subpath:
 * the global name the bundle must expose, its define-all function, and
 * representative custom elements the IIFE must register on evaluation. */
export const expectedBrowserGlobals = Object.freeze({
  "@webmusic/score": Object.freeze({
    "./play/global": {
      globalName: "WebMusicScorePlay",
      defineFunction: "defineAllScorePlayElements",
      elements: ["score-player", "score-rack-control", "score-note-input", "score-synth-panel", "score-rack-part", "score-recorder", "score-effect", "score-metronome"],
    },
    "./view/global": {
      globalName: "WebMusicScoreView",
      defineFunction: "defineAllScoreViewElements",
      elements: ["score-view", "score-grid", "score-pitch", "score-live", "score-sheet"],
    },
    "./analyze/global": {
      globalName: "WebMusicScoreAnalyze",
      defineFunction: "defineAllScoreAnalyzeElements",
      elements: ["score-chord", "score-interval", "score-scale", "score-rhythm"],
    },
  }),
  "@webmusic/audio": Object.freeze({
    "./play/global": {
      globalName: "WebMusicAudioPlay",
      defineFunction: "defineAllAudioPlayElements",
      elements: ["audio-player", "audio-playlist", "audio-mixer", "audio-recorder"],
    },
    "./analyze/global": {
      globalName: "WebMusicAudioAnalyze",
      defineFunction: "defineAllAudioAnalyzeElements",
      elements: ["audio-level", "audio-meter", "audio-oscilloscope", "audio-spectrum", "audio-transient"],
    },
    "./view/global": {
      globalName: "WebMusicAudioView",
      defineFunction: "defineAllAudioViewElements",
      elements: ["audio-view", "audio-live", "audio-clip"],
    },
  }),
  // The component runtime in one file (DEC-095). It carries the five
  // packages and registers no element until a page asks it to.
  "@webmusic/bridge": Object.freeze({
    "./component/global": {
      globalName: "WebMusicComponent",
      defineFunction: "defineComponentElement",
      elements: [],
    },
  }),
});

/** Public entries a package root deliberately does not re-export, by package.
 * Kernel's root re-exports every entry except `/react`, which imports React,
 * an optional peer the root must not require (DEC-173). */
export const rootReexportExemptions = Object.freeze({
  "@webmusic/kernel": Object.freeze(["./react"]),
});

/** Exact workspace dependency graph. External implementation dependencies
 * are intentionally outside this policy; workspace package ownership is not.
 * The bridge deliberately peer-depends (required) on both families it
 * bridges, so a single instance of each family wins at the consumer. */
// Kernel is a REQUIRED peer of every family package: cross-package element
// and transport identities require one shared instance. UI is an OPTIONAL
// peer: Headless-only installs do not need it, while callers opting into a
// family's /element or /auto entries install one shared UI instance.
export const expectedWorkspaceDependencies = Object.freeze({
  "@webmusic/kernel": { dependencies: [], optionalPeers: [] },
  "@webmusic/ui": { dependencies: [], optionalPeers: [] },
  "@webmusic/score": {
    dependencies: [],
    optionalPeers: ["@webmusic/ui"],
    requiredPeers: ["@webmusic/kernel"],
  },
  "@webmusic/audio": {
    dependencies: [],
    optionalPeers: ["@webmusic/ui"],
    requiredPeers: ["@webmusic/kernel"],
  },
  "@webmusic/bridge": {
    dependencies: [],
    optionalPeers: ["@webmusic/ui"],
    requiredPeers: ["@webmusic/audio", "@webmusic/kernel", "@webmusic/score"],
  },
});

/** Public entries whose evaluation intentionally performs registration. */
export const expectedSideEffectEntries = Object.freeze({
  "@webmusic/kernel": [],
  "@webmusic/ui": [],
  "@webmusic/score": [
    "./io/worker",
    "./analyze/worker",
    "./view/auto",
    "./view/global",
    "./play/auto",
    "./play/global",
    "./analyze/auto",
    "./analyze/global",
  ],
  "@webmusic/audio": [
    "./view/auto",
    "./view/global",
    "./play/auto",
    "./play/global",
    "./io/worker",
    "./analyze/auto",
    "./analyze/global",
    "./analyze/worker",
  ],
  "@webmusic/bridge": ["./component/global"],
});

/** Build entries allowed to STATICALLY import an optional peer. The rule
 * exists so that ordinary entries stay importable without optional peers
 * installed; an opt-in framework adapter entry is the sanctioned exception —
 * importing `<family>/react` without react present is a caller error by
 * contract. */
export const staticOptionalPeerEntries = Object.freeze({
  // The React readings of Kernel's module contracts (DEC-173).
  "@webmusic/kernel": Object.freeze({
    "react.ts": ["react"],
  }),
  "@webmusic/score": Object.freeze({
    "view/element/index.ts": ["@webmusic/ui"],
    "view/element/auto.ts": ["@webmusic/ui"],
    "play/element/index.ts": ["@webmusic/ui"],
    "play/element/auto.ts": ["@webmusic/ui"],
    "analyze/element/index.ts": ["@webmusic/ui"],
    "analyze/element/auto.ts": ["@webmusic/ui"],
    // The displays take the UI Kit's canvas frame and display palette (DEC-173).
    "analyze/render/index.ts": ["@webmusic/ui"],
    // The note grid composes its toolbar and values card from UI Kit
    // controls (DEC-134), so the render entry and React's wrapper reach it.
    "view/render/index.ts": ["@webmusic/ui"],
    "react/index.tsx": ["react", "@webmusic/ui"],
  }),
  "@webmusic/audio": Object.freeze({
    "view/render/index.ts": ["@webmusic/ui"],
    "view/element/index.ts": ["@webmusic/ui"],
    "view/element/auto.ts": ["@webmusic/ui"],
    "play/element/index.ts": ["@webmusic/ui"],
    "play/element/auto.ts": ["@webmusic/ui"],
    "analyze/element/index.ts": ["@webmusic/ui"],
    "analyze/element/auto.ts": ["@webmusic/ui"],
    // The meter's painters take the UI Kit's display palette (DEC-168).
    "analyze/render/index.ts": ["@webmusic/ui"],
    "react/index.tsx": ["react", "@webmusic/ui"],
  }),
  // A component on a page uses the UI Kit; the components as data do not (DEC-174).
  "@webmusic/bridge": Object.freeze({
    "component/element.ts": ["@webmusic/ui"],
    // An app draws its page and mounts its components on it (DEC-142).
    "app.ts": ["@webmusic/ui"],
  }),
});

/** Entry modules that must remain free of runtime DOM globals. Browser-only
 * adapters plus render/element entries are deliberately not listed. All
 * feature-capability headless entries are code-only domain components: they
 * may calculate values or perform non-visual work, but never own a DOM
 * surface. UI presenter entries intentionally are not DOM-free: they may use
 * a caller-supplied DOM when mounted, while SSR-safe evaluation is covered by
 * package import checks and UI's SSR test. Kernel entries are audited but not
 * yet enforced DOM-free (elements.ts is DOM by design). Bridge's two entries
 * without a page, its API and `/component`, are enforced. */
export const domFreeEntrySources = Object.freeze({
  "@webmusic/kernel": [],
  "@webmusic/ui": [],
  "@webmusic/score": [
    "index.ts",
    "core/index.ts",
    "io/index.ts",
    "io/load.ts",
    "io/formats/index.ts",
    "io/worker-client.ts",
    "io/worker-protocol.ts",
    "play/index.ts",
    "play/core/index.ts",
    "play/api/index.ts",
    "play/headless/index.ts",
    "play/headless/groups/player.ts",
    "play/headless/groups/instrument.ts",
    "play/headless/groups/effect.ts",
    "play/headless/groups/mixer.ts",
    "play/headless/groups/modulation.ts",
    "play/headless/groups/midi.ts",
    "play/headless/groups/recorder.ts",
    "analyze/index.ts",
    "analyze/core/index.ts",
    "analyze/api/index.ts",
    "analyze/headless/index.ts",
    "analyze/worker-client.ts",
    "analyze/worker-protocol.ts",
    "view/index.ts",
    "view/core/index.ts",
    "view/api/index.ts",
    "view/headless/index.ts",
  ],
  "@webmusic/audio": [
    "index.ts",
    "core/index.ts",
    "io/index.ts",
    "io/load.ts",
    "io/formats.ts",
    "view/index.ts",
    "view/core/index.ts",
    "view/api/index.ts",
    "view/headless/index.ts",
    "play/index.ts",
    "play/core/index.ts",
    "play/api/index.ts",
    "play/headless/index.ts",
    "play/headless/groups/player.ts",
    "play/headless/groups/instrument.ts",
    "play/headless/groups/effect.ts",
    "play/headless/groups/mixer.ts",
    "play/headless/groups/recorder.ts",
    "play/headless/groups/buffer.ts",
    // The worker client/protocol pairs are code-only wire plumbing, exactly as
    // on the score side.
    "io/worker-client.ts",
    "io/worker-protocol.ts",
    "analyze/index.ts",
    "analyze/core/index.ts",
    "analyze/api/index.ts",
    "analyze/headless/index.ts",
    "analyze/worker-client.ts",
    "analyze/worker-protocol.ts",
  ],
  // The Bridge's API and its components as data (DEC-174); a component on a
  // page is `/component/element`'s.
  "@webmusic/bridge": [
    "index.ts",
    "component.ts",
  ],
});

/** Known implementation layers that selected public entries must never reach
 * through runtime imports. Paths are relative to the package source root. */
export const forbiddenEntryReachability = Object.freeze({
  "@webmusic/score": {
    "index.ts": ["io/", "view/", "play/", "analyze/", "react/"],
    "io/index.ts": ["io/worker-client.ts", "io/worker-protocol.ts", "io/worker.ts"],
    "play/index.ts": [
      "play/drivers.ts",
      "play/headless/interactive-player.ts",
      "play/headless/rack.ts",
      "play/headless/sound.ts",
      "play/headless/controller.ts",
      "play/element/",
    ],
    "play/core/index.ts": ["play/headless/", "play/element/"],
    "play/api/index.ts": ["play/element/"],
    "play/headless/index.ts": ["play/drivers.ts", "play/element/"],
    "analyze/index.ts": ["analyze/worker-client.ts", "analyze/render/", "analyze/element/"],
    "analyze/core/index.ts": ["analyze/worker-client.ts", "analyze/headless/", "analyze/render/", "analyze/element/"],
    "analyze/api/index.ts": ["analyze/worker-client.ts", "analyze/headless/", "analyze/render/", "analyze/element/"],
    "analyze/headless/index.ts": ["analyze/render/", "analyze/element/"],
    "analyze/render/index.ts": ["analyze/element/"],
    "analyze/worker-client.ts": ["analyze/worker.ts"],
    "analyze/worker-protocol.ts": ["analyze/worker.ts"],
    "view/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/core/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/api/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/headless/index.ts": ["view/render/", "view/element/"],
  },
  "@webmusic/audio": {
    "index.ts": ["io/", "view/", "play/", "analyze/", "react/"],
    "io/index.ts": ["io/worker-client.ts", "io/worker-protocol.ts", "io/worker.ts"],
    "io/load.ts": ["io/worker-client.ts", "io/worker-protocol.ts", "io/worker.ts"],
    "io/formats.ts": ["io/worker-client.ts", "io/worker-protocol.ts", "io/worker.ts"],
    "io/worker-client.ts": ["io/worker.ts"],
    "io/worker-protocol.ts": ["io/worker.ts"],
    "play/index.ts": ["play/drivers.ts", "play/element/", "io/worker-client.ts", "io/worker.ts"],
    "play/core/index.ts": ["play/headless/", "play/element/"],
    "play/api/index.ts": ["play/element/"],
    "play/headless/index.ts": ["play/drivers.ts", "play/element/"],
    "analyze/index.ts": ["analyze/headless/", "analyze/render/", "analyze/element/", "analyze/worker.ts"],
    "analyze/core/index.ts": ["analyze/headless/", "analyze/render/", "analyze/element/"],
    "analyze/api/index.ts": ["analyze/headless/", "analyze/render/", "analyze/element/"],
    "analyze/headless/index.ts": ["analyze/render/", "analyze/element/"],
    "analyze/render/index.ts": ["analyze/element/"],
    "analyze/worker-client.ts": ["analyze/worker.ts"],
    "analyze/worker-protocol.ts": ["analyze/worker.ts"],
    "view/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/core/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/api/index.ts": ["view/render/", "view/headless/", "view/element/"],
    "view/headless/index.ts": ["view/render/", "view/element/"],
  },
  // A building block, a port, a parameter and a modulation are used without a saved project.
  // A block of the browser's own nodes brings nothing of Tone.js along (DEC-234).
  "@webmusic/kernel": {
    "block.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "source.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "signal.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "filter.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "dynamics.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "channel.ts": ["module/project-runtime.ts", "block/tone.ts"],
    "tone.ts": ["module/project-runtime.ts"],
    "port.ts": ["module/project-runtime.ts"],
    "parameter.ts": ["module/project-runtime.ts"],
    "modulation.ts": ["module/project-runtime.ts"],
  },
  "@webmusic/bridge": {
    "index.ts": ["component.ts", "component/", "app.ts", "app/"],
    "component.ts": [
      "app.ts",
      "app/",
      "component/element.ts",
      "component/mount.ts",
      "component/views.ts",
      "component/controls.ts",
      "component/rules.ts",
      "component/skins.ts",
      "component/wam.ts",
      "component/presentation.ts",
      "component/registry.ts",
      "component/arrangement-view.ts",
    ],
  },
});
