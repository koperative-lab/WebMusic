import type {ScoreDiagnostic} from '../../diagnostics';

interface Entry {
  readonly severity: ScoreDiagnostic['severity'];
  readonly message: string;
  readonly details: Set<string>;
  readonly location?: ScoreDiagnostic['location'];
  count: number;
  more: boolean;
}

/**
 * One diagnostic for each kind of thing that is not kept, however often a file
 * has it, with the first few names and the first place.
 */
export class AbcDiagnostics {
  private readonly entries = new Map<string, Entry>();

  add(code: string, message: string, options: {detail?: string; severity?: ScoreDiagnostic['severity']; location?: ScoreDiagnostic['location']} = {}): void {
    let entry = this.entries.get(code);
    if (!entry) this.entries.set(code, entry = {severity: options.severity ?? 'warning', message, details: new Set(), location: options.location, count: 0, more: false});
    entry.count += 1;
    if (options.detail === undefined || entry.details.has(options.detail)) return;
    if (entry.details.size < 8) entry.details.add(options.detail.slice(0, 40));
    else entry.more = true;
  }

  toArray(): readonly ScoreDiagnostic[] {
    return Object.freeze([...this.entries].map(([code, {severity, message, details, more, count, location}]) => ({
      code, severity, format: 'abc' as const,
      message: `${message}${details.size ? `: ${[...details].join(', ')}${more ? ' and others' : ''}` : ''}${count > 1 ? ` (${count} occurrences)` : ''}`,
      ...(location ? {location} : {}),
    })));
  }
}
