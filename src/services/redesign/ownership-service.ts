import { DomainInvariantError, NotFoundError } from "./errors";
import type { RedesignTx } from "./types";

export function assertOwnedByInstructor(
  instructorId: string,
  ownerInstructorId: string | null | undefined,
  notFoundMessage: string,
) {
  if (!ownerInstructorId || ownerInstructorId !== instructorId) {
    throw new NotFoundError(notFoundMessage);
  }
}

export async function getOwnedCourseForInstructor(
  tx: RedesignTx,
  instructorId: string,
  courseId: string,
) {
  const course = await tx.course.findUnique({
    where: { id_instructorId: { id: courseId, instructorId } },
  });
  if (!course) {
    throw new NotFoundError("Course not found");
  }
  return course;
}

/**
 * Takes the Term row lock until the transaction ends. Term activation and
 * Activity adoption both take it first, so one waits for the other and then
 * reads the lifecycle state the winner committed. Read the Term after this call.
 */
export async function lockTermRow(tx: RedesignTx, termId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM terms WHERE id = ${termId}::uuid FOR UPDATE`;
}

export async function getOwnedTermForInstructor(
  tx: RedesignTx,
  instructorId: string,
  termId: string,
) {
  const term = await tx.term.findUnique({
    where: { id: termId },
    include: {
      course: {
        select: { instructorId: true },
      },
    },
  });
  if (!term) {
    throw new NotFoundError("Term not found");
  }
  assertOwnedByInstructor(instructorId, term.course?.instructorId, "Term not found");
  return term;
}

export async function getOwnedTermLearningModuleForInstructor(
  tx: RedesignTx,
  instructorId: string,
  termLearningModuleId: string,
) {
  const termLearningModule = await tx.termLearningModule.findUnique({
    where: { id: termLearningModuleId },
    include: {
      term: {
        include: {
          course: {
            select: { instructorId: true },
          },
        },
      },
    },
  });
  if (!termLearningModule) {
    throw new NotFoundError("Term Learning Module not found");
  }
  assertOwnedByInstructor(
    instructorId,
    termLearningModule.term?.course?.instructorId,
    "Term Learning Module not found",
  );
  return termLearningModule;
}

export async function getOwnedTermActivityForInstructor(
  tx: RedesignTx,
  instructorId: string,
  termActivityId: string,
) {
  const termActivity = await tx.termActivity.findUnique({
    where: { id: termActivityId },
    include: {
      term: {
        include: {
          course: {
            select: { instructorId: true },
          },
        },
      },
    },
  });
  if (!termActivity) {
    throw new NotFoundError("Term Activity not found");
  }
  assertOwnedByInstructor(
    instructorId,
    termActivity.term?.course?.instructorId,
    "Term Activity not found",
  );
  return termActivity;
}

export async function getOwnedSessionForInstructor(
  tx: RedesignTx,
  instructorId: string,
  sessionId: string,
) {
  const session = await tx.session.findUnique({
    where: { id: sessionId },
    include: {
      term: {
        include: {
          course: {
            select: { instructorId: true },
          },
        },
      },
      termLearningModule: {
        select: { id: true, sequence: true, learningModuleId: true },
      },
    },
  });
  if (!session) {
    throw new NotFoundError("Session not found");
  }
  assertOwnedByInstructor(instructorId, session.term?.course?.instructorId, "Session not found");
  return session;
}

export async function getOwnedCoverageForInstructor(
  tx: RedesignTx,
  instructorId: string,
  coverageId: string,
) {
  const coverage = await tx.coverage.findUnique({
    where: { id: coverageId },
    include: {
      session: {
        include: {
          term: {
            include: {
              course: {
                select: { instructorId: true },
              },
            },
          },
        },
      },
    },
  });
  if (!coverage) {
    throw new DomainInvariantError("Coverage not found");
  }
  assertOwnedByInstructor(
    instructorId,
    coverage.session?.term?.course?.instructorId,
    "Coverage not found",
  );
  return coverage;
}

export async function getOwnedAssessmentForInstructor(
  tx: RedesignTx,
  instructorId: string,
  assessmentId: string,
) {
  const assessment = await tx.assessment.findUnique({
    where: { id: assessmentId },
    include: {
      term: {
        include: {
          course: {
            select: { instructorId: true },
          },
        },
      },
      topics: true,
    },
  });
  if (!assessment) {
    throw new DomainInvariantError("Assessment not found");
  }
  assertOwnedByInstructor(
    instructorId,
    assessment.term?.course?.instructorId,
    "Assessment not found",
  );
  return assessment;
}

export async function getOwnedCalendarSlotForInstructor(
  tx: RedesignTx,
  instructorId: string,
  calendarSlotId: string,
) {
  const calendarSlot = await tx.calendarSlot.findUnique({
    where: { id: calendarSlotId },
    include: {
      term: {
        include: {
          course: {
            select: { instructorId: true },
          },
        },
      },
    },
  });
  if (!calendarSlot) {
    throw new NotFoundError("Calendar slot not found");
  }
  assertOwnedByInstructor(
    instructorId,
    calendarSlot.term?.course?.instructorId,
    "Calendar slot not found",
  );
  return calendarSlot;
}

export async function getOwnedArtifactForInstructor(
  tx: RedesignTx,
  instructorId: string,
  artifactId: string,
) {
  const artifact = await tx.artifact.findUnique({
    where: { id: artifactId },
    include: {
      session: {
        include: {
          term: {
            include: {
              course: {
                select: { instructorId: true },
              },
            },
          },
        },
      },
      assessment: {
        include: {
          term: {
            include: {
              course: {
                select: { instructorId: true },
              },
            },
          },
        },
      },
      learningModuleVersion: {
        include: {
          learningModule: {
            include: {
              course: {
                select: { instructorId: true },
              },
            },
          },
        },
      },
      topicVersion: {
        include: {
          topic: {
            include: {
              course: {
                select: { instructorId: true },
              },
            },
          },
        },
      },
    },
  });
  if (!artifact) {
    throw new DomainInvariantError("Artifact not found");
  }

  const ownerInstructorId =
    artifact.session?.term?.course?.instructorId ??
    artifact.assessment?.term?.course?.instructorId ??
    artifact.learningModuleVersion?.learningModule?.course?.instructorId ??
    artifact.topicVersion?.topic?.course?.instructorId;
  assertOwnedByInstructor(instructorId, ownerInstructorId, "Artifact not found");

  return artifact;
}

/**
 * The Activity Type version adoption rule: a Course offers only the versions it
 * has enabled, including a pinned older version. Term Activity adoption and
 * meeting patterns both use it.
 */
export async function assertActivityTypeVersionEnabledForCourse(
  tx: RedesignTx,
  courseId: string,
  activityTypeVersionId: string,
) {
  const enabled = await tx.courseActivityTypeVersion.findUnique({
    where: { courseId_activityTypeVersionId: { courseId, activityTypeVersionId } },
  });
  assertEnabledActivityTypeVersion(Boolean(enabled));
}

export function assertEnabledActivityTypeVersion(enabled: boolean) {
  if (!enabled) {
    throw new DomainInvariantError("Activity Type version not enabled for the Term's Course");
  }
}

/**
 * A meeting pattern needs an Activity Type version the instructor owns, whose
 * type is in the meeting family, and that the Course enables. Calendar preview
 * and apply and named-Term setup all call this one check.
 */
export async function assertMeetingPatternTypeVersion(
  tx: RedesignTx,
  input: { instructorId: string; courseId: string; activityTypeVersionId: string },
) {
  const type = await tx.activityTypeVersion.findUnique({
    where: { id: input.activityTypeVersionId },
    include: { activityType: { select: { instructorId: true, behaviorFamily: true } } },
  });
  if (!type || type.activityType?.instructorId !== input.instructorId) {
    throw new NotFoundError("Activity Type version not found");
  }
  if (type.activityType.behaviorFamily !== "meeting") {
    throw new DomainInvariantError("Meeting patterns need a meeting Activity Type");
  }
  await assertActivityTypeVersionEnabledForCourse(tx, input.courseId, input.activityTypeVersionId);
}
