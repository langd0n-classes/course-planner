import { NextRequest } from "next/server";
import { readJsonBody } from "@/lib/request-json";
import prisma from "@/lib/prisma";
import { badRequest, created, notFound, ok, unauthorized } from "@/lib/api-helpers";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { findOrCreateInstitutionTermSchema } from "@/lib/redesign-schemas";
import {
  DomainInvariantError,
  findOrCreateInstitutionTerm,
  listInstitutionTerms,
  NotFoundError,
} from "@/services/redesign";
import type {
  FindOrCreateInstitutionTermRequest,
  FindOrCreateInstitutionTermResponse,
  ListInstitutionTermsResponse,
} from "@/lib/redesign-contract";

export type {
  FindOrCreateInstitutionTermRequest,
  FindOrCreateInstitutionTermResponse,
  ListInstitutionTermsResponse,
};

const NOT_MEMBER = "Term Institution must be valid for the Instructor";

// Named terms stored in an Institution's shared Academic Calendar. Any
// instructor with an active membership at the Institution can list them or
// add one; membership gives no access to another instructor's Courses.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();
  const { id } = await params;

  try {
    const terms = await listInstitutionTerms(prisma, instructor.id, id);
    return ok({ terms } satisfies ListInstitutionTermsResponse);
  } catch (error) {
    if (error instanceof NotFoundError) return notFound(error.message);
    if (error instanceof DomainInvariantError) {
      return error.message === NOT_MEMBER ? notFound("Academic Calendar not found") : badRequest(error.message);
    }
    throw error;
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();
  const { id } = await params;
  const json = await readJsonBody(request);
  if (json.response) return json.response;
  const parsed = findOrCreateInstitutionTermSchema.safeParse(json.data);
  if (!parsed.success) {
    return badRequest("Invalid request", parsed.error.flatten().fieldErrors);
  }

  try {
    const result = await findOrCreateInstitutionTerm(prisma, {
      instructorId: instructor.id,
      academicCalendarId: id,
      ...parsed.data,
    });
    const body = result satisfies FindOrCreateInstitutionTermResponse;
    return result.created ? created(body) : ok(body);
  } catch (error) {
    if (error instanceof NotFoundError) return notFound(error.message);
    if (error instanceof DomainInvariantError) {
      // A non-member sees the same answer as a missing calendar.
      return error.message === NOT_MEMBER ? notFound("Academic Calendar not found") : badRequest(error.message);
    }
    throw error;
  }
}
