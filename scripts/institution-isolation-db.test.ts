import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import db from "@/lib/prisma";
import { createAcademicCalendar, createInstitution, listInstitutionsForInstructor } from "@/services/redesign";
import { loadDemoCourse } from "@/services/redesign/demo-course-service";
import { assertSeedForceAllowed } from "../prisma/seed-guard";

describe.skipIf(process.env.INSTITUTION_ISOLATION_DB_TEST !== "1")("Institutions are private to their creator in Postgres", () => {
  const run = randomUUID();
  let ownerId: string;
  let otherId: string;
  let demoInstitutionId: string;
  let demoName: string;

  beforeAll(async () => {
    assertSeedForceAllowed(process.env.DATABASE_URL, process.env.SEED_FORCE_DATABASE);
    ownerId = (await db.instructor.create({ data: { email: `isolation-owner-${run}@example.test`, name: "Owner" } })).id;
    otherId = (await db.instructor.create({ data: { email: `isolation-other-${run}@example.test`, name: "Other" } })).id;
    const { courseId } = await loadDemoCourse(db, ownerId);
    const link = await db.courseInstitution.findFirstOrThrow({ where: { courseId }, include: { institution: true } });
    demoInstitutionId = link.institutionId;
    demoName = link.institution.name;
  }, 300_000);

  afterAll(() => db.$disconnect());

  it("gives a second instructor a separate Institution for another instructor's demo name", async () => {
    const mine = await createInstitution(db, { instructorId: otherId, name: demoName });
    expect(mine.created).toBe(true);
    expect(mine.id).not.toBe(demoInstitutionId);
    expect(await db.institution.count({ where: { name: demoName } })).toBe(2);
    expect(await db.instructorInstitution.findMany({ where: { institutionId: demoInstitutionId } }))
      .toMatchObject([{ instructorId: ownerId }]);
    expect((await listInstitutionsForInstructor(db, otherId)).map((row) => row.id)).toEqual([mine.id]);
    expect((await listInstitutionsForInstructor(db, ownerId)).map((row) => row.id)).toEqual([demoInstitutionId]);
  });

  it("refuses the second instructor a calendar write on the first one's Institution", async () => {
    const calendarsBefore = await db.academicCalendar.count({ where: { institutionId: demoInstitutionId } });
    await expect(createAcademicCalendar(db, {
      instructorId: otherId, institutionId: demoInstitutionId, name: "Intruder", academicYear: "2026-27",
    })).rejects.toThrow();
    expect(await db.academicCalendar.count({ where: { institutionId: demoInstitutionId } })).toBe(calendarsBefore);
  });

  it("lets two instructors hold same-named Institutions and a repeat demo load keeps the owner's", async () => {
    const name = `Shared name ${run}`;
    const first = await createInstitution(db, { instructorId: ownerId, name });
    const second = await createInstitution(db, { instructorId: otherId, name });
    expect(second.id).not.toBe(first.id);
    const again = await createInstitution(db, { instructorId: ownerId, name });
    expect(again.id).not.toBe(first.id);
    const { courseId } = await loadDemoCourse(db, ownerId);
    const link = await db.courseInstitution.findMany({ where: { courseId } });
    expect(link.map((row) => row.institutionId)).toEqual([demoInstitutionId]);
    const terms = await db.term.findMany({ where: { courseId }, select: { institutionId: true } });
    expect(terms.length).toBeGreaterThan(0);
    expect(new Set(terms.map((term) => term.institutionId))).toEqual(new Set([demoInstitutionId]));
  });

  it("leaves the demo Course alone on a repeat load when the owner's membership is inactive", async () => {
    const owner = await db.instructor.create({ data: { email: `isolation-inactive-${run}@example.test`, name: "Inactive" } });
    const { courseId } = await loadDemoCourse(db, owner.id);
    const link = await db.courseInstitution.findFirstOrThrow({ where: { courseId } });
    await db.instructorInstitution.update({
      where: { instructorId_institutionId: { instructorId: owner.id, institutionId: link.institutionId } },
      data: { status: "inactive" },
    });
    const termsBefore = await db.term.count({ where: { courseId } });
    expect(await loadDemoCourse(db, owner.id)).toEqual({ courseId, created: false });
    expect(await db.term.count({ where: { courseId } })).toBe(termsBefore);
    expect(await db.courseInstitution.findMany({ where: { courseId } })).toHaveLength(1);
  });
});
