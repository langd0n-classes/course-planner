import type { NextRequest } from "next/server";
import { badRequest, ok, serverError, unauthorized } from "@/lib/api-helpers";
import prisma from "@/lib/prisma";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import { loadInstructorOverview } from "@/services/redesign/home-overview-service";

function isValidTimeZone(timeZone: string) {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{0,99}$/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  const timeZone = request.nextUrl.searchParams.get("timeZone") ?? "UTC";
  if (!isValidTimeZone(timeZone)) return badRequest("Invalid time zone.");

  try {
    return ok(await loadInstructorOverview(prisma, instructor.id, timeZone));
  } catch (error) {
    console.error("Failed to load instructor overview", error);
    return serverError("Unable to load your course overview.");
  }
}
