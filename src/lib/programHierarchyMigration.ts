import {
  type ProgramContainerRole,
  type ProgramRecord,
  buildProgramHierarchyIndex,
  normalizeProgramRecord,
  partitionProgramsIntoPathways,
  resolveProgramContainerRole,
} from './programHierarchy';

export interface ProgramRoleMigrationChange {
  programId: string;
  title: string;
  previousContainerRole: ProgramContainerRole;
  proposedContainerRole: ProgramContainerRole;
  previousSortOrder: number;
  proposedSortOrder: number;
  reason: string;
}

export interface StudentSeriesMigrationChange {
  studentId: string;
  studentName: string;
  previousEnrolledSeriesIds: string[];
  proposedEnrolledSeriesIds: string[];
  proposedSeriesProgressionKeys: string[];
  standaloneProgramIds: string[];
  reason: string;
}

export interface HierarchySeriesMigrationPlan {
  dryRun: boolean;
  generatedAt: string;
  version: 'JDI-SERIES-HIERARCHY-MIGRATION-V1';
  programChanges: ProgramRoleMigrationChange[];
  studentChanges: StudentSeriesMigrationChange[];
  unchangedProgramCount: number;
  unchangedStudentCount: number;
  /** Non-destructive rollback payload capturing previous field values for every record that would be updated. */
  rollbackSnapshot: {
    programs: Array<{
      programId: string;
      containerRole: ProgramContainerRole;
      sortOrder: number;
    }>;
    students: Array<{
      studentId: string;
      enrolledSeriesIds: string[] | null;
      seriesProgression: Record<string, any> | null;
    }>;
  };
}

/**
 * Generates an explicit, idempotent dry-run migration plan for classifying existing containers
 * into explicit `branch` vs `series` roles and backfilling `enrolledSeriesIds` / `seriesProgression`
 * on existing student records WITHOUT overwriting administrator-configured values or mutating history.
 *
 * Pure and safe: never writes to Firestore automatically.
 */
export function generateSeriesHierarchyMigrationPlan(input: {
  rawPrograms: Array<{ id: string; data: Record<string, any> } | ProgramRecord>;
  rawStudents?: Array<{ id: string; data?: Record<string, any> } & Record<string, any>>;
  dryRun?: boolean;
}): HierarchySeriesMigrationPlan {
  const dryRun = input.dryRun !== false;
  const normalizedPrograms: ProgramRecord[] = input.rawPrograms.map((item) => {
    if ('data' in item && item.data && typeof item.data === 'object' && !('nodeType' in item)) {
      return normalizeProgramRecord(item.id, item.data);
    }
    const rec = item as ProgramRecord;
    return normalizeProgramRecord(rec.id, rec as any);
  });

  const index = buildProgramHierarchyIndex(normalizedPrograms);
  const programChanges: ProgramRoleMigrationChange[] = [];
  const rollbackPrograms: HierarchySeriesMigrationPlan['rollbackSnapshot']['programs'] = [];
  let unchangedProgramCount = 0;

  for (const prog of normalizedPrograms) {
    if (prog.isArchived) {
      unchangedProgramCount += 1;
      continue;
    }

    const inferredRole = resolveProgramContainerRole(prog, index);
    const needsRoleBackfill =
      (prog.nodeType === 'CONTAINER' || prog.nodeType === 'HYBRID') &&
      prog.containerRole !== inferredRole &&
      (prog.containerRole === null || prog.containerRole === undefined);

    const needsSortOrderBackfill =
      !prog.hasExplicitSortOrder &&
      typeof prog.stageNumber === 'number' &&
      prog.stageNumber > 0 &&
      prog.sortOrder !== prog.stageNumber;

    if (!needsRoleBackfill && !needsSortOrderBackfill) {
      unchangedProgramCount += 1;
      continue;
    }

    const proposedRole = needsRoleBackfill ? inferredRole : prog.containerRole ?? null;
    const proposedSortOrder = needsSortOrderBackfill ? prog.stageNumber : prog.sortOrder;

    const reasons: string[] = [];
    if (needsRoleBackfill) {
      reasons.push(
        `Backfill explicit containerRole="${proposedRole}" based on current child structure.`
      );
    }
    if (needsSortOrderBackfill) {
      reasons.push(
        `Backfill explicit sortOrder=${proposedSortOrder} from legacy stageNumber=${prog.stageNumber}.`
      );
    }

    programChanges.push({
      programId: prog.id,
      title: prog.title,
      previousContainerRole: prog.containerRole ?? null,
      proposedContainerRole: proposedRole,
      previousSortOrder: prog.sortOrder,
      proposedSortOrder,
      reason: reasons.join(' '),
    });

    rollbackPrograms.push({
      programId: prog.id,
      containerRole: prog.containerRole ?? null,
      sortOrder: prog.sortOrder,
    });
  }

  // Build updated index using proposed container roles for accurate student pathway partitioning
  const projectedPrograms = normalizedPrograms.map((prog) => {
    const ch = programChanges.find((c) => c.programId === prog.id);
    return ch
      ? {
          ...prog,
          containerRole: ch.proposedContainerRole,
          sortOrder: ch.proposedSortOrder,
          hasExplicitSortOrder: true,
        }
      : prog;
  });
  const projectedIndex = buildProgramHierarchyIndex(projectedPrograms);

  const studentChanges: StudentSeriesMigrationChange[] = [];
  const rollbackStudents: HierarchySeriesMigrationPlan['rollbackSnapshot']['students'] = [];
  let unchangedStudentCount = 0;

  for (const rawStudent of input.rawStudents || []) {
    const stuId = String(rawStudent.id || '').trim();
    if (!stuId) continue;
    const data =
      rawStudent.data && typeof rawStudent.data === 'object' ? rawStudent.data : rawStudent;

    const existingSeriesIds: string[] = Array.isArray(data.enrolledSeriesIds)
      ? data.enrolledSeriesIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : [];
    const existingSeriesProg =
      data.seriesProgression && typeof data.seriesProgression === 'object'
        ? (data.seriesProgression as Record<string, any>)
        : null;

    const assignedCandidates = new Set<string>();
    const arrayFields = [
      data.selectedProgramIds,
      data.assignedProgramIds,
      data.assignedTrackIds,
      data.assignedStageProgramIds,
      data.enrolledRootProgramIds,
    ];
    for (const arr of arrayFields) {
      if (Array.isArray(arr)) {
        arr.forEach((v: unknown) => {
          const clean = String(v || '').trim();
          if (clean && projectedIndex.byId.has(clean)) assignedCandidates.add(clean);
        });
      }
    }
    if (data.programId && projectedIndex.byId.has(String(data.programId))) {
      assignedCandidates.add(String(data.programId));
    }

    const partitioned = partitionProgramsIntoPathways(assignedCandidates, projectedIndex);
    const proposedSeriesIds = partitioned.enrolledSeriesIds;

    const sameSeriesSet =
      existingSeriesIds.length === proposedSeriesIds.length &&
      proposedSeriesIds.every((id) => existingSeriesIds.includes(id));

    const missingProgressionKeys = proposedSeriesIds.filter(
      (sid) => !existingSeriesProg || !existingSeriesProg[sid]
    );

    if (sameSeriesSet && missingProgressionKeys.length === 0) {
      unchangedStudentCount += 1;
      continue;
    }

    studentChanges.push({
      studentId: stuId,
      studentName: String(data.fullName || data.studentName || data.name || stuId),
      previousEnrolledSeriesIds: existingSeriesIds,
      proposedEnrolledSeriesIds: proposedSeriesIds,
      proposedSeriesProgressionKeys: missingProgressionKeys,
      standaloneProgramIds: partitioned.standalonePrograms.map((p) => p.id),
      reason: `Populate series-scoped pathway context (${proposedSeriesIds.length} series, ${partitioned.standalonePrograms.length} standalone) while preserving existing completion history.`,
    });

    rollbackStudents.push({
      studentId: stuId,
      enrolledSeriesIds: Array.isArray(data.enrolledSeriesIds) ? [...existingSeriesIds] : null,
      seriesProgression: existingSeriesProg ? { ...existingSeriesProg } : null,
    });
  }

  return {
    dryRun,
    generatedAt: new Date().toISOString(),
    version: 'JDI-SERIES-HIERARCHY-MIGRATION-V1',
    programChanges,
    studentChanges,
    unchangedProgramCount,
    unchangedStudentCount,
    rollbackSnapshot: {
      programs: rollbackPrograms,
      students: rollbackStudents,
    },
  };
}
