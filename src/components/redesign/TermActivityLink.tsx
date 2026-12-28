"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Id } from "@/lib/redesign-contract";

type OpenTermActivity = (termActivityId: Id, trigger: HTMLElement) => void;

const TermActivityLinkContext = createContext<OpenTermActivity | null>(null);

/** Lets any finding list open a Term Activity in the workspace's inspector, without threading a callback. */
export function TermActivityLinkProvider({ open, children }: { open: OpenTermActivity | undefined; children: ReactNode }) {
  return <TermActivityLinkContext.Provider value={open ?? null}>{children}</TermActivityLinkContext.Provider>;
}

/**
 * Wraps links that sit inside an unapplied preview. Opening an Activity replaces the open inspector and
 * drops the preview, so the link asks first.
 */
export function GuardPreviewLinks({ children }: { children: ReactNode }) {
  const open = useContext(TermActivityLinkContext);
  const guarded: OpenTermActivity | undefined = open
    ? (id, trigger) => {
      if (window.confirm("Opening this Activity closes the change you are previewing. Open it anyway?")) open(id, trigger);
    }
    : undefined;
  return <TermActivityLinkProvider open={guarded}>{children}</TermActivityLinkProvider>;
}

/** An Activity's name. It opens the Activity when the workspace provides a way to; otherwise it is plain text. */
export default function TermActivityLink({ termActivityId, title }: { termActivityId: Id; title: string }) {
  const open = useContext(TermActivityLinkContext);
  if (!open) return <span>{title}</span>;
  return (
    <button type="button" onClick={(event) => open(termActivityId, event.currentTarget)}
      className="min-h-6 min-w-6 text-left font-medium text-sky-800 underline">
      {title}
    </button>
  );
}
