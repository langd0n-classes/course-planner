/**
 * The order the Term workspace reads calendar exceptions in. It decides which
 * exception acts first on a date, so every reader of a Term's exceptions uses it.
 */
export const TERM_EXCEPTION_ORDER: (
  { targetDate: "asc" } | { startsAt: "asc" } | { createdAt: "asc" } | { id: "asc" }
)[] = [{ targetDate: "asc" }, { startsAt: "asc" }, { createdAt: "asc" }, { id: "asc" }];
