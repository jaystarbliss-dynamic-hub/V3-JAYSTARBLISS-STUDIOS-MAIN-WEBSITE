import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  resolvePageGeometry,
  getPageContentStartPx,
  getPageContentMaxPx,
  planPaginatedBlocks,
} from '../src/lib/documents/paginationEngine.ts';

import {
  classifyLearnerType,
  resolveAuthorizedRecipientInfo,
  revalidateRecipientForLearner,
  filterAuthorizedLearners,
  isDocumentBodyEmpty,
  applyLearnerSelectionRevalidation,
} from '../src/lib/documents/manualReportWorkflow.ts';

/* ============================================================================
 * 1. WORKFLOW, LEARNER CLASSIFICATION & AUTHORIZED RECIPIENT TESTS
 * ============================================================================ */

const SAMPLE_SCHOOLS = [
  {
    id: 'school-alpha',
    name: 'Alpha Academy',
    adminUid: 'admin-alpha-1',
    adminName: 'Mrs. Bello',
    adminEmail: 'principal@alpha.edu',
  },
];

const SAMPLE_LEARNERS = [
  {
    id: 'stu-school-both',
    name: 'Tunde Adeyemi',
    enrolmentCategory: 'SCHOOL',
    schoolId: 'school-alpha',
    schoolName: 'Alpha Academy',
    className: 'Grade 6',
    programmeName: 'Robotics',
    parentUid: 'parent-1',
    parentName: 'Mr. Adeyemi',
    parentEmail: 'adeyemi@example.com',
  },
  {
    id: 'stu-school-admin-only',
    name: 'Ngozi Okafor',
    enrolmentCategory: 'SCHOOL',
    schoolId: 'school-alpha',
    schoolName: 'Alpha Academy',
    className: 'Grade 5',
    programmeName: 'Coding',
  },
  {
    id: 'stu-private-parent',
    name: 'Kemi Balogun',
    enrolmentCategory: 'PRIVATE',
    programmeName: 'Python Lab',
    parentUid: 'parent-2',
    parentName: 'Mrs. Balogun',
    parentEmail: 'balogun@example.com',
  },
  {
    id: 'stu-private-unlinked',
    name: 'Unlinked Private Learner',
    enrolmentCategory: 'PRIVATE',
    programmeName: 'Scratch',
  },
];

test('Learner classification and strict authorized recipient rules enforce Private vs School boundaries', () => {
  assert.equal(classifyLearnerType(SAMPLE_LEARNERS[0]), 'SCHOOL');
  assert.equal(classifyLearnerType(SAMPLE_LEARNERS[2]), 'PRIVATE');

  // School learner with both parent & school admin gets all 3 authorized options
  const schoolBothInfo = resolveAuthorizedRecipientInfo(SAMPLE_LEARNERS[0], SAMPLE_SCHOOLS);
  assert.deepEqual(
    schoolBothInfo.options.map((o) => o.scope),
    ['PARENT_GUARDIAN', 'SCHOOL_ADMIN', 'BOTH']
  );

  // School learner without linked parent gets ONLY SCHOOL_ADMIN
  const schoolAdminOnlyInfo = resolveAuthorizedRecipientInfo(SAMPLE_LEARNERS[1], SAMPLE_SCHOOLS);
  assert.deepEqual(
    schoolAdminOnlyInfo.options.map((o) => o.scope),
    ['SCHOOL_ADMIN']
  );

  // Private learner MUST strictly allow PARENT_GUARDIAN only (never SCHOOL_ADMIN or BOTH)
  const privateParentInfo = resolveAuthorizedRecipientInfo(SAMPLE_LEARNERS[2], SAMPLE_SCHOOLS);
  assert.deepEqual(
    privateParentInfo.options.map((o) => o.scope),
    ['PARENT_GUARDIAN']
  );

  // Individually enrolled private learner (no linked parent) routes strictly to STUDENT_SELF
  const privateIndividualInfo = resolveAuthorizedRecipientInfo(SAMPLE_LEARNERS[3], SAMPLE_SCHOOLS);
  assert.deepEqual(
    privateIndividualInfo.options.map((o) => o.scope),
    ['STUDENT_SELF']
  );
  assert.equal(privateIndividualInfo.privateEnrollmentOrigin, 'INDIVIDUAL');
});

test('Switching learners revalidates invalid recipients without resetting document content', () => {
  const initialState = {
    learnerType: 'SCHOOL',
    selectedSchoolId: 'school-alpha',
    selectedClass: 'Grade 6',
    selectedProgrammeFilter: '',
    selectedLearnerId: 'stu-school-both',
    recipientScope: 'SCHOOL_ADMIN',
    title: 'Custom Termly Report Title',
    subjectOrProgramme: 'Robotics',
    reportingPeriod: 'Term 2 — 2026',
    reportDate: '2026-05-10',
  };

  // Switching from School learner (SCHOOL_ADMIN) -> Private learner must reset recipient to PARENT_GUARDIAN
  const afterPrivateSwitch = applyLearnerSelectionRevalidation(
    initialState,
    SAMPLE_LEARNERS[2],
    SAMPLE_SCHOOLS,
    { preserveCustomTitle: true }
  );
  assert.equal(afterPrivateSwitch.learnerType, 'PRIVATE');
  assert.equal(afterPrivateSwitch.selectedSchoolId, '');
  assert.equal(afterPrivateSwitch.recipientScope, 'PARENT_GUARDIAN');
  assert.equal(afterPrivateSwitch.title, 'Custom Termly Report Title');

  // Switching to an individually enrolled private learner resets invalid PARENT_GUARDIAN to STUDENT_SELF
  const individualScope = revalidateRecipientForLearner(
    SAMPLE_LEARNERS[3],
    'PARENT_GUARDIAN',
    SAMPLE_SCHOOLS
  );
  assert.equal(individualScope, 'STUDENT_SELF');

  // Switching to a parent-linked private learner blocks STUDENT_SELF and enforces PARENT_GUARDIAN
  const parentOnlyScope = revalidateRecipientForLearner(
    SAMPLE_LEARNERS[2],
    'STUDENT_SELF',
    SAMPLE_SCHOOLS
  );
  assert.equal(parentOnlyScope, 'PARENT_GUARDIAN');

  // Filtering learners respects category, school, class, and search
  const filteredSchool = filterAuthorizedLearners(SAMPLE_LEARNERS, {
    learnerType: 'SCHOOL',
    schoolId: 'school-alpha',
    className: 'Grade 6',
  });
  assert.deepEqual(
    filteredSchool.map((l) => l.id),
    ['stu-school-both']
  );

  const filteredPrivate = filterAuthorizedLearners(SAMPLE_LEARNERS, {
    learnerType: 'PRIVATE',
    searchQuery: 'balogun',
  });
  assert.deepEqual(
    filteredPrivate.map((l) => l.id),
    ['stu-private-parent']
  );
});

test('Blank document detection accurately distinguishes empty vs authored bodies', () => {
  assert.equal(isDocumentBodyEmpty(''), true);
  assert.equal(isDocumentBodyEmpty('<p></p>'), true);
  assert.equal(isDocumentBodyEmpty('<p><br></p>'), true);
  assert.equal(isDocumentBodyEmpty('<p>&nbsp;  </p>'), true);
  assert.equal(isDocumentBodyEmpty('<p>Tunde demonstrated mastery in robotics.</p>'), false);
  assert.equal(isDocumentBodyEmpty('<img src="data:image/png;base64,abc" />'), false);
  assert.equal(isDocumentBodyEmpty('<table><tr><td>Score</td></tr></table>'), false);
  assert.equal(isDocumentBodyEmpty('<hr data-page-break="true" />'), false);
});

/* ============================================================================
 * 2. UNIFIED PAGINATION ENGINE TESTS (ALL SECTION 10 SCENARIOS)
 * ============================================================================ */

function makeSyntheticLines(lineCount, lineHeightPx = 22) {
  return Array.from({ length: lineCount }, (_, idx) => ({
    topOffsetPx: idx * lineHeightPx,
    bottomOffsetPx: (idx + 1) * lineHeightPx,
    breakOffset: idx * 60,
  }));
}

test('Long single paragraph flows cleanly across 3 pages without overflowing footer or page gaps', () => {
  const geo = resolvePageGeometry({ paperSize: 'A4', orientation: 'portrait', marginPreset: 'normal' });
  // Page 1 printable height is ~815px (~37 lines at 22px). 95 lines = 2090px -> spans 3 pages!
  const lines = makeSyntheticLines(95, 22);
  const plan = planPaginatedBlocks(
    [
      {
        id: 'long-p',
        kind: 'paragraph',
        heightPx: 95 * 22,
        marginTopPx: 0,
        marginBottomPx: 10,
        lines,
      },
    ],
    geo
  );

  assert.equal(plan.totalPages, 3, '95-line paragraph must paginate cleanly across 3 A4 pages');
  const placed = plan.placements[0];
  assert.equal(placed.startPage, 1);
  assert.equal(placed.endPage, 3);
  assert.equal(placed.beforeSpacerPx, 0, 'Long paragraph starting at top of Page 1 must NOT be pushed wholly to Page 2');
  assert.equal(placed.inlineSplits.length, 2, 'Long paragraph spanning 3 pages must have exactly 2 intra-paragraph page splits');
  assert.equal(placed.inlineSplits[0].targetPage, 2);
  assert.equal(placed.inlineSplits[1].targetPage, 3);
  assert.ok(
    placed.inlineSplits[0].spacerPx >= geo.footerReservedPx + geo.pageGapPx + geo.subpageContentTopPx - 24,
    'Intra-paragraph spacer must clear footer + page gap + continuation header'
  );
});

test('Heading keep-with-next prevents orphaned headings at the bottom of a page', () => {
  const geo = resolvePageGeometry();
  const page1Printable = geo.page1PrintableHeightPx; // 815px
  // Fill Page 1 down to 45px remaining, then add a 28px heading + 60px paragraph
  const plan = planPaginatedBlocks(
    [
      { id: 'filler', kind: 'other', heightPx: page1Printable - 45, marginBottomPx: 0 },
      { id: 'sec-h2', kind: 'heading', heightPx: 28, marginTopPx: 10, marginBottomPx: 6 },
      { id: 'sec-p', kind: 'paragraph', heightPx: 60, lines: makeSyntheticLines(3, 20) },
    ],
    geo
  );

  assert.equal(plan.totalPages, 2);
  assert.equal(plan.placements[1].startPage, 2, 'Heading near page bottom must move to Page 2 with its paragraph');
  assert.equal(plan.placements[2].startPage, 2);
  assert.ok(plan.placements[1].beforeSpacerPx > 0);
});

test('Mixed font sizes, lists, tables, images, manual page breaks, and dynamic deletion shrink work consistently', () => {
  const geo = resolvePageGeometry();

  // 1. Mixed font sizes (tall 36px lines + 18px lines)
  const mixedLines = [
    { topOffsetPx: 0, bottomOffsetPx: 36, breakOffset: 0 },
    { topOffsetPx: 36, bottomOffsetPx: 72, breakOffset: 40 },
    { topOffsetPx: 72, bottomOffsetPx: 90, breakOffset: 80 },
    { topOffsetPx: 90, bottomOffsetPx: 108, breakOffset: 120 },
  ];
  const mixedPlan = planPaginatedBlocks(
    [
      { id: 'lead', kind: 'other', heightPx: geo.page1PrintableHeightPx - 75 },
      { id: 'mixed-p', kind: 'paragraph', heightPx: 108, lines: mixedLines },
    ],
    geo
  );
  assert.equal(mixedPlan.totalPages, 2);
  assert.equal(mixedPlan.placements[1].startPage, 1);
  assert.equal(mixedPlan.placements[1].endPage, 2);
  assert.equal(mixedPlan.placements[1].inlineSplits[0].breakOffset, 80);

  // 2. Multi-page table rows (25 rows × 45px = 1125px -> spans 2 pages, each row intact)
  const tableRows = Array.from({ length: 25 }, (_, i) => ({
    id: `row-${i}`,
    kind: 'table-row',
    heightPx: 45,
  }));
  const tablePlan = planPaginatedBlocks(tableRows, geo);
  assert.equal(tablePlan.totalPages, 2);
  for (const row of tablePlan.placements) {
    assert.equal(row.startPage, row.endPage, 'Table rows should not split mid-row across pages');
    assert.ok(
      row.endY <= getPageContentMaxPx(geo, row.startPage) + 1,
      `Table row ${row.id} exceeded page ${row.startPage} content max`
    );
    assert.ok(
      row.startY >= getPageContentStartPx(geo, row.startPage) - 1,
      `Table row ${row.id} started above page ${row.startPage} content top`
    );
  }

  // 3. Atomic image near bottom pushes cleanly to Page 2
  const imgPlan = planPaginatedBlocks(
    [
      { id: 'intro', kind: 'other', heightPx: geo.page1PrintableHeightPx - 120 },
      { id: 'chart-img', kind: 'image', heightPx: 260 },
    ],
    geo
  );
  assert.equal(imgPlan.totalPages, 2);
  assert.equal(imgPlan.placements[1].startPage, 2);
  assert.equal(imgPlan.placements[1].startY, getPageContentStartPx(geo, 2));

  // 4. Manual page break forces next block to Page 2 immediately
  const breakPlan = planPaginatedBlocks(
    [
      { id: 'p1', kind: 'paragraph', heightPx: 40 },
      { id: 'pb', kind: 'page-break', heightPx: 18 },
      { id: 'p2', kind: 'paragraph', heightPx: 40 },
    ],
    geo
  );
  assert.equal(breakPlan.totalPages, 2);
  assert.equal(breakPlan.placements[0].startPage, 1);
  assert.equal(breakPlan.placements[2].startPage, 2);
  assert.equal(breakPlan.placements[2].startY, getPageContentStartPx(geo, 2));

  // 5. Dynamic deletion shrinks page count back to 1
  const shrunkPlan = planPaginatedBlocks(
    [{ id: 'p1', kind: 'paragraph', heightPx: 40 }],
    geo
  );
  assert.equal(shrunkPlan.totalPages, 1);

  // 6. Paper orientation reflow (A4 portrait vs landscape changes printable height)
  const landscapeGeo = resolvePageGeometry({
    paperSize: 'A4',
    orientation: 'landscape',
    marginPreset: 'normal',
  });
  assert.ok(landscapeGeo.pageWidthPx > landscapeGeo.pageHeightPx);
  assert.ok(landscapeGeo.page1PrintableHeightPx < geo.page1PrintableHeightPx);
});

/* ============================================================================
 * 3. ARCHITECTURAL CONTRACTS: MANUAL SAVE ONLY, BLANK DEFAULT & SELECTION SAFETY
 * ============================================================================ */

test('Manual performance reports strictly disable autosave and zero-write during wizard/typing', () => {
  const workspaceSrc = fs.readFileSync(
    path.resolve('src/components/documents/TutorProgressReportsWorkspace.tsx'),
    'utf8'
  );
  assert.match(workspaceSrc, /manualSaveOnly=\{true\}/, 'Workspace must enforce manualSaveOnly={true}');
  assert.match(workspaceSrc, /onAutosave=\{undefined\}/, 'Workspace must explicitly disable onAutosave');
  assert.match(workspaceSrc, /ManualReportWizard/, 'Workspace must use guided ManualReportWizard');
  assert.match(workspaceSrc, /ReportSettingsDrawer/, 'Workspace must house settings in ReportSettingsDrawer');
  assert.match(workspaceSrc, /beforeunload/, 'Workspace must warn before closing with unsaved changes');
  assert.match(workspaceSrc, /sendInFlightRef/, 'Workspace must prevent duplicate publish/send clicks');
  assert.doesNotMatch(
    workspaceSrc,
    /headerSlot=\{/,
    'Cluttered inline headerSlot form must be removed from TutorProgressReportsWorkspace'
  );

  const wizardSrc = fs.readFileSync(
    path.resolve('src/components/documents/ManualReportWizard.tsx'),
    'utf8'
  );
  assert.match(wizardSrc, /useState<WizardTemplateChoiceId>\('blank'\)/, 'Wizard must default to Blank Document');
  assert.match(wizardSrc, /let initialContentHtml = '';/, 'Blank document must start genuinely empty');
  assert.doesNotMatch(
    wizardSrc,
    /saveTutorProgressReportDraft|sendTutorProgressReportToParent|addDoc|setDoc|updateDoc/,
    'Wizard must NEVER write to Firestore'
  );
});

test('Live editor enforces non-destructive pagination decorations, pointer selection safety, and template overwrite guard', () => {
  const studioSrc = fs.readFileSync(
    path.resolve('src/components/documents/DocumentStudio.tsx'),
    'utf8'
  );
  assert.match(studioSrc, /LivePaginationExtension/, 'DocumentStudio must use LivePaginationExtension');
  assert.match(studioSrc, /manualSaveOnlyRef/, 'DocumentStudio must honor manualSaveOnly guard');
  assert.match(studioSrc, /isPointerSelectingRef/, 'DocumentStudio must guard mouse drag selection');
  assert.match(studioSrc, /transformPastedHTML/, 'DocumentStudio must sanitize pasted Word/Docs HTML');
  assert.match(
    studioSrc,
    /Replace existing document content\?/,
    'DocumentStudio must prompt before overwriting non-empty content with a template'
  );

  const extSrc = fs.readFileSync(
    path.resolve('src/lib/documents/editorExtensions.ts'),
    'utf8'
  );
  assert.match(extSrc, /Decoration\.widget/, 'Live pagination must use ProseMirror Decoration.widget');
  assert.match(extSrc, /ignoreSelection:\s*true/, 'Pagination spacers must ignore selection so mouse drag never breaks');
  assert.match(extSrc, /isPointerSelecting\(\)/, 'Live pagination must skip reflow while user is dragging selection');

  const frameSrc = fs.readFileSync(
    path.resolve('src/components/documents/OfficialA4PageFrame.tsx'),
    'utf8'
  );
  assert.match(
    frameSrc,
    /pointer-events-none select-none flex flex-col relative z-0/,
    'Background sheet stack must never intercept mouse events or text selection'
  );

  const exporterSrc = fs.readFileSync(
    path.resolve('src/lib/documents/documentExporter.ts'),
    'utf8'
  );
  assert.match(exporterSrc, /pageBreakBefore:/, 'DOCX exporter must honor manual page breaks');
  assert.match(exporterSrc, /keepNext:\s*true/, 'DOCX exporter must keep headings with following content');
  assert.match(exporterSrc, /resolvePageGeometry/, 'Exporters must share unified page geometry');
});
