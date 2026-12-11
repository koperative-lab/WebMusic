import {createHash} from 'node:crypto';

const owners = {
  '@webmusic/kernel': 'platform/kernel', '@webmusic/ui': 'packages/ui',
  '@webmusic/score': 'packages/score', '@webmusic/audio': 'packages/audio',
  '@webmusic/bridge': 'bridges/score-audio',
};
const hash = (value) => /^[a-f0-9]{64}$/.test(value ?? '');

/**
 * The documentation context describes the checkout it was built from: a
 * source snapshot of the five packages, and how each compares with the last
 * release. Returns how the scripts name it, or undefined for a release
 * context.
 */
export function sourceContextReference(manifest) {
  const snapshot = manifest.sourceSnapshot;
  if (!snapshot) return undefined;
  if (manifest.release || snapshot.adapter !== 'source' || snapshot.verification !== 'working-tree-source-and-manifest-sha256' || !Array.isArray(snapshot.fingerprints) || snapshot.fingerprints.length !== Object.keys(owners).length) {
    throw new Error('Unsupported source snapshot. Update the skill and the context together.');
  }
  if (Object.keys(snapshot.packages ?? {}).length !== Object.keys(owners).length) throw new Error('Incomplete source package metadata.');
  for (const [name, directory] of Object.entries(owners)) {
    const records = snapshot.fingerprints.filter((entry) => entry?.name === name);
    const record = records[0];
    if (records.length !== 1 || record.directory !== directory || typeof record.version !== 'string' || !record.version || record.version !== snapshot.packages[name] || !hash(record.sourceSha256) || !hash(record.manifestSha256)) {
      throw new Error(`Incomplete source snapshot for ${name}.`);
    }
  }
  const revision = createHash('sha256').update(`${JSON.stringify(snapshot.fingerprints, null, 2)}\n`).digest('hex');
  if (!hash(snapshot.revision) || snapshot.revision !== revision) throw new Error('Source snapshot fingerprint mismatch. Refresh the complete context.');
  const comparison = snapshot.releaseComparison?.packages ?? {};
  const changed = Object.keys(owners).filter((name) => comparison[name] !== true);
  return `source snapshot ${snapshot.revision} (${changed.length ? `changed since the last release: ${changed.join(', ')}; check the installed declarations` : 'equal to the last release'})`;
}
