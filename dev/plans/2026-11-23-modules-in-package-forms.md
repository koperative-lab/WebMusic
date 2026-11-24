# Moving what a graph places into the packages' three forms — 2026-11-23

Implementation plan for
[DEC-097](../DECISIONS.md#dec-097--the-packages-hold-modules-as-headless-classes-and-api-an-object-is-studios-name-for-a-module-in-a-graph).
[Package forms](../design/PACKAGE-FORMS.md) owns the contract and its
acceptance scenarios (FORM-A1 to FORM-A8); [STATUS](../STATUS.md) FORM-01
records delivery. This plan owns only the order of work.

## Progress

2026-11-24: steps 1 to 6 and the public half of step 8 are done on the public
branch `package-forms`. Step 2's functions and step 3's classes landed
together, and so did steps 4 to 6, since Score, Audio and the Bridge build
against one Kernel. `gate` and `switch` became classes. The full
`npm run check` was run at the end of the public work rather than after each
step, because its documentation gate requires the reference of every new
entry. The public work was merged into `dev` on the owner's instruction. Step
7 is deferred by the owner while Studio is being changed, so the two
repositories did not merge together as the risks below proposed: Studio runs
only against packages built before the merge until it is moved. Step 9
remains. [STATUS](../STATUS.md) FORM-01 is current.

## Baseline

Public `dev` at `0388167`, prepared as `0.4.0` and not published; private
`WebMusic-studio` `editor-agents` at `6911d3f`. On that baseline:

| Where | What holds object code | Size |
| --- | --- | --- |
| Kernel `/objects` | 24 library definitions, `preset`, `nodes`, 5 device and transport definitions, `makenote`, `poly`, `voice`, `seq`, `js`, the nested `component` with its boundary objects, the multichannel pack pair, and the framework (`objectPlugin`, `parseArgs`, `OBJECT_*`) | about 2,570 lines in 9 files; 7 test files |
| Score `/play/headless` | `createMidiPlugins` over five classes that are already Headless | 200 lines of registration |
| Audio `/play/headless` | `createSamplerPlugins`: `buffer`, `groove`, `record`, `adc` as closures beside `SharedBuffers` | 360 lines |
| Bridge | `createWebMusicProjectPlugins`, and `/component`, which reads `OBJECT_PLUGIN_PREFIX`, `parseArgs` and `objectInterfaceOf` in its manifest, mount and controls code | 264 and about 3,040 lines |
| Working tree, uncommitted | A `webmusic.wavetable` plugin in Bridge, with changes to Kernel note ports, the sequence note sink and Score's wavetable cancellation | 16 files |
| Studio (private) | Its own object catalog, which builds records with `webmusic.object.*` types and `config.args`; files saved that way in the browser | `apps/studio/src/editor/objects.ts` and its callers |

Already in the target form, and the pattern to follow: `SequenceDocument` and
`SequencePlayer`; `MidiNoteSource` and its siblings; `VoiceAllocator`,
`PresetBank`, `ControlMappings` and `ScriptSandbox`; DSP processors.

## Rules for every step

- One step is one round: unit tests that fail without it, the full
  `npm run check`, then the next step. A step leaves the public tree building
  and its own tests green.
- A step moves behavior without changing it. The existing object tests are
  ported to construct the class or call the function directly; a difference in
  behavior is a finding, not a side effect.
- Nothing is published, so no step leaves a compatibility name behind. During
  the work the old and new forms may coexist inside the tree; step 6 removes
  the old one.
- Studio keeps working on the old form until step 7 switches it. Until then
  the public work stays off the checkout Studio links to (open choice 4).
- Each new Headless class and function gets its reference page in the step
  that adds it.

## Steps

### 0. Contract and inventory

Done in this change: DEC-097, the contract, this plan and STATUS FORM-01. Still
to do before step 1: the owner's answers to the four
[open choices](../design/PACKAGE-FORMS.md#open-choices), and one table, added
to the contract, that fixes for every member its target name, its typed
options and its ports, read from source. That table is the checklist for
steps 1 to 5.

### 1. The uncommitted note-port and cancellation changes

Review the working tree's changes to `NoteOutputPort`, `NoteInputPort`, the
sequence note sink's scheduling epoch and `WavetableBackend` cancellation as
what they are — Kernel and Score changes that every note connection uses —
and commit them with their tests, apart from the plugin. The plugin itself is
not committed; step 4 replaces it.

Done when the three test files pass on a clean tree and the working tree holds
only the plugin's own files.

### 2. Kernel: functions and the function adapter

Add the message entry chosen in open choice 1. Move the pure and
operand-holding operators (`select`, `route`, `gate`, `switch`, `trigger`,
`pack`, `unpack`, `scale`, `random`, `expr`, `print`) to exported functions on
values with typed options, add the one Headless adapter that gives a function
message ports, and register their restore factories with structured options.

Done when FORM-A3 holds for these and their ported tests pass.

### 3. Kernel: Headless classes

In order of dependence: timers and counters (`metro`, `delay`, `pipe`, `line`,
`counter`, `loadbang`); control sources (`sig`, `ramp`); values with a control
(`button`, `toggle`, `message`, `multislider`, `matrix`, and the slider and
dial the Bridge defines); the script module; device, network and Session
sources (`gamepad`, `hid`, `oscin`, `oscout`, `transport`); note and voice
modules (`makenote`, `poly`, `voice`), presets (`preset`, `nodes`) and the
multichannel pair in `/module`; nested contexts and their boundary ports as
project structure; and `seq` as a sequence module in `/sequence`.

Done when FORM-A2 holds for each and the project runtime restores them from
structured options.

### 4. Score and Audio

Score: restore registrations with structured options for the five MIDI
classes, and `SoundModule` — any `Sound` with a `notes` input and an `output`
— which takes over the wavetable plugin's occurrence handling, Session
invalidation and export of options. Audio: `buffer`, `groove`, `record` and
`adc` as Headless classes beside `SharedBuffers`, with their registrations.

Done when FORM-A2 holds for each and the wavetable tests pass against
`SoundModule`.

### 5. Bridge

Assemble the standard set from the packages' registrations.
`/component` reads module types and structured options in its manifests,
mount, controls and settings code; the browser bundle and the complete export
are rebuilt on them.

Done when FORM-A4 holds: a restored project and a complete export checked in a
browser.

### 6. Remove the earlier form

Delete Kernel `/objects` and its export map entry, `objectPlugin`,
`parseArgs`, the `OBJECT_*` constants and name lists, and every
`webmusic.object.*` identifier; update `scripts/package-policy.mjs`, the
manifests and the build mappings together; add the architecture check of
FORM-A1 and the refusal of FORM-A5.

Done when FORM-A1 and FORM-A5 hold and `npm run check` passes.

### 7. Studio

In the private repository: the object catalog translates name and argument
text to a module type and options and back; saved files are migrated on open,
keeping a copy of each original; tutorials, templates and the editor
assistant's operations use the new records; the runner's groups L to Q are
updated, and a check is added for typed text, a migrated file and the
wavetable box.

Done when FORM-A6 holds in a browser, on a new file and on a copy of an
existing one. The stored file library is user data: it is backed up before any
browser test, and tests run in a new file.

### 8. Documentation

Reference pages for every class and function in their templates; the Kernel,
Score, Audio and Bridge API pages; the design documents written for DEC-075 to
DEC-078 and DEC-095, section by section; the changelog and the
[0.4.0 notes](../release/0.4.0.md), whose entry table changes with step 6.

Done when FORM-A7 holds and `npm run check:docs` and `npm run docs:build`
pass.

### 9. Release gates

The complete local gate on a clean commit, the name-level comparison with the
published `0.2.0` declarations repeated for the notes, CI on that commit, then
the owner's manual acceptance of the runner's checks (FORM-A8, STATUS
RELEASE-01).

## Risks

- **Behavior drift while moving.** The message objects have Max-like
  conventions (cold inlets, right-to-left output order, integer and float
  typing) that their tests encode. Port the tests first and change no
  convention in this work.
- **Saved Studio files.** Migration is the only step that touches user data.
  It keeps the original, and a file it cannot translate opens unchanged with
  its unresolved modules kept, as an unavailable plugin does today.
- **Two repositories, several agents.** The public change breaks Studio's
  linked build between steps 6 and 7. Doing both on one branch pair in
  separate worktrees, and merging them together, avoids a broken shared
  checkout.
- **Scope.** The contract leaves Components, manifests, messages, routes and
  processors alone. A step that finds it needs to change one of them stops
  and records the reason in STATUS instead.

## Not in this plan

A tempo map, ramps between sequence values, a timeline editor and the other
items STATUS lists as later work under MSG-01, MUS-01, ORG-01, DEVX-01 and
SEQ-01; a rename of the message vocabulary; any change to published `0.2.0`
members beyond those the 0.4.0 notes already list.
