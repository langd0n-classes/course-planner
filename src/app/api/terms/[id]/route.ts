import { ConcurrencyConflictError, NotFoundError } from "@/services/redesign/errors";
import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { ok, badRequest, notFound, unauthorized, conflict } from "@/lib/api-helpers";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { toTermDto, toTermMeetingPatternDto } from "@/lib/redesign-serializers";
import { updateTermSchema } from "@/lib/redesign-schemas";
import { DomainInvariantError, getOwnedTermForInstructor, loadTermCalendarSource } from "@/services/redesign";
import { archiveTerm, updateTerm } from "@/services/redesign/term-service";
import { termZone } from "@/services/redesign/term-affects-service";
import type { GetTermResponse, UpdateTermRequest, UpdateTermResponse } from "@/lib/redesign-contract";
import type { RedesignTx } from "@/services/redesign/types";

export type { GetTermResponse, UpdateTermRequest, UpdateTermResponse };

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  let term;
  let meetingPatterns;
  let calendarSource;
  let timeZone;
  try {
    const loaded = await prisma.$transaction(async (tx: RedesignTx) => {
      const owned = await getOwnedTermForInstructor(tx, instructor.id, id);
      const patterns = await tx.termMeetingPattern.findMany({ where: { termId: id }, include: { activityTypeVersion: { select: { activityTypeId: true } } }, orderBy: [{ startsOn: "asc" }, { id: "asc" }] });
      const source = await loadTermCalendarSource(tx, owned);
      const timeZone = await termZone(tx, owned, patterns[0]?.timeZone);
      return { owned, patterns, source, timeZone };
    });
    term = loaded.owned;
    meetingPatterns = loaded.patterns;
    calendarSource = loaded.source;
    timeZone = loaded.timeZone;
  } catch (error) {
    if (error instanceof DomainInvariantError) return notFound(error.message);
    throw error;
  }
  return ok({ term: { ...toTermDto(term), calendarSource, timeZone, meetingPatterns: meetingPatterns.map(toTermMeetingPatternDto) } } satisfies GetTermResponse);
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  const body = await request.json();
  const parsed = updateTermSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest("Invalid request", parsed.error.flatten().fieldErrors);
  }

  try {
    const term = await updateTerm(prisma, id, {
      instructorId: instructor.id,
      academicCalendarId: parsed.data.academicCalendarId,
      code: parsed.data.code,
      name: parsed.data.name,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      meetingPattern: parsed.data.meetingPattern,
    });
    return ok({ term: toTermDto(term) } satisfies UpdateTermResponse);
  } catch (error) {
    if (error instanceof ConcurrencyConflictError) return conflict(error.message);
    if (error instanceof DomainInvariantError) {
      return error instanceof NotFoundError ? notFound(error.message) : badRequest(error.message);
    }
    throw error;
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  try {
    const term = await archiveTerm(prisma, instructor.id, id);
    return ok({ term: toTermDto(term) } satisfies UpdateTermResponse);
  } catch (error) {
    if (error instanceof NotFoundError) return notFound(error.message);
    if (error instanceof DomainInvariantError) return conflict(error.message);
    throw error;
  }
}
