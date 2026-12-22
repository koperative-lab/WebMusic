// The last release: all five packages at 0.4.0, published from the commit
// below and tagged `v0.4.0` (2026-12-01). Runtime `src/` fingerprints hash
// every source file of each package; manifest fingerprints hash its
// package.json as parsed JSON with sorted top-level keys and only
// devDependencies omitted. Nested order, including conditional exports,
// remains significant. They were computed from the tagged tree, and checked
// against the method by reproducing the 0.1.0 fingerprints this baseline
// replaced. Build verification needs neither Git history nor private notes.
// `directory` names where a package lives in this checkout. In the tagged
// tree Kernel was `platform/kernel` and Bridge `bridges/score-audio`; a
// source fingerprint names files below `src/` only, and a manifest's
// `repository.directory` is part of its fingerprint.
// Review contract changes explicitly; never refresh these fingerprints
// merely to silence a mismatch — change them when a release is published.
export const releaseBaseline = Object.freeze({
  "commit": "fc5b139f0dc129921995ed9d920bc53b41e68879",
  "packages": [
    {
      "name": "@webmusic/kernel",
      "version": "0.4.0",
      "directory": "packages/kernel",
      "manifestSha256": "ba36d592b6bac83254ebc0f14180226a5f472b4610161c8040ce2d0253fbbb51",
      "sourceSha256": "702cccb99675681d29ddce6cf9a61f6028df7db4d47328532d4d36033331eb4e"
    },
    {
      "name": "@webmusic/ui",
      "version": "0.4.0",
      "directory": "packages/ui",
      "manifestSha256": "e161dd237841ab004e19cf0d9c193a4eeecdc29549bab3e0c82a59436fbbf57f",
      "sourceSha256": "3650e255b41a5363ab74925c1f09da9156a6c58a9501a00605a7803d21cff5bc"
    },
    {
      "name": "@webmusic/score",
      "version": "0.4.0",
      "directory": "packages/score",
      "manifestSha256": "b89b470fa09db5ddb581f2a280489e89ae5756f830bc5e01fcde2181f8f9b9cf",
      "sourceSha256": "9e080d69f55da70976582a0f221f829fd7217a46c8917708c1e73701f748f4b2"
    },
    {
      "name": "@webmusic/audio",
      "version": "0.4.0",
      "directory": "packages/audio",
      "manifestSha256": "b84cbe58b6eda9336b766192e6f4d7e0a9df699f6c0a6442a2d624454b4ec890",
      "sourceSha256": "4e7cfb3d24b96bb95786ad65a7b074c07fcfb15b78bc0dc2a4d2f7fd113dc13d"
    },
    {
      "name": "@webmusic/bridge",
      "version": "0.4.0",
      "directory": "packages/bridge",
      "manifestSha256": "9a5a1dc232ddaf8b0e3d38e4d20e6a01f94a5698cbc939fbe318c3790d5cfc7d",
      "sourceSha256": "6410dfe8e3b289fbdbceb2f8f944ee3a29ec337418555153bed6acec1c205d7a"
    }
  ]
});
