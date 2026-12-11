# Audio and Bridge

Audio adds decoded-clip playback, recording, waveform/spectral views and
analysis. Bridge puts Score and Audio under one Session and runs components
and apps. Both use the same Components, Headless and API + UI choices and
resource-ownership workflow as the rest of the WebMusic Skill, and the same
lookup commands:

```sh
node scripts/list_components.mjs --kind headless
node scripts/get_component_docs.mjs headless/audio/audio-clip-player
node scripts/get_source.mjs element/audio-view
node scripts/get_docs.mjs /bridge/composition/
```

Add `--base-url` with any deployment prefix, or `--context-dir`, to read the
context of another build, such as a local documentation server
(`--base-url http://localhost:4321/`). Keep the complete generated context
from one build together.

Every context identifies the source snapshot of the five packages it was
built from, verifies source and manifest fingerprints and output hashes, and
records package by package whether it equals the `0.4.0` release. Where a
package changed, the pages may describe what the installed `0.4.0` does not
have: read the installed exports and declarations before selecting an API.
