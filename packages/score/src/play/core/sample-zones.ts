// Choosing a sample for a note. Stateless, so it is the API's (DEC-165); the
// range sampler in Headless plays with it. `chooseZone` advances the
// round-robin count the caller passes, and keeps none of its own.

/** Select a key/velocity zone, rotating equally matching alternates. */
export function chooseZone<
  Zone extends {loKey: number; hiKey: number; loVel: number; hiVel: number},
>(
  zones: ReadonlyArray<Zone>,
  midi: number,
  velocity: number,
  roundRobin: Map<string, number> = new Map(),
): Zone | undefined {
  const coversKey = (zone: Zone) => midi >= zone.loKey && midi <= zone.hiKey;
  const pool: number[] = [];
  for (let index = 0; index < zones.length; index += 1) {
    const zone = zones[index];
    if (coversKey(zone) && velocity >= zone.loVel && velocity <= zone.hiVel) {
      pool.push(index);
    }
  }
  if (pool.length === 0) {
    for (let index = 0; index < zones.length; index += 1) {
      if (coversKey(zones[index])) pool.push(index);
    }
  }
  if (pool.length === 0) return undefined;
  if (pool.length === 1) return zones[pool[0]];

  const key = pool.join(',');
  const count = roundRobin.get(key) ?? 0;
  roundRobin.set(key, count + 1);
  return zones[pool[count % pool.length]];
}

/** Resampling ratio from a zone root key to the requested MIDI pitch. */
export function playbackRateFor(rootKey: number, midi: number, tuneCents = 0): number {
  return Math.pow(2, (midi - rootKey) / 12) * Math.pow(2, tuneCents / 1200);
}
