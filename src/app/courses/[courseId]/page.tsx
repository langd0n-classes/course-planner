import CourseWorkspacePage from "@/components/redesign/CourseWorkspacePage";

export default async function CoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ activity?: string | string[] }>;
}) {
  const { courseId } = await params;
  const { activity } = await searchParams;
  return (
    <CourseWorkspacePage
      courseId={courseId}
      {...(typeof activity === "string" && activity ? { initialActivityId: activity } : {})}
    />
  );
}
