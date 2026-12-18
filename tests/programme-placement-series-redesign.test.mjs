import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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
  resolveProgramContainerRole,
  resolveNearestSeriesContainer,
  getSeriesStagePrograms,
  getExistingPrimaryParentPrograms,
  getSelectableChildParents,
  getAvailableSeriesContainers,
  resolveParentPlacementContext,
  buildCanonicalStructureValues,
  deriveProgrammeBehaviourFromRecord,
  wouldCreateHierarchyCycle,
} = await import(new URL("../src/lib/programHierarchy.ts", import.meta.url).href);

const { calculateStudentPathwayProgress } = await import(
  new URL("../src/lib/learningPathwayEngine.ts", import.meta.url).href
);

const { evaluateAllStudentSeriesProgressions } = await import(
  new URL("../api/_lib/tutor-progression-core.ts", import.meta.url).href
);

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

/**
 * Builds an in-memory Firestore-like catalogue fixture with the 4 primary parent programmes,
 * an ordinary nested group, a learning series, a hybrid group, and enrollable leaves.
 * Note: Test fixtures only — never used in application runtime code.
 */
function buildDynamicAcademyCatalogue() {
  const rawRecords = [
    // 4 Primary Parent Programmes (loaded dynamically from Firestore in production)
    {
      id: "doc-root-tech",
      title: "Technology Programme",
      slug: "technology-programme",
      primaryRootKey: "technology",
      isPrimaryRoot: true,
      parentProgramId: null,
      nodeType: "CONTAINER",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 1,
    },
    {
      id: "doc-root-design",
      title: "Design & Graphics Programme",
      slug: "design-graphics-programme",
      primaryRootKey: "design-graphics",
      isPrimaryRoot: true,
      parentProgramId: null,
      nodeType: "CONTAINER",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 2,
    },
    {
      id: "doc-root-music",
      title: "Music Programme",
      slug: "music-programme",
      primaryRootKey: "music",
      isPrimaryRoot: true,
      parentProgramId: null,
      nodeType: "CONTAINER",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 3,
    },
    {
      id: "doc-root-academics",
      title: "Academics Programme",
      slug: "academics-programme",
      primaryRootKey: "academics",
      isPrimaryRoot: true,
      parentProgramId: null,
      nodeType: "CONTAINER",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 4,
    },
    // Ordinary Programme Group under Technology
    {
      id: "grp-youth-tech",
      title: "Youth Tech Group",
      slug: "youth-tech-group",
      parentProgramId: "doc-root-tech",
      nodeType: "CONTAINER",
      containerRole: "branch",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 1,
    },
    // Learning Series under Youth Tech Group
    {
      id: "ser-web-seq",
      title: "Web Builders Track",
      slug: "web-builders-track",
      parentProgramId: "grp-youth-tech",
      nodeType: "CONTAINER",
      containerRole: "series",
      progressionRule: "sequential",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 1,
    },
    // Flexible Learning Series under Design
    {
      id: "ser-design-flex",
      title: "Visual Studio Series",
      slug: "visual-studio-series",
      parentProgramId: "doc-root-design",
      nodeType: "CONTAINER",
      containerRole: "series",
      progressionRule: "flexible",
      canContainChildren: true,
      isEnrollable: false,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 1,
    },
    // Hybrid Programme under Youth Tech Group (default ordinary branch, not a series)
    {
      id: "hyb-makers",
      title: "Hardware Makers Hub",
      slug: "hardware-makers-hub",
      parentProgramId: "grp-youth-tech",
      nodeType: "HYBRID",
      containerRole: "branch",
      canContainChildren: true,
      isEnrollable: true,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 2,
    },
    // Stages inside Web Builders Track
    {
      id: "stg-web-1",
      title: "Web Foundations",
      slug: "web-foundations",
      parentProgramId: "ser-web-seq",
      nodeType: "ENROLLABLE",
      containerRole: null,
      canContainChildren: false,
      isEnrollable: true,
      isRequired: true,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 1,
      seriesName: "Legacy Web Track",
      stageNumber: 1,
      nextProgramTitle: "Web Styling",
    },
    {
      id: "stg-web-2",
      title: "Web Styling",
      slug: "web-styling",
      parentProgramId: "ser-web-seq",
      nodeType: "ENROLLABLE",
      containerRole: null,
      canContainChildren: false,
      isEnrollable: true,
      isRequired: true,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 2,
      stageNumber: 2,
    },
    // Direct standalone programme under Technology primary root
    {
      id: "prog-direct-tech",
      title: "Digital Literacy Workshop",
      slug: "digital-literacy-workshop",
      parentProgramId: "doc-root-tech",
      nodeType: "ENROLLABLE",
      containerRole: null,
      canContainChildren: false,
      isEnrollable: true,
      status: "PUBLISHED",
      isPublished: true,
      sortOrder: 2,
    },
    // Archived container under Technology (must never appear in selectable children)
    {
      id: "grp-archived",
      title: "Retired Track",
      slug: "retired-track",
      parentProgramId: "doc-root-tech",
      nodeType: "CONTAINER",
      containerRole: "branch",
      canContainChildren: true,
      isEnrollable: false,
      status: "ARCHIVED",
      isArchived: true,
      isPublished: false,
      sortOrder: 99,
    },
  ];

  const normalized = rawRecords.map((r) => normalizeProgramRecord(r.id, r));
  const map = new Map(normalized.map((p) => [p.id, p]));
  return { list: normalized, map };
}

// ============================================================================
// TEST CASE 1: First-level parent selector displays ONLY the 4 existing primary parent programmes from Firestore
// ============================================================================
test("1. getExistingPrimaryParentPrograms returns only the 4 existing primary parents and never fabricates missing roots", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const primaryParents = getExistingPrimaryParentPrograms(map);

  assert.equal(primaryParents.length, 4);
  assert.deepEqual(
    primaryParents.map((p) => p.id),
    ["doc-root-tech", "doc-root-design", "doc-root-music", "doc-root-academics"]
  );

  // Remove one root from Firestore dataset -> must return 3, NEVER fabricate the missing 4th root
  const partialMap = new Map(map);
  partialMap.delete("doc-root-music");
  const partialPrimary = getExistingPrimaryParentPrograms(partialMap);
  assert.equal(partialPrimary.length, 3);
  assert.equal(
    partialPrimary.some((p) => p.primaryRootKey === "music"),
    false
  );
});

// ============================================================================
// TEST CASE 2: Nested programmes do not appear in the initial first-level parent list
// ============================================================================
test("2. Nested groups, series, hybrid nodes, and enrollable leaves never appear in the first-level primary parent list", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const primaryIds = new Set(getExistingPrimaryParentPrograms(map).map((p) => p.id));

  assert.equal(primaryIds.has("grp-youth-tech"), false);
  assert.equal(primaryIds.has("ser-web-seq"), false);
  assert.equal(primaryIds.has("hyb-makers"), false);
  assert.equal(primaryIds.has("stg-web-1"), false);
  assert.equal(primaryIds.has("prog-direct-tech"), false);
  assert.equal(primaryIds.has("grp-archived"), false);
});

// ============================================================================
// TEST CASE 3: Expanding a primary parent displays its actual valid child containers from Firestore
// ============================================================================
test("3. getSelectableChildParents on a primary parent returns only active valid child containers (no leaves or archived items)", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const techChildren = getSelectableChildParents("doc-root-tech", map);

  assert.deepEqual(
    techChildren.map((c) => c.id),
    ["grp-youth-tech"]
  );
  // Leaf programme and archived folder under Technology are excluded
  assert.equal(techChildren.some((c) => c.id === "prog-direct-tech"), false);
  assert.equal(techChildren.some((c) => c.id === "grp-archived"), false);
});

// ============================================================================
// TEST CASE 4: Expanding nested child parents displays deeper valid children (excluding self/descendants)
// ============================================================================
test("4. getSelectableChildParents on nested containers returns deeper valid sub-groups/series/hybrids and respects excludedIds", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const nestedChildren = getSelectableChildParents("grp-youth-tech", map);

  assert.deepEqual(
    nestedChildren.map((c) => c.id),
    ["ser-web-seq", "hyb-makers"]
  );

  // When editing hyb-makers, exclude self/descendants so circular placement is impossible
  const filtered = getSelectableChildParents("grp-youth-tech", map, new Set(["hyb-makers"]));
  assert.deepEqual(
    filtered.map((c) => c.id),
    ["ser-web-seq"]
  );
});

// ============================================================================
// TEST CASE 5: Selecting a primary parent without expanding places programme directly under primary parent
// ============================================================================
test("5. Selecting a primary parent directly places the programme directly under that primary parent with no series membership", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const ctx = resolveParentPlacementContext("doc-root-tech", map);

  assert.equal(ctx.primaryParent?.id, "doc-root-tech");
  assert.equal(ctx.selectedParent?.id, "doc-root-tech");
  assert.equal(ctx.isDirectPrimaryChild, true);
  assert.deepEqual(ctx.expandedAncestorIds, []);
  assert.deepEqual(ctx.breadcrumbTitles, ["Technology Programme"]);
  assert.equal(ctx.governingSeries, null);
  assert.equal(ctx.nearestNonSeriesParent?.id, "doc-root-tech");
});

// ============================================================================
// TEST CASE 6: Selecting a nested child saves the exact nested parentProgramId and resolves full breadcrumb
// ============================================================================
test("6. Selecting a nested container resolves exact parentProgramId, expandedAncestorIds, breadcrumb, and governing series", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const ctx = resolveParentPlacementContext("ser-web-seq", map);

  assert.equal(ctx.primaryParent?.id, "doc-root-tech");
  assert.equal(ctx.selectedParent?.id, "ser-web-seq");
  assert.equal(ctx.isDirectPrimaryChild, false);
  assert.deepEqual(ctx.expandedAncestorIds, ["doc-root-tech", "grp-youth-tech"]);
  assert.deepEqual(ctx.breadcrumbTitles, [
    "Technology Programme",
    "Youth Tech Group",
    "Web Builders Track",
  ]);
  assert.equal(ctx.governingSeries?.id, "ser-web-seq");
  assert.equal(ctx.nearestNonSeriesParent?.id, "grp-youth-tech");
});

// ============================================================================
// TEST CASE 7: Standard Enrollable Programme defaults cleanly without series membership
// ============================================================================
test("7. Standard Enrollable Programme canonical structure sets ENROLLABLE, isEnrollable=true, canContainChildren=false, containerRole=null", () => {
  const canonical = buildCanonicalStructureValues({
    behaviour: "STANDARD_ENROLLABLE",
  });

  assert.equal(canonical.nodeType, "ENROLLABLE");
  assert.equal(canonical.isEnrollable, true);
  assert.equal(canonical.canContainChildren, false);
  assert.equal(canonical.containerRole, null);
});

// ============================================================================
// TEST CASE 8: Normal programme does not default to canContainChildren: true
// ============================================================================
test("8. Normalizing a fresh standard programme record without explicit canContainChildren does NOT default to canContainChildren=true", () => {
  const normalized = normalizeProgramRecord("prog-fresh", {
    title: "Intro to Spreadsheets",
    parentProgramId: "doc-root-tech",
    nodeType: "ENROLLABLE",
  });

  assert.equal(normalized.nodeType, "ENROLLABLE");
  assert.equal(normalized.isEnrollable, true);
  assert.equal(normalized.canContainChildren, false);
  assert.equal(normalized.containerRole, null);
});

// ============================================================================
// TEST CASE 9: Ordinary Programme Group & Primary Root do NOT become a Learning Series
// ============================================================================
test("9. Ordinary Programme Group and Primary Roots resolve to containerRole='branch' and never absorb direct leaf children into a series", () => {
  const { map } = buildDynamicAcademyCatalogue();

  // Ordinary Programme Group canonical values
  const groupCanonical = buildCanonicalStructureValues({
    behaviour: "ORGANISATIONAL_GROUP",
    isLearningSeriesContainer: false,
  });
  assert.equal(groupCanonical.nodeType, "CONTAINER");
  assert.equal(groupCanonical.isEnrollable, false);
  assert.equal(groupCanonical.canContainChildren, true);
  assert.equal(groupCanonical.containerRole, "branch");

  // Primary root with ONLY leaf children (no sub-containers, no explicit containerRole) MUST STILL resolve to 'branch'
  const musicLeaf = normalizeProgramRecord("prog-piano-1", {
    title: "Piano Basics",
    parentProgramId: "doc-root-music",
    nodeType: "ENROLLABLE",
    isEnrollable: true,
    canContainChildren: false,
  });
  const mapWithMusicLeaf = new Map(map);
  mapWithMusicLeaf.set(musicLeaf.id, musicLeaf);

  assert.equal(
    resolveProgramContainerRole(mapWithMusicLeaf.get("doc-root-music"), mapWithMusicLeaf),
    "branch"
  );
  assert.equal(resolveNearestSeriesContainer("prog-piano-1", mapWithMusicLeaf), null);
  assert.equal(resolveNearestSeriesContainer("prog-direct-tech", mapWithMusicLeaf), null);
});

// ============================================================================
// TEST CASE 10: Learning Series Container explicitly marks series role and progression mode
// ============================================================================
test("10. Learning Series Container sets containerRole='series', supports sequential/flexible rules, and appears in getAvailableSeriesContainers", () => {
  const seqSeries = buildCanonicalStructureValues({
    behaviour: "ORGANISATIONAL_GROUP",
    isLearningSeriesContainer: true,
    progressionRule: "sequential",
  });
  assert.equal(seqSeries.nodeType, "CONTAINER");
  assert.equal(seqSeries.isEnrollable, false);
  assert.equal(seqSeries.canContainChildren, true);
  assert.equal(seqSeries.containerRole, "series");
  assert.equal(seqSeries.progressionRule, "sequential");

  const flexSeries = buildCanonicalStructureValues({
    behaviour: "ORGANISATIONAL_GROUP",
    isLearningSeriesContainer: true,
    progressionRule: "flexible",
  });
  assert.equal(flexSeries.containerRole, "series");
  assert.equal(flexSeries.progressionRule, "flexible");

  const { map } = buildDynamicAcademyCatalogue();
  const seriesOptions = getAvailableSeriesContainers(map);
  assert.deepEqual(
    seriesOptions.map((s) => s.program.id).sort(),
    ["ser-design-flex", "ser-web-seq"]
  );
  // Ordinary branches & primary roots MUST NOT appear as series options
  assert.equal(seriesOptions.some((s) => s.program.id === "grp-youth-tech"), false);
  assert.equal(seriesOptions.some((s) => s.program.id === "doc-root-tech"), false);
});

// ============================================================================
// TEST CASE 11: Hybrid Programme defaults to non-series branch and optionally supports series classification
// ============================================================================
test("11. Hybrid Programme sets HYBRID, isEnrollable=true, canContainChildren=true, containerRole='branch' by default and optionally 'series'", () => {
  const defaultHybrid = buildCanonicalStructureValues({
    behaviour: "HYBRID",
  });
  assert.equal(defaultHybrid.nodeType, "HYBRID");
  assert.equal(defaultHybrid.isEnrollable, true);
  assert.equal(defaultHybrid.canContainChildren, true);
  assert.equal(defaultHybrid.containerRole, "branch");

  const seriesHybrid = buildCanonicalStructureValues({
    behaviour: "HYBRID",
    isLearningSeriesContainer: true,
    progressionRule: "flexible",
  });
  assert.equal(seriesHybrid.nodeType, "HYBRID");
  assert.equal(seriesHybrid.isEnrollable, true);
  assert.equal(seriesHybrid.canContainChildren, true);
  assert.equal(seriesHybrid.containerRole, "series");
  assert.equal(seriesHybrid.progressionRule, "flexible");
});

// ============================================================================
// TEST CASE 12: Moving a programme out of a series stops treating it as a series stage WITHOUT erasing historical progress
// ============================================================================
test("12. Moving a programme out of a series removes it from series stages while preserving completed historical progress", () => {
  const { map } = buildDynamicAcademyCatalogue();

  // Before move: stg-web-1 is Stage 1 of ser-web-seq
  assert.deepEqual(
    getSeriesStagePrograms("ser-web-seq", map).map((s) => s.id),
    ["stg-web-1", "stg-web-2"]
  );

  // Move stg-web-1 out of ser-web-seq to ordinary parent grp-youth-tech (nearestNonSeriesParent)
  const movedMap = new Map(map);
  const originalStage = movedMap.get("stg-web-1");
  movedMap.set("stg-web-1", {
    ...originalStage,
    parentProgramId: "grp-youth-tech",
  });

  // 1. No longer governed by ser-web-seq
  assert.equal(resolveNearestSeriesContainer("stg-web-1", movedMap), null);
  assert.deepEqual(
    getSeriesStagePrograms("ser-web-seq", movedMap).map((s) => s.id),
    ["stg-web-2"]
  );

  // 2. LearningPathwayEngine preserves completed progress record as a standalone completed unit
  const pathwaySummary = calculateStudentPathwayProgress({
    studentRecord: {
      id: "stu-1",
      selectedProgramIds: ["ser-web-seq", "stg-web-1"],
      completedStageProgramIds: ["stg-web-1"],
    },
    programsMap: movedMap,
    progressRecords: [
      {
        id: "stu-1_stg-web-1",
        studentId: "stu-1",
        programId: "stg-web-1",
        programTitle: "Web Foundations",
        programPath: "Technology Programme › Youth Tech Group › Web Foundations",
        progress: 100,
        status: "COMPLETED",
        completedLessons: 8,
        totalLessons: 8,
        completedTopics: ["HTML"],
        tutorNotes: "Completed with distinction",
        evidenceReference: "portfolio-1",
        assessmentIds: [],
        isManualOverride: true,
      },
    ],
    priorLearningRecords: [],
  });

  assert.equal(pathwaySummary.seriesPathways.length, 1);
  assert.deepEqual(
    pathwaySummary.seriesPathways[0].stages.map((s) => s.program.id),
    ["stg-web-2"]
  );
  assert.equal(pathwaySummary.standaloneUnits.length, 1);
  assert.equal(pathwaySummary.standaloneUnits[0].program.id, "stg-web-1");
  assert.equal(pathwaySummary.standaloneUnits[0].selfStatus, "COMPLETED");
  assert.equal(pathwaySummary.standaloneUnits[0].selfProgress, 100);

  // 3. Tutor progression core also preserves historical completion even if stored only in old series bucket
  const progEval = evaluateAllStudentSeriesProgressions({
    allPrograms: Array.from(movedMap.values()),
    selectedProgramIds: ["ser-web-seq", "stg-web-1"],
    completedStageIds: [],
    seriesProgressionMap: {
      "ser-web-seq": {
        seriesId: "ser-web-seq",
        completedStageProgramIds: ["stg-web-1"],
      },
    },
  });

  assert.deepEqual(
    progEval.byScopeId["ser-web-seq"].orderedStages.map((s) => s.id),
    ["stg-web-2"]
  );
  assert.equal(progEval.byScopeId["stg-web-1"].scopeKind, "standalone");
  assert.deepEqual(progEval.byScopeId["stg-web-1"].completedStageIds, ["stg-web-1"]);
});

// ============================================================================
// TEST CASE 13: Editing existing programme restores exact placement, classification & prevents circular parent cycles
// ============================================================================
test("13. Editing an existing programme restores exact primary/nested parent, expanded ancestors, behaviour, and blocks circular cycles", () => {
  const { map } = buildDynamicAcademyCatalogue();
  const editing = map.get("stg-web-1");

  const ctx = resolveParentPlacementContext(editing.parentProgramId, map);
  assert.equal(ctx.primaryParent?.id, "doc-root-tech");
  assert.equal(ctx.selectedParent?.id, "ser-web-seq");
  assert.deepEqual(ctx.expandedAncestorIds, ["doc-root-tech", "grp-youth-tech"]);
  assert.equal(deriveProgrammeBehaviourFromRecord(editing.nodeType), "STANDARD_ENROLLABLE");
  assert.equal(deriveProgrammeBehaviourFromRecord(map.get("grp-youth-tech").nodeType), "ORGANISATIONAL_GROUP");
  assert.equal(deriveProgrammeBehaviourFromRecord(map.get("hyb-makers").nodeType), "HYBRID");

  // Circular parenting safeguard must return { invalid: true } for self and descendants, { invalid: false } for valid parent
  assert.equal(wouldCreateHierarchyCycle("grp-youth-tech", "grp-youth-tech", map).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("grp-youth-tech", "ser-web-seq", map).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("grp-youth-tech", "stg-web-1", map).invalid, true);
  assert.equal(wouldCreateHierarchyCycle("grp-youth-tech", "doc-root-design", map).invalid, false);
});

// ============================================================================
// TEST CASE 14: Both programme editors share the unified structure component, canonical builder, and cycle check
// ============================================================================
test("14. Both ProgrammeEditorView.tsx and AdminProgramForm.tsx share ProgrammeStructureSection, canonical mapping, and .invalid cycle guard", () => {
  const editorPreviewPath = path.join(
    REPO_ROOT,
    "src/components/admin/programs-preview/ProgrammeEditorView.tsx"
  );
  const adminFormPath = path.join(REPO_ROOT, "src/pages/admin/AdminProgramForm.tsx");
  const sharedSectionPath = path.join(
    REPO_ROOT,
    "src/components/admin/ProgrammeStructureSection.tsx"
  );

  const editorPreviewSrc = fs.readFileSync(editorPreviewPath, "utf8");
  const adminFormSrc = fs.readFileSync(adminFormPath, "utf8");
  const sharedSectionSrc = fs.readFileSync(sharedSectionPath, "utf8");

  for (const [label, src] of [
    ["ProgrammeEditorView.tsx", editorPreviewSrc],
    ["AdminProgramForm.tsx", adminFormSrc],
  ]) {
    assert.match(src, /ProgrammeStructureSection/, `${label} must use ProgrammeStructureSection`);
    assert.match(
      src,
      /buildCanonicalStructureValues/,
      `${label} must use buildCanonicalStructureValues`
    );
    assert.match(
      src,
      /(wouldCreateHierarchyCycle\([\s\S]*?\)\.invalid|cycleCheck\s*=\s*wouldCreateHierarchyCycle\([\s\S]*?cycleCheck\.invalid)/,
      `${label} must check wouldCreateHierarchyCycle(...).invalid`
    );
    assert.equal(
      src.includes("root-technology-programme"),
      false,
      `${label} must NOT hardcode root-technology-programme fallback`
    );
    assert.equal(
      src.includes("prog-smart-techies"),
      false,
      `${label} must NOT hardcode prog-smart-techies fallback`
    );
  }

  // Shared section must render structured A / B / C / D sections and use dynamic primary parents
  assert.match(sharedSectionSrc, /getExistingPrimaryParentPrograms/);
  assert.match(sharedSectionSrc, /getSelectableChildParents/);
  assert.match(sharedSectionSrc, /getAvailableSeriesContainers/);
  assert.match(sharedSectionSrc, /A\. Programme Placement/);
  assert.match(sharedSectionSrc, /B\. Programme Behaviour/);
  assert.match(sharedSectionSrc, /C\. Learning Series/);
  assert.match(sharedSectionSrc, /D\. Additional Programme Settings/);
});

// ============================================================================
// TEST CASE 15: No hardcoded production programme defaults in editors/modals & legacy field compatibility preserved
// ============================================================================
test("15. Modals/editors contain zero hardcoded parent fallback IDs and legacy fields remain intact on normalized records", () => {
  const checkedFiles = [
    "src/components/admin/ProgrammeStructureSection.tsx",
    "src/components/admin/programs-preview/ProgrammeEditorView.tsx",
    "src/components/admin/programs-preview/MoveProgrammeModal.tsx",
    "src/components/admin/programs-preview/UnassignedProgrammesView.tsx",
    "src/components/admin/programs-preview/TutorProposalsView.tsx",
    "src/pages/admin/AdminProgramForm.tsx",
  ];

  for (const relPath of checkedFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
    assert.equal(
      src.includes("root-technology-programme"),
      false,
      `${relPath} must not contain hardcoded root-technology-programme fallback`
    );
    assert.equal(
      src.includes("prog-smart-techies"),
      false,
      `${relPath} must not contain hardcoded prog-smart-techies fallback`
    );
  }

  // Legacy fields (seriesName, stageNumber, nextProgramTitle) remain readable and preserved
  const { map } = buildDynamicAcademyCatalogue();
  const legacyStage = map.get("stg-web-1");
  assert.equal(legacyStage.seriesName, "Legacy Web Track");
  assert.equal(legacyStage.stageNumber, 1);
  assert.equal(legacyStage.nextProgramTitle, "Web Styling");
});
