# Messages, objects and controls

> **2026-11-24, DEC-097.** The packages hold no objects. What this document
> calls an object is, in the packages, a Headless class or an API function
> with options by name; Kernel `/objects` and argument text in `config.args`
> are gone, and object names and their typed text are Studio's.
> [Package forms](PACKAGE-FORMS.md) owns that contract and lists each module's
> name and home. The text below keeps the design reasoning and the object
> vocabulary it was written in; read an object's name there as Studio's word
> for the module, and the Kernel, Score and Audio references for members.

Status: implemented, published in `0.4.0`
([DEC-075](../DECISIONS.md#dec-075--messages-are-a-kernel-port-family-objects-and-controls-build-on-them)).
Layers and public entries: Kernel `/module` (the `message` port family and
message clocks), Kernel `/message` (the modules this document calls objects)
and UI Kit `/controls` (single-value controls).
Source: [packages/kernel/src/module/message.ts](../../packages/kernel/src/module/message.ts),
[packages/kernel/src/message/](../../packages/kernel/src/message/) and
[packages/ui/src/controls.ts](../../packages/ui/src/controls.ts).
Owning references: [Kernel API](../../doc/src/content/docs/kernel/api/index.mdx) and
[UI Kit controls](../../doc/src/content/docs/uikit/values.mdx).
Delivery owner: [STATUS](../STATUS.md), MSG-01.

Max patches are mostly made of messages: objects pass bangs, numbers, symbols
and lists, and logic objects such as `metro`, `counter`, `select` and
`trigger` decide what happens next. WebMusic's five port families carried
audio, notes, parameter modulation, transport and data sources, but no
general value. This contract adds that family, the objects that use it, and
the UI controls a component's objects show (DEC-074 names the layers; under
DEC-081 these controls are objects, since none is useful alone on a page).

## Message values

A message is a selector and a list of atoms:

```text
Message = { selector, atoms, time? }
Atom    = int | float | symbol | dict | array
```

| Message | Selector | Atoms |
|---|---|---|
| bang | `bang` | none |
| int / float | `int` / `float` | one number atom |
| symbol | `symbol` | one symbol atom: `symbol foo`, or one quoted word |
| list | `list` | two or more atoms, or one leading number |
| anything else | the first word, for example `set` or `stop` | the remaining atoms; none for a lone word |

Ints and floats stay distinct, as in Max: `3` is an int and `3.` or `3.0` is
a float, so `expr`, `/` and `counter` behave predictably. `dict` and `array`
atoms carry JSON values for structured data. `parseMessage` and
`formatMessage` convert to and from message-box text; `$1`…`$9` substitute
the atoms of the message that triggered a message box.

`time` is the logical time of the event in AudioContext seconds. A timed
event (a `metro` tick, a `delay`) carries its scheduled time; an untimed event
(a click, a typed value) has none and means "now". Objects copy the time of
the message that caused an output onto that output, so everything an event
triggers shares its time.

## Ports and order

`MessageOutputPort` and `MessageInputPort` are the `message` family. An output
delivers each message **synchronously and depth first**: the first connected
input, and everything it triggers, finishes before the second input receives
anything. Inputs receive in connection order, which a project records, so the
order is deterministic and saved; `trigger` makes an order explicit, emitting
its outlets from right to left as in Max.

An edit of a running project keeps to it too: after a cord or a module is added,
replaced or removed, every output delivers in the order the document lists its
cords in, as when the file is opened. What stays connected is moved to its
place and not connected again, so a note that is held and a value that waits
for its time go on.

Each object follows Max's hot and cold inlets: the left inlet triggers output,
other inlets store a value for the next trigger.

## Limits on what one message sets off

A graph that feeds back into itself is an ordinary mistake while editing, and
it must not take the page with it. A limit on nesting alone ends only a loop of
one cord: with two, each level delivers twice as often as the one above, so a
branch cut at a depth of 512 leaves as many to go. The limits are therefore on
the whole cascade, everything one message from outside sets off, however many
messages the module it reaches sends for it
([cascade.ts](../../packages/kernel/src/module/cascade.ts)):

| Limit | Value | What it ends |
|---|---|---|
| `MAX_MESSAGE_DEPTH` | 512, or fewer where the call stack is full before | A loop of one cord; the rest of the cascade goes on |
| `MAX_MESSAGE_DELIVERIES` | 200,000, by the work they are: a message counts as one more for each 4 atoms and each 512 characters, where it is sent and at each delivery; a failure counts as 20, a command to the Session and a branch cut for its depth as 1,000 | A loop of several cords, and one of a single cord in which a text or a list grows at each round |
| `MAX_WAITING_MESSAGES` | 100,000 clock events of one module or of one descent, or messages between the page and one thread, of which one counts as one more for each 1,024 characters or bytes, and for each 8 lists or dictionaries in it | A loop through a timer or a script that sends more at each round, or one message that holds more, and a script that sends without end |
| Two seconds in which one cascade held the page | — | A cascade that leads back into itself, or has made more than 1,000 deliveries, and whose deliveries cost far more than others, such as a plot drawn again for each. What costs no more than usual reaches the count long before, also on a slow machine. A few slow listeners, a long score laid out or a dialog, end nothing |

- A cascade that passes a limit delivers nothing more, now or later, and is
  reported once, when it is over, as a `MessageStackOverflowError` whose `limit`
  names the limit. It goes to the handler of the port where it was cut, or of
  the nearest port above that has one, so a module is named. The next message
  finds the graph as it was.
- Every delivery nests in the one before it, so a level takes some of the
  browser's call stack: a kilobyte of about 980 in Chromium. A port puts as few
  calls as it can between two deliveries, and what code gives to `receive` in the
  middle of one, as an app's page does, is a level of its own. A stack that is
  full all the same ends the branch as the depth does.
- Only what one message sets off is limited. Messages from outside, a socket's
  packets or a loop of the host, each begin a cascade of their own and are not
  refused for those before them, unless as many as may wait do so already in the
  module or for the thread they go to.
- Time does not hide a loop. A clock event set for the same moment, less than a
  millisecond away, goes on with what is left of its cascade. A later one has a
  whole budget again but keeps its descent, which ends when it multiplies.
- Nor does a promise. The Session does a command after the message that gave it,
  and what it then says may lead to the next one, with no turn for the page
  between. So what follows from a command goes on with what is left of the
  cascade that gave it, until the page has had a turn. The Session counts the
  command, whoever gives it: its control, an app's action or a listener of the
  host's ([session.ts](../../packages/kernel/src/session.ts)). A loop through
  commands that wait for a player leaves the page its turns and goes on, as one
  through a timer does.
- What a timer sets for itself outside any delivery is no descendant, so a
  metronome outlives a tick that was cut. A loop of one cord that takes time is
  no error and goes on.
- A message clock that has fallen behind works for 100 ms at a time and leaves
  the page 25 ms, and so does the page's end of a script.
- `Metro` keeps an interval and `Line` a grain of at least 1 ms; the values of a
  ramp can be a little closer. Messages are no audio
  signal: a shorter one is not heard as another, and one near zero left the page
  no time.
- What takes memory by its length has a maximum that every browser holds: 179 s
  for a delay, 60 s for a reverb's tail, an hour for a named buffer. A project
  that asks for more gets that, as it does for other values out of range.

Ordinary heavy work stays far below: a list of thousands of steps through
several boxes, or a burst of tens of thousands of messages, uses a fraction of
one budget.

A project connection of kind `message` joins two message ports. A `message`
connection to a parameter endpoint (`param:<id>`) sets that parameter's base
value from the first number of each message, at the message's time.

## Clocks and priority

Timed objects schedule on a `MessageClock`:

| Event | Source | Delivery |
|---|---|---|
| High priority | `metro`, `delay`, `pipe`, `line` | The clock delivers it ahead of its time, within a lookahead window, carrying `time` |
| Low priority | Pointer, keyboard and programmatic input | Delivered at once, without `time` |

`messageClockFor(context)` gives a context's `AudioMessageClock`, which reads the
AudioContext clock and delivers events up to 50 ms early, in time order; `ManualMessageClock` advances by hand
for tests and offline rendering. Objects that make sound use the carried time
exactly: `sig` and `ramp` set a `ConstantSourceNode` with `setValueAtTime` and
`linearRampToValueAtTime`, so their output changes on the scheduled sample. A
`message` connection to a parameter applies at the message's time on the main
thread, so it is accurate to a scheduler period, not a sample.

Timers run on the AudioContext clock, not on Session position: a running
`metro` keeps time whether the transport plays or not. A module that is given the
Session's musical time takes note values such as `4n` and keeps to its beats
([musical time](MUSIC-AUDIO-OBJECTS.md#musical-time)).

## Objects

Kernel `/objects` registers each object as a project plugin
`webmusic.object.<name>@1.0.0`. The record's `config` holds the arguments
(`args`) and, for stateful objects, the live `state`, so an edit that rebuilds
a graph keeps counters, toggles and running timers, and a saved component
reopens as it was. A plugin's module is activated only after its graph
commits and the runtime's listeners have heard of it: `loadbang` fires and
timers start then, so what follows an outlet from that call hears its first
message, and a candidate graph that never commits never emits.

| Group | Objects |
|---|---|
| Time | `loadbang`, `metro`, `delay`, `pipe`, `line` |
| Logic | `counter`, `select`, `route`, `gate`, `switch`, `trigger`, `pack`, `unpack`, `expr`, `scale`, `random`, `print` |
| Message to sound | `sig`, `ramp` (control outputs for modulation cords) |
| Interface | `button`, `toggle`, `number`, `slider`, `dial`, `message`, `menu`, `tab`, `multislider`, `matrix` |

Interface objects hold the value a control shows and expose it through an
`ObjectInterface` (`snapshot`, `subscribe`, `input`). A `set` message changes
the value without output, as in Max. `expr` evaluates a parsed expression and
never calls `eval`.

## Controls

UI Kit `/controls` draws one value each: `mountButton`, `mountToggle`,
`mountNumber`, `mountSlider`, `mountDial`, `mountMessage`, `mountMenu`,
`mountTabs`, `mountMultislider` and `mountMatrix`. Each takes a structural
binding (`snapshot`, a command, optional `subscribe`) and imports no Kernel
type, so the same control works over an object's interface, a store or a
framework. Slider and dial reuse the kit's fader and knob. All follow
[Visual design](VISUAL-DESIGN.md): square, monochrome, one control height,
pressed states inverted, a visible focus ring, no prose. A menu opens its
choices as an adjustment card over a scrim inside a host the caller names, or
steps through them in place when there is none.

## Acceptance scenarios

| ID | Scenario |
|---|---|
| MSG-A1 | `metro 250` → `counter 7` → `select 0` → `button` flashes on every eighth tick, at the tick's time |
| MSG-A2 | `trigger b i f` emits right to left; a fan-out delivers in connection order, depth first |
| MSG-A3 | A message → `filter` frequency cord changes the parameter at the message's time |
| MSG-A4 | `sig` and `ramp` change a modulated parameter on the scheduled sample in an offline render |
| MSG-A5 | A rebuild keeps a running `metro`, a `counter`'s count and a `toggle`'s value; a failed rebuild emits nothing |
| MSG-A6 | Every control is operable by pointer and keyboard, announces its value and follows the visual checklist |
| MSG-A7 | A graph that feeds back into itself, by one cord or several, does not hold the page. A loop without time, also one through Session commands, ends within a second as a rule; one whose deliveries cost much ends with the delivery at which it has held the page for two. One through a timer, a script or a processor leaves the page its turns and ends when it multiplies, in messages or in what one of them holds. One `MessageStackOverflowError` names the module where it was cut, and the next message passes. No message from outside is lost, however many come and however long the page was busy, as long as fewer than `MAX_WAITING_MESSAGES` wait in one module or for one thread |
