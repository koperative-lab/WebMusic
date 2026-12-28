# Publishing

The manual publish procedure for the packages listed by
[scripts/release-packages.mjs](../../scripts/release-packages.mjs).
[RELEASING.md](RELEASING.md) owns the version policy and the boundary with
[archived automation](pipeline-archive/DESIGN.md). Nothing below depends on that automation.

This document does not assert a current registry, tag or deployment state.
Perform the checks below for each release. Track unresolved release work in
[.agents/STATUS.md](../STATUS.md), not in a second status section here.

## Establish release identity

Start from the reviewed checkout that will be published. Inspect its changes
and local tags, and query remote tags separately:

```sh
git status --short
git rev-parse HEAD
git tag --list 'v*'
git ls-remote --tags origin
npm whoami
```

Confirm publish rights to the `@webmusic` scope and satisfy the registry's
current account/authentication requirements. A successful `npm whoami`
identifies the account; it does not prove scope ownership or publish rights.

For each package in the release order, inspect its existing versions and
dist-tags, for example:

```sh
npm view @webmusic/kernel versions --json
npm view @webmusic/kernel dist-tags --json
```

A registry error, authentication failure or unavailable remote is not proof
that a package/version/tag is absent. Establish the intended stable `x.y.z`
version using those results and the manifests. If a version or tag already
exists, inspect what it identifies before proceeding. Do not assume `v0.1.0`
is available, move a tag to a new commit, or attempt to overwrite a published
package version. Reconcile a partially published release against its original
source and package artifacts; use a new shared version for changed artifacts.

If a version change is needed, follow the preparation steps in
[RELEASING.md](RELEASING.md#version-policy). Use a clean reviewed release
commit, including its lockfile, and record its SHA before validation.

The same commit makes the release's documents final. The changelog's heading
"Unreleased" becomes `x.y.z (date)`, and its first lines and those of the release
notes no longer speak of a preparation or say that nothing is published. What
follows from the publication itself waits for it
([after the publication](#after-the-publication)).

## Release gates

A release passes three gates, in this order, on one clean commit. Publication
starts only after all three pass, and only on the owner's explicit instruction.
A change to source, manifests or build outputs after a gate sends the release
back to gate 1 with the new commit.

### Gate 1: CI on the exact commit

Push the release commit and wait for the [CI workflow](../../.github/workflows/ci.yml)
to finish for that SHA. Every job must succeed: quality on both Node versions
(`npm run check`, external install, dependency audit) and the website build.

```sh
release_commit="$(git rev-parse HEAD)"
gh run list --commit "$release_commit" --workflow ci.yml
gh run view <run-id> --json conclusion,jobs
```

A run for another commit, a cancelled run or a re-run that has not finished
does not pass this gate.

### Gate 2: the automated gate on the release checkout

Run from the repository root, on the same commit with a clean tree:

```sh
npm ci
npm run check
npm run docs:build
npm run audit:production
npm run check:external-install
```

`check` builds the packages and checks their source, tests, export maps,
licenses, original demo assets and release
metadata. `docs:build` verifies the
public asset inventory and validates the documentation build. Review changed
media against the [asset provenance and regeneration rules](../../doc/ASSETS.md);
changing manifest hashes alone does not approve replacement files.
Repeat the production audit and external install against the release
checkout. CI also runs external-install and a full dependency audit; the separate
production audit command remains a manual release check.

The external-install check packs the built packages and installs all tarballs
in a temporary project outside every workspace. It enumerates the installed
manifests, imports public ESM and dual CJS entries, and typechecks ESM imports
under `node16` and `bundler` resolution. Optional React peers are installed
for those entries. Kernel additionally checks ESM and CommonJS declarations
under `node16` and `nodenext` with `skipLibCheck: false`, and its pure event/clock
subpaths without DOM types. Both runtime formats check that Kernel's root and
subpaths re-export identical values within that format. UI root and subpath
entries must likewise share presenter identity. A WAV file is loaded through
`@webmusic/audio/io` and admitted by Bridge's project factory in both formats,
including lazy allocation and registration cleanup, and Audio's stretching,
pitch and loudness run from the installed package. This catches packaging
faults hidden by workspace links;
it is not a registry-publication or provenance check. It requires network
access. Add `-- --keep` to retain its temporary project for diagnosis.

### Gate 3: the owner's manual acceptance

The owner runs the [private manual acceptance runner](../DEVELOPMENT.md#private-manual-acceptance-runner)
against the public commit. In `WebMusic-studio`, compile it with
`npm run check:acceptance` and start it with `npm run dev:test` (also available
as `npm run test:manual`). The owner confirms on its first page that the build shows
that version, commit and a clean working tree, and works through the checks on
the minimum environments named in the current device acceptance record. What
fails goes back to the agent in the conversation and is fixed as a new round —
a new commit, which starts again at gate 1 — and the owner re-tests it.

The gate passes when the owner says, in the conversation, that manual
acceptance of that commit is complete. It produces no artifact: no report file
is stored or verified, and no manual result is committed. A merge or a release
then follows only on the owner's explicit instruction.

Do not modify source, manifests or build outputs between the gates and
publication; if they change, the release returns to gate 1.

## Publish order

Use the order owned by
[scripts/release-packages.mjs](../../scripts/release-packages.mjs):

| Step | Package | Directory |
| --- | --- | --- |
| 1 | `@webmusic/kernel` | `packages/kernel` |
| 2 | `@webmusic/ui` | `packages/ui` |
| 3 | `@webmusic/score` | `packages/score` |
| 4 | `@webmusic/audio` | `packages/audio` |
| 5 | `@webmusic/bridge` | `packages/bridge` |

Publish only after all three [release gates](#release-gates) have passed for
the commit being published. Score and Audio may publish in parallel once their
prerequisites are available. Publish the bridge after its peer prerequisites. Check registry
visibility of each prerequisite version before publishing its consumers.

## Per package

From each package directory, review the actual package contents:

```sh
npm pack --dry-run
```

Check the result against the manifest's `files` and `exports`, including all
worker/facade and declaration targets. The intended content is `dist/`,
`README.md`, `LICENSE`, `NOTICE` and the npm-provided `package.json`; in Score,
Audio and Bridge `dist/` also has `THIRD_PARTY_NOTICES.txt`. Cross-package
references must be the reviewed registry semver ranges, not local `file:`
links. The UI package has no dependency on the domain packages or kernel;
Score and Audio declare Kernel as a required peer and UI as an optional visual
peer; Bridge declares Kernel, Score and Audio as required peers and UI as an
optional peer for its `/component/element` and `/app` entries. The package and
release-manifest checks verify the corresponding policy and metadata.

Publish the validated package:

```sh
npm publish --access public
```

The manifests also declare `publishConfig.access: "public"`; retaining the
explicit flag makes the intended access visible in the manual command.
Review the registry response before continuing. After a timeout or ambiguous
response, inspect the exact package version in the registry before retrying;
do not assume the first operation failed.

## Verify and tag the published commit

For each package, query the exact version that was published. Replace the
example values with the package and release version being verified:

```sh
release_package='@webmusic/kernel'
release_version='x.y.z'
npm view "$release_package@$release_version" version dist.integrity dist.tarball --json
npm view "$release_package" dist-tags --json
```

Confirm all release packages are present at the chosen version and intended
dist-tag. Retain the release SHA, validation output and registry responses
with the release record. A registry metadata query alone does not prove the
installed package functions; perform a fresh registry consumer install when
verifying delivery to users, without workspace links.

Before creating a tag, recheck both local and remote tags. If the exact tag
already exists, verify that it identifies the intended release commit and
matches the release record; do not recreate or force-push it. If it does not
exist and the whole release has been verified, create an annotated tag at
the commit that produced the published packages:

```sh
release_version='x.y.z'
release_commit='replace-with-reviewed-release-sha'
git tag -a "v$release_version" "$release_commit" -m "v$release_version"
git push origin "v$release_version"
```

Publishing a package, creating a tag and deploying documentation are separate
operations. The manual procedure does not restore archived release workflows
or deploy the documentation site.

## After the publication

Once the registry and the tag are verified, on the owner's instruction, bring
the release commit to `main` through a pull request, without squashing or
rebasing it, so that the tagged commit is part of `main`. The README and the
`homepage` that npm shows for a package link to files on `main`, and the
[workflow](../../.github/workflows/ci.yml) deploys the documentation from
`main` alone: until both are done, a link can miss its file, and the site
describes the release before. Deploy with a manual run of the workflow on
`main` with `deploy_pages` selected, after the public asset inventory is
reviewed ([release policy](RELEASING.md)).

Then, in commits of their own:

1. Record the commit, the date and the registry's answers in the release notes.
2. In [STATUS](../STATUS.md) name the published release and close its release row;
   in the [release guides](README.md) mark its notes as the current release.
3. Move the Agent Toolkit, as below.

## Move the Agent Toolkit to the release

The Agent Toolkit describes the last published release, so it moves in a
commit of its own after the tag, not in the release commit:

1. Build the documentation at the tagged commit (`npm run docs:build`) and read
   `sourceSnapshot.fingerprints` in `doc/dist/agent-context/manifest.json`.
2. In [agent-context-release.mjs](../../doc/scripts/agent-context-release.mjs)
   set the commit, and for each package its version and the two fingerprints
   read in step 1.
3. Set `release` in [_context.mjs](../../skills/webmusic/scripts/_context.mjs)
   and the version in the skill, its references and evals, the Agent Toolkit
   pages and their tests. `git grep -l "<last version>" -- skills doc CONTRIBUTING.md` lists the files;
   a page that tells how something behaved in an earlier release keeps that
   release's number. Check the names the skill uses against the release: for
   `0.5.0`, `score-pitch-view` becomes `score-pitch`, and Bridge also runs apps.
4. Run `npm test -w webmusic-doc` and `npm run docs:build`.

Until that commit the site's Agent Toolkit compares the checkout with the
release before, which is correct while the new packages are not published.

## The unscoped name

The scoped packages do not require ownership of the unscoped `webmusic` name.
Any naming or meta-package decision belongs in [.agents/DECISIONS.md](../DECISIONS.md)
and any active follow-up in [.agents/STATUS.md](../STATUS.md). This runbook makes
no claim about the name's registry availability or an external support ticket.
