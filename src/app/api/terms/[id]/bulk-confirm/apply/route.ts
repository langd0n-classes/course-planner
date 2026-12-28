import type { NextRequest } from "next/server";
import { badRequest, conflict, notFound, ok, unauthorized } from "@/lib/api-helpers";
import prisma from "@/lib/prisma";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { termBulkConfirmApplyRequestSchema } from "@/lib/redesign-schemas";
import { ConcurrencyConflictError, DomainInvariantError, NotFoundError } from "@/services/redesign/errors";
import { applyTermBulkConfirm } from "@/services/redesign/term-bulk-confirm-service";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();
  const { id } = await params;
  const parsed = termBulkConfirmApplyRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid request", parsed.error.flatten().fieldErrors);
  try {
    return ok(await applyTermBulkConfirm(prisma, { ...parsed.data, instructorId: instructor.id, termId: id }));
  } catch (error) {
    if (error instanceof NotFoundError) return notFound(error.message);
    if (error instanceof ConcurrencyConflictError) return conflict(error.message);
    if (error instanceof DomainInvariantError) return badRequest(error.message);
    throw error;
  }
}
