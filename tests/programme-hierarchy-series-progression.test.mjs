import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { registerHooks } from "node:module";

// Resolve extensionless TS imports & stub Firebase browser/admin modules for deterministic Node tests
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./firebase" || specifier.endsWith("/lib/firebase")) {
      return {
        url: "data:text/javascript,export const db = {}; export const auth = {}; export const getAllClientDatabases = () => []; export const getStandbyFirestore = () => ({});",
        shortCircuit: true,
      };
    }
    if (specifier === "./firebase-admin" || specifier.endsWith("/_lib/firebase-admin")) {
      return {
        url: "data:text/javascript,export const adminDb = null; export const adminAuth = null; export default {};",
        shortCircuit: true,
      };
    }
    if (specifier.startsWith(".") && !path.extname(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    if (specifier.startsWith(".") && specifier.endsWith(".js")) {
      const tsCandidate = specifier.slice(0, -3) + ".ts";
      try {
        return nextResolve(tsCandidate, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  normalizeProgramRecord,
  buildProgramHierarchyIndex,
  resolveProgramContainerRole,
  resolveNearestSeriesContainer,
  getDirectChildren,
  getPublishedDirectChildren,
  getSeriesStagePrograms,
  partitionProgramsIntoPathways,
  wouldCreateHierarchyCycle,
  previewBranchMove,
} = await import(new URL("../src/lib/programHierarchy.ts", import.meta.url).href);

const { generateSeriesHierarchyMigrationPlan } = await import(
  new URL("../src/lib/programHierarchyMigration.ts", import.meta.url).href
);

const {
  evaluateStudentStageProgression,
  evaluateAllStudentSeriesProgressions,
  validateTutorStageTransition,
  isDuplicateStageCompletion,
  verifyTutorAssignedToStudent,
  assertZeroFinancialMutation,
  sanitizeTutorStudentUpdate,
  FORBIDDEN_TUTOR_FINANCIAL_FIELDS,
} = await import(new URL("../api/_lib/tutor-progression-core.ts", import.meta.url).href);

const {
  resolveEnrolmentScope,
  calculateStudentPathwayProgress,
} = await import(new URL("../src/lib/learningPathwayEngine.ts", import.meta.url).href);

/**
 * Helper to create a canonical multi-series academy fixture:
 * - Branch: Smart Techies (containerRole: 'branch')
 *   - Series 1: Web Development Series (containerRole: 'series', sequential)
 *     - HTML Foundations (sortOrder 1)
 *     - CSS Styling (sortOrder 2)
 *     - JavaScript Core (sortOrder 3)
 *   - Series 2: Python Programming Series (containerRole: 'series', sequential)
 *     - Python Basics (sortOrder 1)
 *     - Python Projects (sortOrder 2)
 *   - Standalone 1: Robotics Lab (direct child of branch)
 *   - Standalone 2: Cybersecurity Essentials (direct child of branch)
 * - Series 3 (under Smart Techies): Flexible Design Series (containerRole: 'series', flexible)
 *     - UI Wireframing (sortOrder 1)
 *     - Brand Systems (sortOrder 2)
 *     - Interactive Prototyping (sortOrder 3, prerequisiteProgramIds: ['design_wireframing'])
 * - Separate Root Branch: Creative Arts
 *     - Digital Illustration (standalone under separate root)
 */
function buildAcademyCatalog() {
  const raw = [
    {
      id: "branch_smart_techies",
      title: "Smart Techies",
      nodeType: "CONTAINER",
      containerRole: "branch",
      parentProgramId: null,
      progressionRule: "flexible",
      canContainChildren: true,
      isEnrollable: false,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "series_web_dev",
      title: "Web Development Series",
      nodeType: "CONTAINER",
      containerRole: "series",
      parentProgramId: "branch_smart_techies",
      progressionRule: "sequential",
      canContainChildren: true,
      isEnrollable: false,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "web_html",
      title: "HTML Foundations",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_web_dev",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
      stageNumber: 1,
    },
    {
      id: "web_css",
      title: "CSS Styling",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_web_dev",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 2,
      stageNumber: 2,
    },
    {
      id: "web_js",
      title: "JavaScript Core",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_web_dev",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 3,
      stageNumber: 3,
    },
    {
      id: "series_python",
      title: "Python Programming Series",
      nodeType: "CONTAINER",
      containerRole: "series",
      parentProgramId: "branch_smart_techies",
      progressionRule: "sequential",
      canContainChildren: true,
      isEnrollable: false,
      isPublished: true,
      sortOrder: 2,
    },
    {
      id: "py_basics",
      title: "Python Basics",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_python",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
      stageNumber: 1,
    },
    {
      id: "py_projects",
      title: "Python Projects",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_python",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 2,
      stageNumber: 2,
    },
    {
      id: "standalone_robotics",
      title: "Robotics Lab",
      nodeType: "ENROLLABLE",
      parentProgramId: "branch_smart_techies",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 3,
    },
    {
      id: "standalone_cyber",
      title: "Cybersecurity Essentials",
      nodeType: "ENROLLABLE",
      parentProgramId: "branch_smart_techies",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 4,
    },
    {
      id: "series_design_flex",
      title: "Flexible Design Series",
      nodeType: "CONTAINER",
      containerRole: "series",
      parentProgramId: "branch_smart_techies",
      progressionRule: "flexible",
      canContainChildren: true,
      isEnrollable: false,
      isPublished: true,
      sortOrder: 5,
    },
    {
      id: "design_wireframing",
      title: "UI Wireframing",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_design_flex",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "design_brand",
      title: "Brand Systems",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_design_flex",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 2,
    },
    {
      id: "design_proto",
      title: "Interactive Prototyping",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_design_flex",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      prerequisiteProgramIds: ["design_wireframing"],
      sortOrder: 3,
    },
    {
      id: "branch_creative_arts",
      title: "Creative Arts",
      nodeType: "CONTAINER",
      containerRole: "branch",
      parentProgramId: null,
      canContainChildren: true,
      isEnrollable: false,
      isPublished: true,
      sortOrder: 2,
    },
    {
      id: "arts_illustration",
      title: "Digital Illustration",
      nodeType: "ENROLLABLE",
      parentProgramId: "branch_creative_arts",
      isEnrollable: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
    },
  ];

  const programs = raw.map((r) => normalizeProgramRecord(r.id, r));
  const programsMap = new Map(programs.map((p) => [p.id, p]));
  const index = buildProgramHierarchyIndex(programs);
  return { programs, programsMap, index };
}

function makeCompletedRecord(program, studentId = "stu_1") {
  return {
    id: `prog_${studentId}_${program.id}`,
    studentId,
    programId: program.id,
    programTitle: program.title,
    programPath: program.title,
    progress: 100,
    status: "COMPLETED",
    completedLessons: 10,
    totalLessons: 10,
    completedTopics: [],
    tutorNotes: "",
    evidenceReference: "",
    assessmentIds: [],
    isManualOverride: true,
    completedAt: "2026-10-01T10:00:00.000Z",
  };
}

// ============================================================================
// TEST 1: One branch, one series, two standalone programmes
// ============================================================================
test("Test 1: Branch with 1 Series and 2 Standalone Programmes keeps standalone programmes out of series stages", () => {
  const { programs, index } = buildAcademyCatalog();
  const subset = programs.filter((p) =>
    [
      "branch_smart_techies",
      "series_web_dev",
      "web_html",
      "web_css",
      "web_js",
      "standalone_robotics",
      "standalone_cyber",
    ].includes(p.id)
  );
  const subIndex = buildProgramHierarchyIndex(subset);

  assert.equal(resolveProgramContainerRole(subIndex.byId.get("branch_smart_techies"), subIndex), "branch");
  assert.equal(resolveProgramContainerRole(subIndex.byId.get("series_web_dev"), subIndex), "series");

  const webStages = getSeriesStagePrograms("series_web_dev", subIndex);
  assert.deepEqual(
    webStages.map((s) => s.id),
    ["web_html", "web_css", "web_js"]
  );

  // Standalone programmes under the branch must NOT resolve to a series container
  assert.equal(resolveNearestSeriesContainer("standalone_robotics", subIndex), null);
  assert.equal(resolveNearestSeriesContainer("standalone_cyber", subIndex), null);

  const partitioned = partitionProgramsIntoPathways(["branch_smart_techies"], subIndex);
  assert.equal(partitioned.seriesPathways.length, 1);
  assert.equal(partitioned.seriesPathways[0].seriesId, "series_web_dev");
  assert.deepEqual(
    partitioned.seriesPathways[0].stages.map((s) => s.id),
    ["web_html", "web_css", "web_js"]
  );
  assert.deepEqual(
    partitioned.standalonePrograms.map((p) => p.id),
    ["standalone_robotics", "standalone_cyber"]
  );
});

// ============================================================================
// TEST 2: Multiple independent series under one branch
// ============================================================================
test("Test 2: Multiple independent series under one branch progress completely independently", () => {
  const { programs, programsMap } = buildAcademyCatalog();

  // Student enrolled in both Web Development Series and Python Programming Series
  // Has completed HTML in Web Dev Series only; Python Series has 0 completions
  const evalAll = evaluateAllStudentSeriesProgressions({
    allPrograms: programs,
    selectedProgramIds: ["series_web_dev", "series_python"],
    enrolledSeriesIds: ["series_web_dev", "series_python"],
    completedStageIds: ["web_html"],
    seriesProgressionMap: {
      series_web_dev: {
        seriesId: "series_web_dev",
        currentStageProgramId: "web_css",
        completedStageProgramIds: ["web_html"],
      },
      series_python: {
        seriesId: "series_python",
        currentStageProgramId: "py_basics",
        completedStageProgramIds: [],
      },
    },
  });

  assert.equal(evalAll.seriesEvaluations.length, 2);
  const webEval = evalAll.byScopeId["series_web_dev"];
  const pyEval = evalAll.byScopeId["series_python"];

  assert.equal(webEval.currentStage?.id, "web_css");
  assert.equal(webEval.nextEligibleStage?.id, "web_js");
  assert.deepEqual(webEval.completedStageIds, ["web_html"]);

  // Python Series is completely unaffected by HTML completion in Web Dev Series
  assert.equal(pyEval.currentStage?.id, "py_basics");
  assert.equal(pyEval.nextEligibleStage?.id, "py_projects");
  assert.deepEqual(pyEval.completedStageIds, []);

  // Verify learningPathwayEngine also keeps both series independent
  const summary = calculateStudentPathwayProgress({
    studentRecord: {
      id: "stu_multi",
      selectedProgramIds: ["series_web_dev", "series_python"],
    },
    programsMap,
    progressRecords: [makeCompletedRecord(programsMap.get("web_html"), "stu_multi")],
    priorLearningRecords: [],
  });

  assert.equal(summary.seriesPathways.length, 2);
  const webSummary = summary.seriesPathways.find((s) => s.seriesId === "series_web_dev");
  const pySummary = summary.seriesPathways.find((s) => s.seriesId === "series_python");
  assert.equal(webSummary.completedRequiredCount, 1);
  assert.equal(webSummary.currentStage?.program.id, "web_css");
  assert.equal(pySummary.completedRequiredCount, 0);
  assert.equal(pySummary.currentStage?.program.id, "py_basics");
});

// ============================================================================
// TEST 3: Branch enrolment exposes all series separately + standalone programmes
// ============================================================================
test("Test 3: Branch enrolment exposes all child series separately plus standalone programmes", () => {
  const { programsMap } = buildAcademyCatalog();

  const scope = resolveEnrolmentScope(["branch_smart_techies"], programsMap);
  assert.deepEqual(
    scope.enrolledSeriesIds.sort(),
    ["series_design_flex", "series_python", "series_web_dev"].sort()
  );
  assert.deepEqual(
    scope.standalonePrograms.map((p) => p.id),
    ["standalone_robotics", "standalone_cyber"]
  );

  const summary = calculateStudentPathwayProgress({
    studentRecord: {
      id: "stu_branch",
      selectedProgramIds: ["branch_smart_techies"],
    },
    programsMap,
    progressRecords: [],
    priorLearningRecords: [],
  });

  assert.equal(summary.seriesPathways.length, 3);
  assert.deepEqual(
    summary.standaloneUnits.map((u) => u.program.id),
    ["standalone_robotics", "standalone_cyber"]
  );
  // Standalone programmes under the branch are NOT locked by any series
  for (const unit of summary.standaloneUnits) {
    assert.notEqual(unit.status, "LOCKED");
  }
});

// ============================================================================
// TEST 4: Series-only enrolment excludes sibling series & standalone programmes
// ============================================================================
test("Test 4: Series-only enrolment strictly excludes sibling series and standalone programmes", () => {
  const { programs, programsMap } = buildAcademyCatalog();

  const scope = resolveEnrolmentScope(["series_web_dev"], programsMap);
  assert.deepEqual(scope.enrolledSeriesIds, ["series_web_dev"]);
  assert.deepEqual(
    scope.assignedLearningUnits.map((u) => u.id),
    ["web_html", "web_css", "web_js"]
  );
  assert.equal(scope.standalonePrograms.length, 0);

  // Tutor attempts to move student enrolled only in Web Dev Series into Python Basics (same branch!)
  const crossSeriesAttempt = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: ["web_html", "web_css", "web_js"],
    targetStageId: "py_basics",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(crossSeriesAttempt.allowed, false);
  assert.equal(crossSeriesAttempt.code, "REQUIRES_ADMIN_ENROLLMENT");

  // Tutor attempts to move student into standalone Robotics under same branch
  const standaloneAttempt = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: ["web_html"],
    targetStageId: "standalone_robotics",
    actionType: "ASSIGN_STAGE",
    actorRole: "tutor",
  });
  assert.equal(standaloneAttempt.allowed, false);
  assert.equal(standaloneAttempt.code, "REQUIRES_ADMIN_ENROLLMENT");
});

// ============================================================================
// TEST 5: Sequential progression locking & unlocking
// ============================================================================
test("Test 5: Sequential series locks later stages until earlier required stages complete", () => {
  const { programs, programsMap } = buildAcademyCatalog();

  // Initially 0 completed -> CSS and JS locked in both core validator and pathway engine
  const skipToCss = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: [],
    seriesId: "series_web_dev",
    targetStageId: "web_css",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(skipToCss.allowed, false);
  assert.equal(skipToCss.code, "SEQUENTIAL_ORDER_VIOLATION");

  const initialSummary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_seq", selectedProgramIds: ["series_web_dev"] },
    programsMap,
    progressRecords: [],
    priorLearningRecords: [],
  });
  const initialWeb = initialSummary.seriesPathways[0];
  assert.equal(initialWeb.currentStage?.program.id, "web_html");
  assert.equal(initialWeb.stages[0].status, "UPCOMING");
  assert.equal(initialWeb.stages[1].status, "LOCKED");
  assert.equal(initialWeb.stages[2].status, "LOCKED");

  // Complete HTML -> CSS unlocks as currentStage, JS remains locked
  const afterHtmlSummary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_seq", selectedProgramIds: ["series_web_dev"] },
    programsMap,
    progressRecords: [makeCompletedRecord(programsMap.get("web_html"), "stu_seq")],
    priorLearningRecords: [],
  });
  const afterHtmlWeb = afterHtmlSummary.seriesPathways[0];
  assert.equal(afterHtmlWeb.stages[0].status, "COMPLETED");
  assert.equal(afterHtmlWeb.currentStage?.program.id, "web_css");
  assert.notEqual(afterHtmlWeb.stages[1].status, "LOCKED");
  assert.equal(afterHtmlWeb.stages[2].status, "LOCKED");

  const advanceToCss = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: ["web_html"],
    seriesId: "series_web_dev",
    targetStageId: "web_css",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(advanceToCss.allowed, true);

  // Complete CSS -> JS unlocks
  const advanceToJs = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: ["web_html", "web_css"],
    seriesId: "series_web_dev",
    targetStageId: "web_js",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(advanceToJs.allowed, true);
});

// ============================================================================
// TEST 6: Flexible progression allows out-of-order except explicit prerequisites
// ============================================================================
test("Test 6: Flexible series allows out-of-order stages while still enforcing explicit prerequisites", () => {
  const { programs, programsMap } = buildAcademyCatalog();

  // Brand Systems (order 2) has no prerequisites -> allowed even though Wireframing (order 1) not done
  const brandAllowed = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_design_flex"],
    enrolledSeriesIds: ["series_design_flex"],
    assignedStageIds: ["design_wireframing", "design_brand", "design_proto"],
    completedStageIds: [],
    seriesId: "series_design_flex",
    targetStageId: "design_brand",
    actionType: "ASSIGN_STAGE",
    actorRole: "tutor",
  });
  assert.equal(brandAllowed.allowed, true);

  // Interactive Prototyping (order 3) has explicit prerequisite UI Wireframing -> blocked!
  const protoBlocked = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_design_flex"],
    enrolledSeriesIds: ["series_design_flex"],
    assignedStageIds: ["design_wireframing", "design_brand", "design_proto"],
    completedStageIds: ["design_brand"],
    seriesId: "series_design_flex",
    targetStageId: "design_proto",
    actionType: "ASSIGN_STAGE",
    actorRole: "tutor",
  });
  assert.equal(protoBlocked.allowed, false);
  assert.equal(protoBlocked.code, "PREREQUISITE_NOT_MET");

  // Verify pathway engine statuses mirror the exact same rules
  const summary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_flex", selectedProgramIds: ["series_design_flex"] },
    programsMap,
    progressRecords: [],
    priorLearningRecords: [],
  });
  const flexSeries = summary.seriesPathways[0];
  const byId = Object.fromEntries(flexSeries.stages.map((s) => [s.program.id, s]));
  assert.notEqual(byId["design_wireframing"].status, "LOCKED");
  assert.notEqual(byId["design_brand"].status, "LOCKED");
  assert.equal(byId["design_proto"].status, "LOCKED");
});

// ============================================================================
// TEST 7: Ordering consistency (sortOrder wins over stale stageNumber; legacy fallback)
// ============================================================================
test("Test 7: Canonical sortOrder wins over stale stageNumber across all views and legacy records fall back cleanly", () => {
  const reorderedRaw = [
    {
      id: "series_order_test",
      title: "Order Test Series",
      nodeType: "CONTAINER",
      containerRole: "series",
      progressionRule: "sequential",
      isPublished: true,
    },
    // Admin reordered stages using sortOrder, leaving stale stageNumber values behind
    {
      id: "stage_alpha",
      title: "Alpha",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_order_test",
      isPublished: true,
      sortOrder: 3,
      stageNumber: 1, // stale!
    },
    {
      id: "stage_beta",
      title: "Beta",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_order_test",
      isPublished: true,
      sortOrder: 1,
      stageNumber: 2, // stale!
    },
    {
      id: "stage_gamma",
      title: "Gamma",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_order_test",
      isPublished: true,
      sortOrder: 2,
      stageNumber: 3, // stale!
    },
  ];
  const reorderedPrograms = reorderedRaw.map((r) => normalizeProgramRecord(r.id, r));
  const reorderedMap = new Map(reorderedPrograms.map((p) => [p.id, p]));
  const reorderedIndex = buildProgramHierarchyIndex(reorderedPrograms);

  const expectedOrder = ["stage_beta", "stage_gamma", "stage_alpha"];
  assert.deepEqual(
    getDirectChildren("series_order_test", reorderedPrograms).map((p) => p.id),
    expectedOrder
  );
  assert.deepEqual(
    getPublishedDirectChildren("series_order_test", reorderedPrograms).map((p) => p.id),
    expectedOrder
  );
  assert.deepEqual(
    getSeriesStagePrograms("series_order_test", reorderedIndex).map((p) => p.id),
    expectedOrder
  );

  const evalProg = evaluateStudentStageProgression({
    allPrograms: reorderedPrograms,
    enrolledProgramIds: ["series_order_test"],
    seriesId: "series_order_test",
    completedStageIds: [],
  });
  assert.deepEqual(
    evalProg.orderedStages.map((s) => s.id),
    expectedOrder
  );
  assert.equal(evalProg.currentStage?.id, "stage_beta");

  const pathwaySummary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_ord", selectedProgramIds: ["series_order_test"] },
    programsMap: reorderedMap,
    progressRecords: [],
    priorLearningRecords: [],
  });
  assert.deepEqual(
    pathwaySummary.seriesPathways[0].stages.map((s) => s.program.id),
    expectedOrder
  );

  // Legacy records WITHOUT sortOrder / order fall back deterministically to stageNumber
  const legacyRaw = [
    {
      id: "series_legacy_ord",
      title: "Legacy Series",
      nodeType: "CONTAINER",
      containerRole: "series",
      isPublished: true,
    },
    {
      id: "leg_2",
      title: "Second",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_legacy_ord",
      isPublished: true,
      stageNumber: 2,
    },
    {
      id: "leg_1",
      title: "First",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_legacy_ord",
      isPublished: true,
      stageNumber: 1,
    },
  ];
  const legacyPrograms = legacyRaw.map((r) => normalizeProgramRecord(r.id, r));
  const legacyIndex = buildProgramHierarchyIndex(legacyPrograms);
  assert.deepEqual(
    getSeriesStagePrograms("series_legacy_ord", legacyIndex).map((p) => p.id),
    ["leg_1", "leg_2"]
  );
});

// ============================================================================
// TEST 8: Explicit prerequisites + Prior-Learning Recognition
// ============================================================================
test("Test 8: Approved Prior-Learning Recognition unlocks dependent stages in both sequential and flexible series", () => {
  const { programs, programsMap } = buildAcademyCatalog();

  // Sequential series: HTML approved via Prior Learning -> CSS is unlocked!
  const seqWithPrior = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html", "web_css", "web_js"],
    completedStageIds: [],
    priorLearningApprovedIds: ["web_html"],
    seriesId: "series_web_dev",
    targetStageId: "web_css",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(seqWithPrior.allowed, true);

  // Flexible series: UI Wireframing approved via Prior Learning -> Interactive Prototyping unlocks!
  const flexWithPrior = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_design_flex"],
    enrolledSeriesIds: ["series_design_flex"],
    assignedStageIds: ["design_wireframing", "design_brand", "design_proto"],
    completedStageIds: [],
    priorLearningApprovedIds: ["design_wireframing"],
    seriesId: "series_design_flex",
    targetStageId: "design_proto",
    actionType: "ASSIGN_STAGE",
    actorRole: "tutor",
  });
  assert.equal(flexWithPrior.allowed, true);

  // Pathway engine marks HTML PRIOR_LEARNING_APPROVED and CSS CURRENT (not LOCKED)
  const summary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_pl", selectedProgramIds: ["series_web_dev"] },
    programsMap,
    progressRecords: [],
    priorLearningRecords: [
      {
        id: "pl_1",
        studentId: "stu_pl",
        programId: "web_html",
        programTitle: "HTML Foundations",
        programPath: "Smart Techies > Web Development Series > HTML Foundations",
        status: "APPROVED",
        recognitionType: "PORTFOLIO_VERIFIED",
        evidenceReference: "portfolio-url",
        verificationNotes: "Verified",
        requestedByUid: "u1",
        requestedByName: "Tutor",
        requestedByRole: "TUTOR",
      },
    ],
  });
  const webPath = summary.seriesPathways[0];
  assert.equal(webPath.stages[0].status, "PRIOR_LEARNING_APPROVED");
  assert.equal(webPath.currentStage?.program.id, "web_css");
  assert.notEqual(webPath.stages[1].status, "LOCKED");
  assert.equal(webPath.stages[2].status, "LOCKED");
});

// ============================================================================
// TEST 9: Legacy compatibility & dry-run migration plan idempotency
// ============================================================================
test("Test 9: Legacy records without containerRole/enrolledSeriesIds work safely and dry-run migration plan is idempotent", () => {
  // Legacy records omit containerRole & sortOrder (only nodeType and stageNumber exist)
  const legacyRawPrograms = [
    {
      id: "root_legacy",
      data: {
        title: "Smart Techies Legacy",
        nodeType: "CONTAINER",
        parentProgramId: null,
        isPublished: true,
      },
    },
    {
      id: "series_legacy",
      data: {
        title: "Web Legacy",
        nodeType: "CONTAINER",
        parentProgramId: "root_legacy",
        progressionRule: "sequential",
        isPublished: true,
      },
    },
    {
      id: "stage_1",
      data: {
        title: "HTML Legacy",
        nodeType: "ENROLLABLE",
        parentProgramId: "series_legacy",
        stageNumber: 1,
        isPublished: true,
      },
    },
    {
      id: "stage_2",
      data: {
        title: "CSS Legacy",
        nodeType: "ENROLLABLE",
        parentProgramId: "series_legacy",
        stageNumber: 2,
        isPublished: true,
      },
    },
    {
      id: "standalone_legacy",
      data: {
        title: "Robotics Legacy",
        nodeType: "ENROLLABLE",
        parentProgramId: "root_legacy",
        isPublished: true,
      },
    },
  ];

  const legacyStudents = [
    {
      id: "stu_legacy_1",
      name: "Ada Legacy",
      selectedProgramIds: ["root_legacy"],
      completedStageProgramIds: ["stage_1"],
      currentStageProgramId: "stage_2",
    },
  ];

  // 1. Legacy student works immediately in evaluator without any migration
  const normalized = legacyRawPrograms.map((p) => normalizeProgramRecord(p.id, p.data));
  const legacyEval = evaluateAllStudentSeriesProgressions({
    allPrograms: normalized,
    selectedProgramIds: ["root_legacy"],
    completedStageIds: ["stage_1"],
    fallbackCurrentStageId: "stage_2",
  });
  assert.equal(legacyEval.seriesEvaluations.length, 1);
  assert.equal(legacyEval.seriesEvaluations[0].seriesId, "series_legacy");
  assert.equal(legacyEval.seriesEvaluations[0].currentStage?.id, "stage_2");
  assert.equal(legacyEval.standaloneEvaluations.length, 1);
  assert.equal(legacyEval.standaloneEvaluations[0].seriesId, "standalone_legacy");

  // 2. Dry-run migration plan proposes accurate classifications + rollback snapshot
  const plan1 = generateSeriesHierarchyMigrationPlan({
    rawPrograms: legacyRawPrograms,
    rawStudents: legacyStudents,
    dryRun: true,
  });
  assert.equal(plan1.dryRun, true);
  assert.equal(plan1.programChanges.find((c) => c.programId === "root_legacy")?.proposedContainerRole, "branch");
  assert.equal(plan1.programChanges.find((c) => c.programId === "series_legacy")?.proposedContainerRole, "series");
  assert.equal(plan1.studentChanges.length, 1);
  assert.deepEqual(plan1.studentChanges[0].proposedEnrolledSeriesIds, ["series_legacy"]);
  assert.deepEqual(plan1.studentChanges[0].standaloneProgramIds, ["standalone_legacy"]);
  assert.ok(plan1.rollbackSnapshot.programs.length >= 2);
  assert.equal(plan1.rollbackSnapshot.students.length, 1);

  // 3. Applying the proposed changes in-memory and re-running yields 0 changes (idempotency!)
  const migratedPrograms = legacyRawPrograms.map((p) => {
    const change = plan1.programChanges.find((c) => c.programId === p.id);
    if (!change) return p;
    return {
      id: p.id,
      data: {
        ...p.data,
        containerRole: change.proposedContainerRole,
        sortOrder: change.proposedSortOrder,
      },
    };
  });
  const migratedStudents = legacyStudents.map((s) => {
    const change = plan1.studentChanges.find((c) => c.studentId === s.id);
    if (!change) return s;
    return {
      ...s,
      enrolledSeriesIds: change.proposedEnrolledSeriesIds,
      seriesProgression: Object.fromEntries(
        change.proposedSeriesProgressionKeys.map((k) => [k, { seriesId: k }])
      ),
    };
  });

  const plan2 = generateSeriesHierarchyMigrationPlan({
    rawPrograms: migratedPrograms,
    rawStudents: migratedStudents,
    dryRun: true,
  });
  assert.equal(plan2.programChanges.length, 0);
  assert.equal(plan2.studentChanges.length, 0);
});

// ============================================================================
// TEST 10: Hybrid programmes, Optional units, Containers, Prior-Learning isolation
// ============================================================================
test("Test 10: Hybrid (no double-counting), optional units, container exclusion, and prior-learning isolation", () => {
  const customRaw = [
    {
      id: "series_hybrid_test",
      title: "Fullstack Hybrid Series",
      nodeType: "HYBRID",
      containerRole: "series",
      progressionRule: "sequential",
      isEnrollable: true,
      canContainChildren: true,
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "hyb_stage_1",
      title: "Core Stage 1",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_hybrid_test",
      isRequired: true,
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "hyb_stage_opt",
      title: "Bonus Workshop (Optional)",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_hybrid_test",
      isRequired: false,
      isPublished: true,
      sortOrder: 2,
    },
    {
      id: "hyb_stage_3",
      title: "Core Stage 2",
      nodeType: "ENROLLABLE",
      parentProgramId: "series_hybrid_test",
      isRequired: true,
      isPublished: true,
      sortOrder: 3,
    },
  ];
  const progs = customRaw.map((r) => normalizeProgramRecord(r.id, r));
  const progsMap = new Map(progs.map((p) => [p.id, p]));

  // Completing Stage 1 MUST unlock Stage 2 even though Bonus Workshop (order 2) is NOT completed!
  const advancePastOptional = validateTutorStageTransition({
    allPrograms: progs,
    enrolledRootProgramIds: ["series_hybrid_test"],
    selectedProgramIds: ["series_hybrid_test"],
    enrolledSeriesIds: ["series_hybrid_test"],
    assignedStageIds: ["series_hybrid_test", "hyb_stage_1", "hyb_stage_opt", "hyb_stage_3"],
    completedStageIds: ["hyb_stage_1"],
    seriesId: "series_hybrid_test",
    targetStageId: "hyb_stage_3",
    actionType: "ADVANCE_TO_NEXT_STAGE",
    actorRole: "tutor",
  });
  assert.equal(advancePastOptional.allowed, true);

  // Pathway progress: optional unit does NOT inflate required denominator; hybrid does not double-count
  const summary = calculateStudentPathwayProgress({
    studentRecord: { id: "stu_hyb", selectedProgramIds: ["series_hybrid_test"] },
    programsMap: progsMap,
    progressRecords: [makeCompletedRecord(progsMap.get("hyb_stage_1"), "stu_hyb")],
    priorLearningRecords: [],
  });
  const hybridSeries = summary.seriesPathways[0];
  const byId = Object.fromEntries(hybridSeries.stages.map((s) => [s.program.id, s]));
  assert.equal(byId["hyb_stage_opt"].status, "OPTIONAL");
  assert.notEqual(byId["hyb_stage_3"].status, "LOCKED"); // unlocked past optional!
  assert.equal(hybridSeries.currentStage?.program.id, "hyb_stage_3");
  // Required count in series stages excludes optional unit (hyb_stage_1 + hyb_stage_3 = 2)
  assert.equal(hybridSeries.totalRequiredCount, 2);
  assert.equal(hybridSeries.completedRequiredCount, 1);

  // Container programmes never appear in assignedLearningUnits
  const { programsMap: academyMap } = buildAcademyCatalog();
  const branchScope = resolveEnrolmentScope(["branch_smart_techies"], academyMap);
  assert.equal(
    branchScope.assignedLearningUnits.some((u) => u.nodeType === "CONTAINER"),
    false
  );
});

// ============================================================================
// TEST 11: Tutor progression isolation, SERIES_MISMATCH, and zero financial mutation
// ============================================================================
test("Test 11: Tutor progression enforces series isolation and zero financial mutation", () => {
  const { programs } = buildAcademyCatalog();

  // Mismatched seriesId: trying to mark Python Basics under Web Development Series
  const mismatch = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["series_web_dev", "series_python"],
    enrolledSeriesIds: ["series_web_dev", "series_python"],
    assignedStageIds: ["web_html", "web_css", "web_js", "py_basics", "py_projects"],
    completedStageIds: [],
    seriesId: "series_web_dev",
    targetStageId: "py_basics",
    actionType: "MARK_STAGE_COMPLETED",
    actorRole: "tutor",
  });
  assert.equal(mismatch.allowed, false);
  assert.equal(mismatch.code, "SERIES_MISMATCH");

  // Financial mutation guard blocks forbidden fields while allowing seriesProgression & enrolledSeriesIds
  const validPatch = sanitizeTutorStudentUpdate({
    enrolledSeriesIds: ["series_web_dev", "series_python"],
    seriesProgression: {
      series_web_dev: {
        seriesId: "series_web_dev",
        currentStageProgramId: "web_css",
        completedStageProgramIds: ["web_html"],
      },
    },
    completedStageProgramIds: ["web_html"],
    approvedFee: 999999,
    paymentStatus: "PAID",
    tuitionFee: 0,
  });
  assert.ok("enrolledSeriesIds" in validPatch);
  assert.ok("seriesProgression" in validPatch);
  for (const forbidden of FORBIDDEN_TUTOR_FINANCIAL_FIELDS) {
    assert.equal(forbidden in validPatch, false);
  }

  assert.throws(() => {
    assertZeroFinancialMutation({ seriesProgression: {}, approvedFee: 50000 });
  }, /SECURITY_VIOLATION/);
});

// ============================================================================
// TEST 12: Invalid operations (cycles, container stage, unauthorized tutor, duplicate completion)
// ============================================================================
test("Test 12: Invalid operations are rejected cleanly across hierarchy and progression guards", () => {
  const { programs, index } = buildAcademyCatalog();

  // 1. Self-parenting & circular ancestry rejected
  assert.equal(wouldCreateHierarchyCycle("series_web_dev", "series_web_dev", index).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("series_web_dev", "web_html", index).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("branch_smart_techies", "web_js", index).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("standalone_robotics", "series_python", index).invalid, false);

  const cyclePreview = previewBranchMove("series_web_dev", "web_css", programs);
  assert.equal(cyclePreview.isValid, false);

  // 2. Marking or advancing to a CONTAINER node rejected with INVALID_STAGE_CONTAINER
  const containerStage = validateTutorStageTransition({
    allPrograms: programs,
    enrolledRootProgramIds: ["branch_smart_techies"],
    selectedProgramIds: ["branch_smart_techies"],
    enrolledSeriesIds: ["series_web_dev"],
    assignedStageIds: ["web_html"],
    completedStageIds: [],
    targetStageId: "series_web_dev",
    actionType: "MARK_STAGE_COMPLETED",
    actorRole: "tutor",
  });
  assert.equal(containerStage.allowed, false);
  assert.equal(containerStage.code, "INVALID_STAGE_CONTAINER");

  // 3. Unauthorized tutor rejected
  const authCheck = verifyTutorAssignedToStudent({
    tutorUid: "tutor_stranger",
    tutorDocIds: ["tutor_stranger_doc"],
    tutorEmail: "stranger@example.com",
    tutorAssignedStudentIds: [],
    tutorAssignedSchoolIds: [],
    studentId: "stu_protected",
    studentDoc: {
      assignedTutorId: "tutor_real",
      tutorId: "tutor_real",
    },
    schoolDoc: { assignedTutorIds: ["tutor_real"] },
  });
  assert.equal(authCheck.authorized, false);

  // 4. Duplicate stage completion detected for idempotent handling
  assert.equal(
    isDuplicateStageCompletion({
      stageProgramId: "web_html",
      completedStageIds: ["web_html"],
    }),
    true
  );
  assert.equal(
    isDuplicateStageCompletion({
      stageProgramId: "web_css",
      completedStageIds: ["web_html"],
      seriesCompletedStageIds: ["web_html", "web_css"],
    }),
    true
  );
  assert.equal(
    isDuplicateStageCompletion({
      stageProgramId: "web_js",
      completedStageIds: ["web_html"],
      seriesCompletedStageIds: ["web_html", "web_css"],
    }),
    false
  );
});
