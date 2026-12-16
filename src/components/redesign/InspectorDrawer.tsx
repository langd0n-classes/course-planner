"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function InspectorDrawer({ title, eyebrow, metadata, onClose, children }: {
  title: string;
  eyebrow: ReactNode;
  metadata: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items.at(-1);
    const target = event.shiftKey && document.activeElement === first ? last
      : !event.shiftKey && document.activeElement === last ? first : null;
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#1a1c1b]/30" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}
        className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-[#c0c8c4] bg-white p-5 shadow-xl sm:rounded-l-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-medium tabular-nums text-[#50625b]">{eyebrow}</p>
            <h2 id={titleId} className="mt-1 text-lg font-semibold text-[#1a1c1b]">{title}</h2>
            <p className="mt-1 text-sm tabular-nums text-[#404945]">{metadata}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className="rounded-lg border border-[#c0c8c4] px-3 py-1.5 text-sm font-medium text-[#1a1c1b] hover:bg-[#f3f4f1]">
            Close
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}
