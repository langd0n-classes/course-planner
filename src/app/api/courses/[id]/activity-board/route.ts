import type { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { notFound, ok, unauthorized } from "@/lib/api-helpers";
import { getAuthenticatedInstructor } from "@/lib/redesign-auth";
import type { CourseActivityBoardResponse } from "@/lib/redesign-contract";
import {
  toActivityDto,
  toActivityVersionDto,
  toActivityVersionTopicActionWithSiblingsDto,
  toActivityVersionLearningModuleScopeDto,
  toCourseEffortSizeDto,
} from "@/lib/redesign-serializers";
import { DomainInvariantError, readCourseActivityBoard } from "@/services/redesign";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instructor = await getAuthenticatedInstructor(prisma);
  if (!instructor) return unauthorized();

  try {
    const { activities, effortSizes, actionsByVersionId, topicIdsByVersionId, activityIdsByVersionId } =
      await readCourseActivityBoard(prisma, instructor.id, id);
    return ok({
      activities: activities.map((activity) => {
        const version = activity.currentVersion;
        return {
          activity: toActivityDto(activity),
          currentVersion: version ? toActivityVersionDto(version) : null,
          topicActions: version ? (actionsByVersionId.get(version.id) ?? []).map(toActivityVersionTopicActionWithSiblingsDto) : [],
          learningModuleScopes: version?.learningModuleScopes.map(toActivityVersionLearningModuleScopeDto) ?? [],
        };
      }),
      effortSizes: effortSizes.map(toCourseEffortSizeDto),
      topicIdsByVersionId,
      activityIdsByVersionId,
    } satisfies CourseActivityBoardResponse);
  } catch (error) {
    if (error instanceof DomainInvariantError) return notFound(error.message);
    throw error;
  }
}
