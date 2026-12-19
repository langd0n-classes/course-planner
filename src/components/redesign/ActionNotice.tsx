import Link from "next/link";
import type { ReactNode } from "react";
import GapNotice from "./GapNotice";

export type NoticeAction = { label: string; expanded?: boolean } & (
  { href: string; onClick?: never } | { onClick: () => void; href?: never }
);

type Resolution = { action: NoticeAction; reason?: never } | { reason: string; action?: never };

export default function ActionNotice({ title, action, reason, children }: {
  title?: string;
  children?: ReactNode;
} & Resolution) {
  const className = "inline-flex min-h-6 min-w-6 items-center font-medium text-[#1e4d40] underline";
  return (
    <GapNotice title={title}>
      {children}
      {action?.href ? <Link className={className} href={action.href}>{action.label}</Link>
        : action?.onClick ? <button type="button" aria-expanded={action.expanded} className={className} onClick={action.onClick}>{action.label}</button>
        : <p>{reason}</p>}
    </GapNotice>
  );
}
