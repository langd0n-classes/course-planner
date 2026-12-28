/**
 * How a delivered revision records that a planned Topic action was not taught,
 * and how a later meeting records that it took the action over. Both live in
 * the Topic action's `provenance` JSON, so no schema change is needed.
 */

type Provenance = unknown;

function asRecord(value: Provenance): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** True when the delivered record says the Topic action was not covered. */
export function isNotCovered(action: { provenance?: Provenance }): boolean {
  const delivery = asRecord(asRecord(action.provenance)?.delivery);
  return delivery?.coverage === "not_covered";
}

/** The meeting a not covered action was carried to, if the record names one. */
export function carriedTo(action: { provenance?: Provenance }): string | null {
  const delivery = asRecord(asRecord(action.provenance)?.delivery);
  return typeof delivery?.carriedTo === "string" ? delivery.carriedTo : null;
}

/** Returns provenance with the coverage marker set or cleared. Other provenance is kept. */
export function withCoverage(provenance: Provenance, covered: boolean, carriedToActivityId?: string | null): Provenance {
  const { delivery: _removed, ...rest } = asRecord(provenance) ?? {};
  void _removed;
  if (covered) return Object.keys(rest).length ? rest : null;
  return {
    ...rest,
    delivery: { coverage: "not_covered", ...(carriedToActivityId ? { carriedTo: carriedToActivityId } : {}) },
  };
}

/** Provenance for a planned action that was carried from a meeting where it was not covered. */
export function carriedProvenance(fromTermActivityId: string, fromRevisionId: string | null): Provenance {
  return { carriedForward: { termActivityId: fromTermActivityId, revisionId: fromRevisionId } };
}

export function carriedFrom(action: { provenance?: Provenance }): { termActivityId: string; revisionId: string | null } | null {
  const carried = asRecord(asRecord(action.provenance)?.carriedForward);
  if (typeof carried?.termActivityId !== "string") return null;
  return { termActivityId: carried.termActivityId, revisionId: typeof carried.revisionId === "string" ? carried.revisionId : null };
}

/** Actions that count toward coverage, order checks and module Topics. */
export function coveredActions<T extends { provenance?: Provenance }>(actions: readonly T[]): T[] {
  return actions.filter((action) => !isNotCovered(action));
}
