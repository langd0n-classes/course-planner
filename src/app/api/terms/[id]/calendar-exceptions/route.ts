import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { conflict, notFound, ok, unauthorized } from "@/lib/api-helpers";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { toTermCalendarExceptionDto } from "@/lib/redesign-serializers";
import {
  DomainInvariantError,
  listTermCalendarExceptions,
} from "@/services/redesign";
import type { ListTermCalendarExceptionsResponse } from "@/lib/redesign-contract";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();
  const { id } = await params;
  try {
    const exceptions = await listTermCalendarExceptions(prisma, instructor.id, id);
    return ok({
      exceptions: exceptions.map(toTermCalendarExceptionDto),
    } satisfies ListTermCalendarExceptionsResponse);
  } catch (error) {
    if (error instanceof DomainInvariantError) return notFound(error.message);
    throw error;
  }
}

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const route = `/api/terms/${id}/calendar-exceptions`;
  return conflict(`Use POST ${route}/preview and then POST ${route}/apply to change a calendar exception.`);
}
