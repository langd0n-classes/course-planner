import type { NextRequest } from "next/server";
import { badRequest, notFound, ok, unauthorized } from "@/lib/api-helpers";
import prisma from "@/lib/prisma";
import { findAuthenticatedInstructor } from "@/lib/redesign-auth";
import { termCalendarExceptionPreviewSchema } from "@/lib/redesign-schemas";
import { DomainInvariantError, NotFoundError } from "@/services/redesign/errors";
import { previewTermCalendarException } from "@/services/redesign/term-calendar-exception-service";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const instructor = await findAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();
  const { id } = await params;
  const parsed = termCalendarExceptionPreviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid request", parsed.error.flatten().fieldErrors);
  try {
    return ok(await previewTermCalendarException(prisma, { ...parsed.data, instructorId: instructor.id, termId: id }));
  } catch (error) {
    if (error instanceof NotFoundError) return notFound(error.message);
    if (error instanceof DomainInvariantError) return badRequest(error.message);
    throw error;
  }
}
