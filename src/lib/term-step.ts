/** Places in the Term workspace that a link can open, as `/terms/<id>?step=<step>`. */
export const TERM_STEPS = ["class-days", "activities", "meetings", "milestones", "attention", "activate"] as const;
export type TermStep = (typeof TERM_STEPS)[number];

export function parseTermStep(value: string | string[] | undefined): TermStep | undefined {
  return TERM_STEPS.find((step) => step === value);
}

export function termStepHref(termId: string, step: TermStep): string {
  return `/terms/${termId}?step=${step}`;
}
