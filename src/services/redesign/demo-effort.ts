import { Prisma } from "@prisma/client";
import { batches, createInBatches } from "./db-batches";
import { demoEffort, demoProjectEffortParts } from "./demo-exemplar-content";
import type { RedesignTx } from "./types";

// Only called for a newly imported demo, before Activity adoption. Repeat loads
// preserve instructor changes to vocabulary and estimates.
export async function seedDemoEffort(tx: RedesignTx, courseId: string) {
  await tx.courseEffortSize.createMany({
    data: [
      {
        courseId,
        scale: "student",
        label: "Small",
        minMinutes: 30,
        maxMinutes: 45,
        sequence: 0,
      },
      {
        courseId,
        scale: "student",
        label: "Medium",
        minMinutes: 60,
        maxMinutes: 120,
        sequence: 1,
      },
      {
        courseId,
        scale: "student",
        label: "Large",
        minMinutes: 180,
        maxMinutes: 300,
        sequence: 2,
      },
    ],
  });
  const reading = await tx.courseEffortPartKind.create({
    data: { courseId, label: "Reading", sequence: 0 },
  });
  const practice = await tx.courseEffortPartKind.create({
    data: { courseId, label: "Practice", sequence: 1 },
  });
  const versions: {
    id: string;
    activity: { stableCode: string };
    courseworkDetail?: object | null;
    assessmentDetail?: object | null;
  }[] = await tx.activityVersion.findMany({
    where: { activity: { courseId } },
    include: { courseworkDetail: true, assessmentDetail: true, activity: { select: { stableCode: true } } },
    orderBy: { id: "asc" },
  });
  type Estimate = { id: string; min: number; max: number };
  const coursework: Estimate[] = [];
  const assessments: Estimate[] = [];
  const parts = [];
  for (const version of versions) {
    const effort = demoEffort.get(version.activity.stableCode);
    if (!effort) continue;
    const [min, max] = effort;
    const estimate = { id: version.id, min, max };
    if (version.courseworkDetail) coursework.push(estimate);
    else if (version.assessmentDetail) assessments.push(estimate);
    if (version.activity.stableCode === "ACT-TEAM-PROJECT") {
      parts.push(...demoProjectEffortParts.map((part, sequence) => ({
        ...part, sequence, activityVersionId: version.id, partKindId: sequence === 0 ? reading.id : practice.id,
      })));
    }
  }
  for (const { table, estimates } of [
    { table: Prisma.sql`coursework_activity_versions`, estimates: coursework },
    { table: Prisma.sql`assessment_activity_versions`, estimates: assessments },
  ]) {
    for (const batch of batches(estimates)) {
      const values = Prisma.join(batch.map(row => Prisma.sql`(${row.id}::uuid, ${row.min}::integer, ${row.max}::integer)`));
      await tx.$executeRaw(Prisma.sql`
        UPDATE ${table} AS target
        SET effort_min_minutes = source.min, effort_max_minutes = source.max
        FROM (VALUES ${values}) AS source(id, min, max)
        WHERE target.activity_version_id = source.id
      `);
    }
  }
  await createInBatches(tx.activityVersionEffortPart, parts);
}
