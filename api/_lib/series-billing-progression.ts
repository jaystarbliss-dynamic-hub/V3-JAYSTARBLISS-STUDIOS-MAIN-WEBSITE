/**
 * Canonical Series-Aware Current-Stage Billing & Automatic Progression Engine.
 *
 * Pure TypeScript (zero Firestore SDK imports) so it runs identically in:
 *   - netlify/functions/billing-admin.ts (Admin Billing & Parent Account Workspace)
 *   - netlify/functions/billing-data.ts (Parent Billing Center)
 *   - src/lib/billingFirestoreFallback.ts (Authenticated Firestore fallback)
 *   - src/components/admin/billing/StudentProgrammeSetup.tsx (Admin setup wizard)
 *   - Unit & regression tests
 *
 * Guarantees:
 *   1. Tutor-completed (`courseProgress`), prior-learning approved (`priorLearningRecognitions`),
 *      and admin-marked (`completedProgramIds`) levels are unified into a single source of truth.
 *   2. When a learner is enrolled in a multi-stage programme/series (e.g. Fullstack Developer),
 *      the full enrolled programme is displayed for context while ONLY the current uncompleted
 *      stage is billed.
 *   3. When a stage is marked completed by a tutor/admin, when a payment is completed with
 *      stage advancement, or when the automatic billing cycle arrives after a paid stage,
 *      billing automatically switches to the next stage and its fee without manual reconfiguration.
 */

import { resolveCatalogProgramFee } from "./billing-responsibility";

export type StageCompletionSource =
  | "TUTOR"
  | "PRIOR_LEARNING"
  | "ADMIN"
  | "PAYMENT_CYCLE";

export interface StageCompletionMeta {
  programId: string;
  source: StageCompletionSource;
  label: string;
  completedAt: string | null;
}

export interface StudentCompletedStagesResult {
  completedIds: Set<string>;
  tutorCompletedIds: Set<string>;
  priorApprovedIds: Set<string>;
  adminCompletedIds: Set<string>;
  metaByProgramId: Map<string, StageCompletionMeta>;
}

export interface ResolvedSeriesStageItem {
  programId: string;
  title: string;
  order: number;
  fee: number;
  isRequired: boolean;
  status: "COMPLETED" | "CURRENT" | "NEXT" | "UPCOMING";
  completionSource: StageCompletionSource | null;
  completionLabel: string | null;
  completedAt: string | null;
}

export interface ResolvedSeriesBillingPathway {
  seriesId: string;
  seriesTitle: string;
  isMultiStageSeries: boolean;
  progressionRule: "sequential" | "flexible";
  orderedStages: ResolvedSeriesStageItem[];
  completedStages: ResolvedSeriesStageItem[];
  completedCount: number;
  totalStages: number;
  currentStage: ResolvedSeriesStageItem | null;
  currentStageIndex: number; // 1-based index of currentStage, or 0 if fully completed
  nextStage: ResolvedSeriesStageItem | null;
  isFullyCompleted: boolean;
}

export interface StudentSeriesBillingResolution {
  completedInfo: StudentCompletedStagesResult;
  seriesPathways: ResolvedSeriesBillingPathway[];
  standaloneStages: ResolvedSeriesStageItem[];
  /** Primary active billable stage across the student's pathways (never a container or completed stage). */
  primaryBillableStage: ResolvedSeriesStageItem | null;
  /** The full enrolled series/programme that owns primaryBillableStage (if multi-stage). */
  primarySeriesPathway: ResolvedSeriesBillingPathway | null;
  /** Map from any stage or series programId to its governing series pathway. */
  pathwayByProgramId: Map<string, ResolvedSeriesBillingPathway>;
  /** All completed stage IDs across tutor, prior-learning, and admin sources. */
  allCompletedStageIds: string[];
}

function normalizeStr(v: unknown): string {
  return String(v ?? "").trim();
}

function toIsoSafe(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") {
    const t = v.trim();
    if (!t) return null;
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (v instanceof Date) {
    return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  }
  if (typeof v === "object" && v !== null) {
    const obj = v as Record<string, any>;
    if (typeof obj.toDate === "function") {
      const d = obj.toDate();
      return d instanceof Date && Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    if (typeof obj.seconds === "number") return new Date(obj.seconds * 1000).toISOString();
    if (typeof obj._seconds === "number") return new Date(obj._seconds * 1000).toISOString();
  }
  return null;
}

function getProgramOrder(p: Record<string, any>): number {
  const candidates = [p.order, p.displayOrder, p.sortOrder, p.sequenceOrder, p.stageOrder];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n)) return n;
  }
  return 9999;
}

function compareCatalogPrograms(a: Record<string, any>, b: Record<string, any>): number {
  const oa = getProgramOrder(a);
  const ob = getProgramOrder(b);
  if (oa !== ob) return oa - ob;
  return normalizeStr(a.title || a.name).localeCompare(normalizeStr(b.title || b.name));
}

function isContainerProgram(p: Record<string, any>): boolean {
  const nodeType = normalizeStr(p.nodeType).toUpperCase();
  if (nodeType === "CONTAINER") return true;
  if (p.isEnrollable === false) return true;
  return false;
}

/**
 * Unifies completed stages across:
 *   1. Tutor/portal `courseProgress` (`status === 'COMPLETED'` or `progress >= 100`)
 *   2. Approved `priorLearningRecognitions` (`status === 'APPROVED'`)
 *   3. Student document fields (`completedProgramIds`, `completedStageProgramIds`, `seriesProgression`)
 */
export function collectStudentCompletedStageInfo(input: {
  student?: Record<string, any> | null;
  courseProgressRecords?: Array<Record<string, any>>;
  priorLearningRecords?: Array<Record<string, any>>;
  catalogByTitle?: Map<string, Record<string, any>>;
}): StudentCompletedStagesResult {
  const completedIds = new Set<string>();
  const tutorCompletedIds = new Set<string>();
  const priorApprovedIds = new Set<string>();
  const adminCompletedIds = new Set<string>();
  const metaByProgramId = new Map<string, StageCompletionMeta>();

  const student = input.student && typeof input.student === "object" ? input.student : {};
  const catalogByTitle = input.catalogByTitle || new Map<string, Record<string, any>>();

  const register = (
    programId: string,
    source: StageCompletionSource,
    label: string,
    completedAt: string | null
  ) => {
    const cleanId = normalizeStr(programId);
    if (!cleanId) return;
    completedIds.add(cleanId);
    if (source === "TUTOR") tutorCompletedIds.add(cleanId);
    else if (source === "PRIOR_LEARNING") priorApprovedIds.add(cleanId);
    else adminCompletedIds.add(cleanId);

    // Prefer TUTOR or PRIOR_LEARNING provenance over generic ADMIN when both exist
    const existing = metaByProgramId.get(cleanId);
    if (
      !existing ||
      (existing.source === "ADMIN" && (source === "TUTOR" || source === "PRIOR_LEARNING"))
    ) {
      metaByProgramId.set(cleanId, { programId: cleanId, source, label, completedAt });
    }
  };

  // 1. Tutor / Portal courseProgress records
  for (const rec of input.courseProgressRecords || []) {
    if (!rec || typeof rec !== "object") continue;
    const st = normalizeStr(rec.status).toUpperCase();
    const progPct = Number(rec.selfProgress ?? rec.progress ?? 0);
    const isCompleted =
      st === "COMPLETED" ||
      st === "PRIOR_LEARNING_APPROVED" ||
      (Number.isFinite(progPct) && progPct >= 100);
    if (!isCompleted) continue;

    let pid = normalizeStr(rec.programId || rec.courseId);
    if (!pid && rec.programTitle) {
      const hit = catalogByTitle.get(normalizeStr(rec.programTitle).toLowerCase());
      if (hit?.id) pid = normalizeStr(hit.id);
    }
    if (!pid) continue;

    const completedAt = toIsoSafe(rec.completedAt || rec.updatedAt);
    if (st === "PRIOR_LEARNING_APPROVED") {
      register(pid, "PRIOR_LEARNING", "Prior learning approved", completedAt);
    } else {
      const byName = normalizeStr(rec.lastUpdatedByName);
      register(
        pid,
        "TUTOR",
        byName ? `Completed (Tutor: ${byName})` : "Completed on portal",
        completedAt
      );
    }
  }

  // 2. Approved Prior Learning Recognitions
  for (const rec of input.priorLearningRecords || []) {
    if (!rec || typeof rec !== "object") continue;
    if (normalizeStr(rec.status).toUpperCase() !== "APPROVED") continue;
    const pid = normalizeStr(rec.programId);
    if (!pid) continue;
    register(
      pid,
      "PRIOR_LEARNING",
      "Prior learning credit",
      toIsoSafe(rec.verifiedAt || rec.updatedAt)
    );
  }

  // 3. Student doc `seriesProgression` completedStageProgramIds
  if (student.seriesProgression && typeof student.seriesProgression === "object") {
    for (const sp of Object.values(student.seriesProgression as Record<string, any>)) {
      if (!sp || typeof sp !== "object") continue;
      const list = Array.isArray(sp.completedStageProgramIds) ? sp.completedStageProgramIds : [];
      for (const id of list) {
        const cleanId = normalizeStr(id);
        if (!cleanId) continue;
        register(cleanId, "TUTOR", "Completed in series", toIsoSafe(sp.updatedAt));
      }
    }
  }

  // 4. Student doc explicit admin/payment completed arrays
  const adminArrays = [
    student.completedProgramIds,
    student.completedStageProgramIds,
    student.historicalProgramIds,
    student.paidStageProgramIds,
  ];
  for (const arr of adminArrays) {
    if (!Array.isArray(arr)) continue;
    for (const id of arr) {
      const cleanId = normalizeStr(id);
      if (!cleanId) continue;
      register(cleanId, "ADMIN", "Marked completed", null);
    }
  }

  return {
    completedIds,
    tutorCompletedIds,
    priorApprovedIds,
    adminCompletedIds,
    metaByProgramId,
  };
}

/**
 * Resolves all multi-stage series pathways and standalone programmes for a student,
 * identifying completed stages (Tutor + Prior Learning + Admin), the SINGLE current
 * billable stage per series, and the next scheduled stage with its fee.
 */
export function resolveStudentSeriesBillingState(input: {
  student?: Record<string, any> | null;
  catalogPrograms: Array<Record<string, any>> | Map<string, Record<string, any>>;
  courseProgressRecords?: Array<Record<string, any>>;
  priorLearningRecords?: Array<Record<string, any>>;
  selectedProgramIdsOverride?: string[];
  extraCompletedIds?: string[];
  teachingMode?: string;
}): StudentSeriesBillingResolution {
  const student = input.student && typeof input.student === "object" ? input.student : {};
  const byId = new Map<string, Record<string, any>>();
  const byTitle = new Map<string, Record<string, any>>();
  const childrenByParent = new Map<string, Array<Record<string, any>>>();

  const rawList: Array<Record<string, any>> =
    input.catalogPrograms instanceof Map
      ? Array.from(input.catalogPrograms.values())
      : Array.isArray(input.catalogPrograms)
        ? input.catalogPrograms
        : [];

  for (const raw of rawList) {
    if (!raw || typeof raw !== "object" || raw.isArchived === true) continue;
    const id = normalizeStr(raw.id);
    if (!id) continue;
    const item: Record<string, any> = { ...raw, id };
    byId.set(id, item);
    const titleKey = normalizeStr(item.title || item.name).toLowerCase();
    if (titleKey) byTitle.set(titleKey, item);
    const parentId = normalizeStr(item.parentProgramId);
    if (parentId) {
      const list = childrenByParent.get(parentId) || [];
      list.push(item);
      childrenByParent.set(parentId, list);
    }
  }

  for (const list of childrenByParent.values()) {
    list.sort(compareCatalogPrograms);
  }

  const completedInfo = collectStudentCompletedStageInfo({
    student,
    courseProgressRecords: input.courseProgressRecords,
    priorLearningRecords: input.priorLearningRecords,
    catalogByTitle: byTitle,
  });

  for (const extraId of input.extraCompletedIds || []) {
    const clean = normalizeStr(extraId);
    if (clean && !completedInfo.completedIds.has(clean)) {
      completedInfo.completedIds.add(clean);
      completedInfo.adminCompletedIds.add(clean);
      completedInfo.metaByProgramId.set(clean, {
        programId: clean,
        source: "ADMIN",
        label: "Marked completed",
        completedAt: null,
      });
    }
  }

  const getDescendantEnrollableStages = (
    parentId: string,
    visited = new Set<string>()
  ): Array<Record<string, any>> => {
    if (visited.has(parentId)) return [];
    visited.add(parentId);
    const direct = childrenByParent.get(parentId) || [];
    const out: Array<Record<string, any>> = [];
    for (const child of direct) {
      const childDescendants = getDescendantEnrollableStages(child.id, new Set(visited));
      if (!isContainerProgram(child) && (childDescendants.length === 0 || normalizeStr(child.nodeType).toUpperCase() === "HYBRID")) {
        out.push(child);
      }
      out.push(...childDescendants);
    }
    return out;
  };

  // Determine anchor IDs for this student
  const anchorIds: string[] = [];
  const addAnchor = (id: unknown) => {
    const clean = normalizeStr(id);
    if (clean && byId.has(clean) && !anchorIds.includes(clean)) {
      anchorIds.push(clean);
    }
  };

  if (Array.isArray(input.selectedProgramIdsOverride)) {
    input.selectedProgramIdsOverride.forEach(addAnchor);
  } else {
    const arraySources = [
      student.selectedProgramIds,
      student.enrolledSeriesIds,
      student.assignedProgramIds,
      student.assignedTrackIds,
      student.enrolledProgramIds,
    ];
    for (const arr of arraySources) {
      if (Array.isArray(arr)) arr.forEach(addAnchor);
    }
    if (student.programId) addAnchor(student.programId);
    if (student.currentBillableProgramId) addAnchor(student.currentBillableProgramId);
    if (Array.isArray(student.enrolledPrograms)) {
      for (const ep of student.enrolledPrograms) {
        if (typeof ep === "string") {
          const hit = byTitle.get(ep.trim().toLowerCase());
          if (hit) addAnchor(hit.id);
        } else if (ep && typeof ep === "object") {
          if (ep.programId) addAnchor(ep.programId);
          else if (ep.id) addAnchor(ep.id);
          else if (ep.title || ep.programName || ep.name) {
            const hit = byTitle.get(normalizeStr(ep.title || ep.programName || ep.name).toLowerCase());
            if (hit) addAnchor(hit.id);
          }
        }
      }
    }
    if (anchorIds.length === 0 && Array.isArray(student.enrolledRootProgramIds)) {
      student.enrolledRootProgramIds.forEach(addAnchor);
    }
  }

  const effectiveMode =
    normalizeStr(input.teachingMode || student.deliveryType || student.teachingMode) ||
    "PUBLIC_GROUP";
  const optionalSet = new Set<string>(
    (Array.isArray(student.optionalProgramIds) ? student.optionalProgramIds : []).map(normalizeStr)
  );
  const excludedSet = new Set<string>(
    (Array.isArray(student.excludedProgramIds) ? student.excludedProgramIds : []).map(normalizeStr)
  );
  const savedSeriesProgMap: Record<string, any> =
    student.seriesProgression && typeof student.seriesProgression === "object"
      ? student.seriesProgression
      : {};

  // Group enrollable stages by their governing series container (parent with multiple stages or explicit containerRole === 'series')
  const findGoverningSeries = (prog: Record<string, any>): Record<string, any> | null => {
    let cur: Record<string, any> | undefined = prog;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const pid = normalizeStr(cur.parentProgramId);
      if (!pid) break;
      const parent = byId.get(pid);
      if (!parent) break;
      const role = normalizeStr(parent.containerRole).toLowerCase();
      const parentChildren = (childrenByParent.get(parent.id) || []).filter(
        (c) => !isContainerProgram(c)
      );
      if (role === "series" || (isContainerProgram(parent) && parentChildren.length >= 2)) {
        return parent;
      }
      cur = parent;
    }
    return null;
  };

  const seriesBuckets = new Map<
    string,
    { seriesProgram: Record<string, any>; stages: Map<string, Record<string, any>> }
  >();
  const standaloneMap = new Map<string, Record<string, any>>();

  const addStageToBucket = (
    stage: Record<string, any>,
    explicitSeries?: Record<string, any> | null
  ) => {
    if (excludedSet.has(stage.id) || isContainerProgram(stage)) return;
    const governing = explicitSeries || findGoverningSeries(stage);
    if (governing) {
      let bucket = seriesBuckets.get(governing.id);
      if (!bucket) {
        bucket = { seriesProgram: governing, stages: new Map() };
        seriesBuckets.set(governing.id, bucket);
      }
      bucket.stages.set(stage.id, stage);
    } else {
      standaloneMap.set(stage.id, stage);
    }
  };

  for (const anchorId of anchorIds) {
    const anchor = byId.get(anchorId);
    if (!anchor || excludedSet.has(anchor.id)) continue;

    const descendants = getDescendantEnrollableStages(anchor.id).filter(
      (d) => !excludedSet.has(d.id)
    );
    if (descendants.length > 0) {
      // If anchor itself is a series container (or branch whose direct children are stages), expand all its stages
      const directLeafChildren = (childrenByParent.get(anchor.id) || []).filter(
        (c) => !isContainerProgram(c)
      );
      const isDirectSeries =
        normalizeStr(anchor.containerRole).toLowerCase() === "series" ||
        directLeafChildren.length >= 2;
      if (isDirectSeries) {
        for (const d of descendants) {
          addStageToBucket(d, anchor);
        }
      } else {
        for (const d of descendants) {
          addStageToBucket(d, findGoverningSeries(d) || (descendants.length >= 2 ? anchor : null));
        }
      }
    } else if (!isContainerProgram(anchor)) {
      // If the student directly selected a stage inside a series, check if the parent series is enrolled
      // or if multiple sibling stages are selected
      const governing = findGoverningSeries(anchor);
      if (governing) {
        addStageToBucket(anchor, governing);
      } else {
        standaloneMap.set(anchor.id, anchor);
      }
    }
  }

  // If a bucket has only 1 stage and that series container itself was NOT directly selected as an anchor,
  // check whether the governing series has sibling stages that should be visible when sequential
  // (ONLY expand full series if the series container itself was selected, OR if student explicitly enrolled in the series).
  const anchorSet = new Set(anchorIds);
  const enrolledSeriesSet = new Set<string>(
    (Array.isArray(student.enrolledSeriesIds) ? student.enrolledSeriesIds : []).map(normalizeStr)
  );
  for (const [seriesId, bucket] of seriesBuckets.entries()) {
    if (anchorSet.has(seriesId) || enrolledSeriesSet.has(seriesId)) {
      for (const stage of getDescendantEnrollableStages(seriesId)) {
        if (!excludedSet.has(stage.id)) {
          bucket.stages.set(stage.id, stage);
        }
      }
    }
  }

  const seriesPathways: ResolvedSeriesBillingPathway[] = [];
  const pathwayByProgramId = new Map<string, ResolvedSeriesBillingPathway>();

  const explicitCurrentBillableId = normalizeStr(
    student.currentBillableProgramId || student.currentStageProgramId
  );

  for (const [seriesId, bucket] of seriesBuckets.entries()) {
    const sortedStageRecs = Array.from(bucket.stages.values()).sort(compareCatalogPrograms);
    if (sortedStageRecs.length === 0) continue;

    const savedState = savedSeriesProgMap[seriesId];
    const preferredStageId = normalizeStr(
      savedState?.currentStageProgramId || explicitCurrentBillableId
    );

    const incompleteRecs = sortedStageRecs.filter(
      (s) => !completedInfo.completedIds.has(s.id)
    );
    const requiredIncompleteRecs = incompleteRecs.filter(
      (s) => s.isRequired !== false && !optionalSet.has(s.id)
    );

    let currentStageRec: Record<string, any> | null = null;
    if (
      preferredStageId &&
      sortedStageRecs.some((s) => s.id === preferredStageId) &&
      !completedInfo.completedIds.has(preferredStageId)
    ) {
      currentStageRec = sortedStageRecs.find((s) => s.id === preferredStageId) || null;
    }
    if (!currentStageRec) {
      currentStageRec = requiredIncompleteRecs[0] || incompleteRecs[0] || null;
    }

    let nextStageRec: Record<string, any> | null = null;
    if (currentStageRec) {
      const curIdx = sortedStageRecs.findIndex((s) => s.id === currentStageRec!.id);
      nextStageRec =
        sortedStageRecs
          .slice(curIdx + 1)
          .find((s) => !completedInfo.completedIds.has(s.id) && s.isRequired !== false && !optionalSet.has(s.id)) ||
        sortedStageRecs
          .slice(curIdx + 1)
          .find((s) => !completedInfo.completedIds.has(s.id)) ||
        null;
    }

    const orderedStages: ResolvedSeriesStageItem[] = sortedStageRecs.map((s, idx) => {
      const isComp = completedInfo.completedIds.has(s.id);
      const compMeta = completedInfo.metaByProgramId.get(s.id) || null;
      const status: ResolvedSeriesStageItem["status"] = isComp
        ? "COMPLETED"
        : currentStageRec?.id === s.id
          ? "CURRENT"
          : nextStageRec?.id === s.id
            ? "NEXT"
            : "UPCOMING";
      return {
        programId: s.id,
        title: normalizeStr(s.title || s.name || `Stage ${idx + 1}`),
        order: idx + 1,
        fee: resolveCatalogProgramFee(s, effectiveMode),
        isRequired: s.isRequired !== false && !optionalSet.has(s.id),
        status,
        completionSource: compMeta?.source || null,
        completionLabel: compMeta?.label || null,
        completedAt: compMeta?.completedAt || null,
      };
    });

    const completedStages = orderedStages.filter((s) => s.status === "COMPLETED");
    const currentStage = orderedStages.find((s) => s.status === "CURRENT") || null;
    const nextStage = orderedStages.find((s) => s.status === "NEXT") || null;

    const pathway: ResolvedSeriesBillingPathway = {
      seriesId,
      seriesTitle: normalizeStr(bucket.seriesProgram.title || bucket.seriesProgram.name || "Series"),
      isMultiStageSeries: orderedStages.length >= 2,
      progressionRule:
        normalizeStr(bucket.seriesProgram.progressionRule).toLowerCase() === "flexible"
          ? "flexible"
          : "sequential",
      orderedStages,
      completedStages,
      completedCount: completedStages.length,
      totalStages: orderedStages.length,
      currentStage,
      currentStageIndex: currentStage ? currentStage.order : 0,
      nextStage,
      isFullyCompleted: orderedStages.length > 0 && completedStages.length === orderedStages.length,
    };

    seriesPathways.push(pathway);
    pathwayByProgramId.set(seriesId, pathway);
    for (const st of orderedStages) {
      pathwayByProgramId.set(st.programId, pathway);
    }
  }

  const standaloneStages: ResolvedSeriesStageItem[] = Array.from(standaloneMap.values())
    .sort(compareCatalogPrograms)
    .map((s, idx) => {
      const isComp = completedInfo.completedIds.has(s.id);
      const compMeta = completedInfo.metaByProgramId.get(s.id) || null;
      return {
        programId: s.id,
        title: normalizeStr(s.title || s.name || `Programme ${idx + 1}`),
        order: idx + 1,
        fee: resolveCatalogProgramFee(s, effectiveMode),
        isRequired: s.isRequired !== false && !optionalSet.has(s.id),
        status: isComp ? "COMPLETED" : "CURRENT",
        completionSource: compMeta?.source || null,
        completionLabel: compMeta?.label || null,
        completedAt: compMeta?.completedAt || null,
      };
    });

  // Pick primary active billable stage (never a container or completed stage!)
  const activeSeriesWithCurrent =
    seriesPathways.find((p) => p.currentStage && p.isMultiStageSeries) ||
    seriesPathways.find((p) => p.currentStage) ||
    null;
  const activeStandalone = standaloneStages.find((s) => s.status !== "COMPLETED") || null;

  const primarySeriesPathway = activeSeriesWithCurrent;
  const primaryBillableStage = activeSeriesWithCurrent?.currentStage || activeStandalone || null;

  return {
    completedInfo,
    seriesPathways,
    standaloneStages,
    primaryBillableStage,
    primarySeriesPathway,
    pathwayByProgramId,
    allCompletedStageIds: Array.from(completedInfo.completedIds),
  };
}

export interface ActiveBillableProgrammeTarget {
  programId: string;
  title: string;
  catalogFee: number;
  seriesId: string | null;
  seriesTitle: string | null;
  isMultiStageSeries: boolean;
  stageOrder: number;
  totalStages: number;
}

/**
 * Returns EVERY currently active (uncompleted) billable programme for a student:
 *  - The active `currentStage` of each enrolled series pathway
 *  - Every non-completed standalone programme
 * Preserves deduplication by programId so multi-programme students can configure
 * distinct agreed fees and distinct tutor payout splits for each active programme.
 */
export function resolveActiveBillableProgrammesFromSeriesState(
  state: StudentSeriesBillingResolution
): ActiveBillableProgrammeTarget[] {
  const seen = new Set<string>();
  const targets: ActiveBillableProgrammeTarget[] = [];

  for (const pathway of state.seriesPathways || []) {
    if (!pathway.currentStage) continue;
    const pid = normalizeStr(pathway.currentStage.programId);
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    targets.push({
      programId: pid,
      title: pathway.currentStage.title,
      catalogFee: pathway.currentStage.fee,
      seriesId: pathway.seriesId,
      seriesTitle: pathway.seriesTitle,
      isMultiStageSeries: pathway.isMultiStageSeries,
      stageOrder: pathway.currentStage.order,
      totalStages: pathway.totalStages,
    });
  }

  for (const stage of state.standaloneStages || []) {
    if (stage.status === "COMPLETED") continue;
    const pid = normalizeStr(stage.programId);
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    targets.push({
      programId: pid,
      title: stage.title,
      catalogFee: stage.fee,
      seriesId: null,
      seriesTitle: null,
      isMultiStageSeries: false,
      stageOrder: stage.order,
      totalStages: 1,
    });
  }

  return targets;
}

/**
 * Evaluates whether an active billing entry inside a multi-stage series should
 * automatically transition to the next stage (either because a tutor/admin marked
 * the current stage completed, OR because the paid stage's billing cycle has arrived).
 */
export function evaluateAutomaticSeriesBillingRollover(params: {
  entryProgramId: string;
  entryIsPaid: boolean;
  entryPaidThroughIso?: string | null;
  autoAdvanceEnabled?: boolean;
  seriesResolution: StudentSeriesBillingResolution;
  now?: Date;
}): {
  shouldSwitch: boolean;
  reason: "STAGE_COMPLETED" | "BILLING_CYCLE_ARRIVED" | "SERIES_CONTAINER_RESOLVED" | null;
  pathway: ResolvedSeriesBillingPathway | null;
  targetStage: ResolvedSeriesStageItem | null;
  nextAfterTargetStage: ResolvedSeriesStageItem | null;
} {
  const {
    entryProgramId,
    entryIsPaid,
    entryPaidThroughIso,
    autoAdvanceEnabled = true,
    seriesResolution,
    now = new Date(),
  } = params;

  const cleanId = normalizeStr(entryProgramId);
  const isGenericPlaceholder = !cleanId || cleanId === "core_program";
  const pathway =
    seriesResolution.pathwayByProgramId.get(cleanId) ||
    (isGenericPlaceholder ? seriesResolution.primarySeriesPathway : null) ||
    null;

  if (!pathway || pathway.orderedStages.length === 0) {
    return {
      shouldSwitch: false,
      reason: null,
      pathway: null,
      targetStage: null,
      nextAfterTargetStage: null,
    };
  }

  // Case 1: Billing entry currently points at the parent series container itself (e.g., "Fullstack Developer")
  // -> Always resolve to the single active current stage!
  if ((cleanId === pathway.seriesId || isGenericPlaceholder) && pathway.currentStage) {
    return {
      shouldSwitch: true,
      reason: "SERIES_CONTAINER_RESOLVED",
      pathway,
      targetStage: pathway.currentStage,
      nextAfterTargetStage: pathway.nextStage,
    };
  }

  const matchedStage = pathway.orderedStages.find((s) => s.programId === cleanId);
  if (!matchedStage) {
    return {
      shouldSwitch: false,
      reason: null,
      pathway: null,
      targetStage: null,
      nextAfterTargetStage: null,
    };
  }

  // Case 2: Tutor/admin marked this stage COMPLETED -> switch immediately to current uncompleted stage
  if (matchedStage.status === "COMPLETED" && pathway.currentStage && pathway.currentStage.programId !== cleanId) {
    return {
      shouldSwitch: true,
      reason: "STAGE_COMPLETED",
      pathway,
      targetStage: pathway.currentStage,
      nextAfterTargetStage: pathway.nextStage,
    };
  }

  // Case 3: Current stage was PAID and its billing cycle end date has arrived -> auto-advance to nextStage!
  if (autoAdvanceEnabled && entryIsPaid && entryPaidThroughIso) {
    const endMs = Date.parse(entryPaidThroughIso);
    if (Number.isFinite(endMs) && endMs <= now.getTime()) {
      const idx = pathway.orderedStages.findIndex((s) => s.programId === cleanId);
      const nextStage =
        idx >= 0
          ? pathway.orderedStages.slice(idx + 1).find((s) => s.status !== "COMPLETED") || null
          : pathway.nextStage;
      if (nextStage) {
        const nextIdx = pathway.orderedStages.findIndex((s) => s.programId === nextStage.programId);
        const subsequent =
          nextIdx >= 0
            ? pathway.orderedStages.slice(nextIdx + 1).find((s) => s.status !== "COMPLETED") || null
            : null;
        return {
          shouldSwitch: true,
          reason: "BILLING_CYCLE_ARRIVED",
          pathway,
          targetStage: nextStage,
          nextAfterTargetStage: subsequent,
        };
      }
    }
  }

  return {
    shouldSwitch: false,
    reason: null,
    pathway,
    targetStage: matchedStage,
    nextAfterTargetStage: pathway.nextStage,
  };
}
