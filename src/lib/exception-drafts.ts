import type { Id } from "./redesign-contract";

function draftPrefix(instructorId: Id) {
  return `calendar-exception:${instructorId}:`;
}

export function exceptionDraftKey(instructorId: Id, termId: Id) {
  return draftPrefix(instructorId) + termId;
}

export function clearExceptionDrafts(instructorId: Id) {
  const prefix = draftPrefix(instructorId);
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(prefix)) sessionStorage.removeItem(key);
  }
}
