import type { TermScheduleEffectDto } from "@/lib/redesign-contract";
import { WEEKDAY_NAMES } from "./InstitutionTermPicker";

function overrideText(override: NonNullable<TermScheduleEffectDto["courseOverride"]>) {
  if (override.movedTo) return `the usual meeting moved to ${override.movedTo} by a course exception (Replace: ${override.label})`;
  return `${override.label}, a course override (${override.action === "add" ? "Add" : "Replace"})`;
}

/** What each teaching-day swap does to the course's meetings. */
export default function ScheduleEffectList({ effects }: { effects: TermScheduleEffectDto[] }) {
  if (effects.length === 0) return <p className="mt-1 text-xs text-slate-500">No teaching-day swaps in this term.</p>;
  return (
    <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
      {effects.map((effect) => (
        <li key={effect.date}>
          {effect.date} ({WEEKDAY_NAMES[effect.actualWeekday]}) follows the {WEEKDAY_NAMES[effect.effectiveWeekday]} schedule:{" "}
          {effect.blockedBy
            ? `no meetings (${effect.blockedBy})`
            : effect.courseOverride
              ? overrideText(effect.courseOverride)
              : [
                effect.gained.length > 0 ? `adds ${effect.gained.join(", ")}` : null,
                effect.skipped.length > 0 ? `skips the usual ${effect.skipped.join(", ")}` : null,
                effect.gained.length === 0 && effect.skipped.length === 0
                  ? effect.meets.length > 0 ? `${effect.meets.join(", ")} as usual` : "no meetings"
                  : null,
              ].filter(Boolean).join("; ")}
        </li>
      ))}
    </ul>
  );
}
