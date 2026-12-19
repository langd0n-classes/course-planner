"use client";

import { useRef, useState, type ButtonHTMLAttributes } from "react";
import type { Id } from "@/lib/redesign-contract";

export type ItemControl = (activityId: Id, key: string, visibleLabel: string) => ButtonHTMLAttributes<HTMLButtonElement> & {
  "data-event-key": string;
  "data-event-activity-id": Id;
};

export type OpenCalendarItem = (activityId: Id, trigger: HTMLElement) => void;

export function useCalendarItemInspector() {
  const [openActivityId, setOpenActivityId] = useState<Id | null>(null);
  const calendarRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const opener = useRef<{ activityId: Id; trigger: HTMLElement; key: string | undefined } | null>(null);

  const openItem: OpenCalendarItem = (activityId, trigger) => {
    opener.current = { activityId, trigger, key: trigger.dataset.eventKey };
    setOpenActivityId(activityId);
  };

  function close(restoreFocus = true) {
    const source = opener.current;
    opener.current = null;
    setOpenActivityId(null);
    if (!restoreFocus) return;
    // Delivery or a layout change can replace the original control.
    window.setTimeout(() => {
      if (opener.current) return;
      const nodes = [...(calendarRef.current?.querySelectorAll<HTMLElement>("[data-event-key]") ?? [])];
      const candidates = [
        source?.trigger,
        source?.key ? nodes.find((node) => node.dataset.eventKey === source.key) : undefined,
        ...nodes.filter((node) => source && node.dataset.eventActivityId === source.activityId),
        headingRef.current,
      ];
      for (const node of candidates) {
        if (!node?.isConnected) continue;
        node.focus();
        if (document.activeElement === node) break;
      }
    }, 0);
  }

  return { openActivityId, openItem, close, calendarRef, headingRef };
}
