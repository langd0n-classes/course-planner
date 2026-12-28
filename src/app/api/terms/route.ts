import { NotFoundError } from "@/services/redesign/errors";
import { ConcurrencyConflictError } from "@/services/redesign/errors";
import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { ok, created, badRequest, notFound, unauthorized, conflict } from "@/lib/api-helpers";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { toTermDto } from "@/lib/redesign-serializers";
import { createTermSchema } from "@/lib/redesign-schemas";
import { DomainInvariantError, getOwnedCourse } from "@/services/redesign";
import {
  applyTermCreation,
  type CreateTermInput,
  previewTermCreation,
} from "@/services/redesign/term-service";
import type {
  CalendarSlotCandidateDto,
  CreateTermRequest,
  CreateTermResponse,
  ListTermsResponse,
} from "@/lib/redesign-contract";

export type { CreateTermRequest, CreateTermResponse, ListTermsResponse };

export async function GET(request: NextRequest) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  const courseId = request.nextUrl.searchParams.get("courseId");
  if (courseId) {
    try {
      await getOwnedCourse(prisma, instructor.id, courseId);
    } catch (error) {
      if (error instanceof DomainInvariantError) return notFound(error.message);
      throw error;
    }
  }

  const terms = await prisma.term.findMany({
    where: {
      course: { instructorId: instructor.id },
      ...(courseId ? { courseId } : {}),
    },
    orderBy: { startDate: "asc" },
  });
  return ok({ terms: terms.map(toTermDto) } satisfies ListTermsResponse);
}

export async function POST(request: NextRequest) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  const body = await request.json();
  const parsed = createTermSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest("Invalid request", parsed.error.flatten().fieldErrors);
  }

  try {
    const base = {
      instructorId: instructor.id,
      courseId: parsed.data.courseId,
      institutionId: parsed.data.institutionId,
      academicCalendarId: parsed.data.academicCalendarId,
      code: parsed.data.code,
      name: parsed.data.name,
      ...(parsed.data.startFrom && { startFrom: parsed.data.startFrom }),
      ...(parsed.data.startingPlanToken && { startingPlanToken: parsed.data.startingPlanToken }),
    };
    // The schema guarantees one of the two request shapes.
    const input: CreateTermInput = parsed.data.institutionTerm
      ? { ...base, institutionTerm: parsed.data.institutionTerm, meetingPatterns: parsed.data.meetingPatterns! }
      : {
          ...base,
          startDate: parsed.data.startDate!,
          endDate: parsed.data.endDate!,
          meetingPattern: parsed.data.meetingPattern,
        };

    if (parsed.data.mode === "preview") {
      const preview = await previewTermCreation(prisma, input);
      return ok({
        kind: "preview",
        calendarSlotCandidates: preview.calendarSlotCandidates.map(toCalendarSlotCandidateDto),
        conflicts: preview.conflicts,
        warnings: preview.warnings,
        ...(preview.startingPlan && { startingPlan: preview.startingPlan }),
        ...(preview.calendarSource
          ? {
              calendarSource: preview.calendarSource,
              scheduleEffects: (preview.scheduleEffects ?? []).map((effect) => ({
                date: effect.date,
                label: effect.label,
                actualWeekday: effect.actualWeekday,
                effectiveWeekday: effect.effectiveWeekday,
                meets: effect.meets,
                gained: effect.gained,
                skipped: effect.skipped,
                blockedBy: effect.blockedBy,
              })),
              skippedMeetings: preview.skippedMeetings ?? [],
            }
          : {}),
      } satisfies CreateTermResponse);
    }

    const applied = await applyTermCreation(prisma, input);
    return created({
      kind: "applied",
      term: toTermDto(applied.term),
      calendarSlotCount: applied.calendarSlotCount,
      warnings: applied.warnings,
    } satisfies CreateTermResponse);
  } catch (error) {
    if (error instanceof ConcurrencyConflictError) return conflict(error.message);
    if (error instanceof DomainInvariantError) {
      return error instanceof NotFoundError ? notFound(error.message) : badRequest(error.message);
    }
    throw error;
  }
}

function toCalendarSlotCandidateDto(candidate: {
  date: Date;
  slotType: CalendarSlotCandidateDto["slotType"];
  label: string | null;
  source: string;
  academicCalendarEventId: string | null;
  meetingRoleKeys: string[];
  meetingRoleLabels: string[];
  instructionalCapacity: CalendarSlotCandidateDto["instructionalCapacity"];
  capacitySource: CalendarSlotCandidateDto["capacitySource"];
  capacityReason: string | null;
  provenance: CalendarSlotCandidateDto["provenance"];
}): CalendarSlotCandidateDto {
  return {
    date: candidate.date.toISOString().slice(0, 10),
    slotType: candidate.slotType,
    label: candidate.label,
    source: candidate.source,
    academicCalendarEventId: candidate.academicCalendarEventId,
    meetingRoleKeys: candidate.meetingRoleKeys,
    meetingRoleLabels: candidate.meetingRoleLabels,
    instructionalCapacity: candidate.instructionalCapacity,
    capacitySource: candidate.capacitySource,
    capacityReason: candidate.capacityReason,
    provenance: candidate.provenance,
  };
}
