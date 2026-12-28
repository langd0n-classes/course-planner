/**
 * The zone the Term workspace reads dates in. The server resolves it for the Term
 * (first meeting-pattern zone, then Institution zone, then UTC), so the workspace
 * and the previews agree. The browser zone only serves while the Term loads.
 */
export function workspaceTermZone(
  term: { timeZone?: string; meetingPatterns?: readonly { timeZone: string }[] } | null | undefined,
  browserZone: string,
): string {
  return term?.timeZone ?? term?.meetingPatterns?.[0]?.timeZone ?? browserZone;
}
