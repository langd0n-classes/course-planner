import TermWorkspacePage from "@/components/redesign/TermWorkspacePage";
import { parseTermStep } from "@/lib/term-step";

export default async function TermPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const [{ id }, { step }] = await Promise.all([params, searchParams]);
  const parsedStep = parseTermStep(step);
  // A new step on the same Term starts fresh, so its panel opens.
  return <TermWorkspacePage key={`${id}:${parsedStep ?? ""}`} termId={id} step={parsedStep} />;
}
