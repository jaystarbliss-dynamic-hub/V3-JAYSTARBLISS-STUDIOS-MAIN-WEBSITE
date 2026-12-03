import { jsPDF } from 'jspdf';
import { CANONICAL_CLASSES, formatNormalizedClassDisplay } from '../classes';
import {
  JDI_COLORS,
  JDI_CONTACTS,
  PDF_LAYOUT,
  formatDocumentRefNo,
  formatLongDate,
  formatShortDateDDMMYY,
  sanitizePdfText,
  resolveDocumentIdentity,
  loadOfficialWatermarkAsset,
  drawInstitutionalDocumentHeader,
  preparePageBackgroundAndWatermark,
  applyFooterAcrossAllPages,
  drawTranslucentRect,
  getSafeBottomY,
} from './index';

export interface AccessPassPdfInput {
  studentId?: string;
  studentName: string;
  username: string;
  accessCode: string;
  portalUrl?: string;
  className?: string;
  schoolId?: string;
  schoolName?: string;
  enrolmentType?: string;
  parentId?: string;
  parentName?: string;
}

export interface BulkCredentialsPdfStudentRow {
  studentId?: string;
  studentName: string;
  className?: string;
  programName?: string;
  username: string;
  accessCode?: string;
  schoolId?: string;
  schoolName?: string;
  enrolmentType?: string;
  parentId?: string;
  parentName?: string;
  affiliationLabel?: string;
  status?: string;
}

export interface BulkCredentialsPdfOptions {
  students: BulkCredentialsPdfStudentRow[];
  schoolId?: string;
  schoolName?: string;
  enrolmentType?: string;
  parentId?: string;
  parentName?: string;
  headerTitleOverride?: string;
  cohortLabelOverride?: string;
  cohortFieldTitle?: string;
  showAffiliationSubline?: boolean;
  portalUrl?: string;
  fileName?: string;
}

export async function createAccessPassPdfDocument(data: AccessPassPdfInput): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = PDF_LAYOUT.MARGIN_X;
  const contentWidth = pageWidth - marginX * 2;
  const watermarkAsset = await loadOfficialWatermarkAsset();

  const identity = resolveDocumentIdentity({
    schoolId: data.schoolId,
    schoolName: data.schoolName,
    enrolmentType: data.enrolmentType,
    parentId: data.parentId,
    parentName: data.parentName,
  });

  const shortDate = formatShortDateDDMMYY(new Date());
  const refNo = formatDocumentRefNo(
    'JDI-ID',
    data.studentId || `${data.username}:${data.studentName}`
  );
  const portalUrl = sanitizePdfText(data.portalUrl || `https://${JDI_CONTACTS.portalUrl}`);
  const studentName = sanitizePdfText(data.studentName || 'Student');
  const className = sanitizePdfText(data.className || 'General');

  preparePageBackgroundAndWatermark(doc, watermarkAsset);

  let cursorY = drawInstitutionalDocumentHeader(doc, {
    institutionTitle: identity.headerTitle,
    subtitleLine: `OFFICIAL STUDENT PORTAL ACCESS PASS  |  DATE: ${shortDate}`,
    refNo,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(...JDI_COLORS.INK_BODY);
  doc.text(
    'Official student authentication credential for the Jaystarbliss Dynamic Institute Learning Portal.',
    marginX,
    cursorY
  );
  cursorY += 8;

  // Credential Card
  const cardH = 88;
  drawTranslucentRect(
    doc,
    marginX,
    cursorY,
    contentWidth,
    cardH,
    JDI_COLORS.ICE_BG,
    0.82,
    JDI_COLORS.ICE_BORDER,
    3
  );

  // Top Band inside card
  doc.setFillColor(...JDI_COLORS.NAVY_PRIMARY);
  doc.roundedRect(marginX, cursorY, contentWidth, 10, 2, 2, 'F');
  doc.rect(marginX, cursorY + 5, contentWidth, 5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...JDI_COLORS.WHITE);
  doc.text('AUTHORIZED LEARNER PORTAL CREDENTIALS', marginX + 6, cursorY + 6.6);

  const leftColX = marginX + 8;
  const rightColX = marginX + contentWidth * 0.54;

  // Row 1: Student Name & Class
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...JDI_COLORS.INK_MUTED);
  doc.text('STUDENT FULL NAME', leftColX, cursorY + 20);
  doc.text('CLASS / LEVEL', rightColX, cursorY + 20);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...JDI_COLORS.INK_DARK);
  doc.text(studentName, leftColX, cursorY + 26.5, { maxWidth: contentWidth * 0.48 });
  doc.text(className, rightColX, cursorY + 26.5, { maxWidth: contentWidth * 0.4 });

  // Row 2: Enrolment / School
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...JDI_COLORS.INK_MUTED);
  doc.text(identity.isSchoolDocument ? 'PARTNER SCHOOL' : 'ENROLMENT CLASSIFICATION', leftColX, cursorY + 37);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...JDI_COLORS.INK_BODY);
  doc.text(
    sanitizePdfText(identity.isSchoolDocument ? identity.schoolName : identity.enrolmentLabel),
    leftColX,
    cursorY + 42.5,
    { maxWidth: contentWidth - 16 }
  );

  // Divider inside card
  doc.setDrawColor(...JDI_COLORS.ICE_BORDER);
  doc.setLineWidth(0.3);
  doc.line(leftColX, cursorY + 48, marginX + contentWidth - 8, cursorY + 48);

  // Row 3: Username & Access Code
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...JDI_COLORS.INK_MUTED);
  doc.text('PORTAL USERNAME', leftColX, cursorY + 56);
  doc.text('ACCESS PASSCODE', rightColX, cursorY + 56);

  doc.setFont('courier', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...JDI_COLORS.NAVY_PRIMARY);
  doc.text(sanitizePdfText(data.username || 'student'), leftColX, cursorY + 63.5, {
    maxWidth: contentWidth * 0.48,
  });

  doc.setTextColor(...JDI_COLORS.CRIMSON);
  doc.text(sanitizePdfText(data.accessCode || '—'), rightColX, cursorY + 63.5, {
    maxWidth: contentWidth * 0.4,
  });

  // Row 4: Portal URL
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...JDI_COLORS.INK_MUTED);
  doc.text('PORTAL SIGN-IN URL:', leftColX, cursorY + 75);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...JDI_COLORS.NAVY_ROYAL);
  doc.text(portalUrl, leftColX, cursorY + 80.5, { maxWidth: contentWidth - 16 });

  cursorY += cardH + 10;

  // Security Notice
  drawTranslucentRect(
    doc,
    marginX,
    cursorY,
    contentWidth,
    24,
    JDI_COLORS.CREAM_BG,
    0.85,
    JDI_COLORS.CREAM_BORDER,
    2.2
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...JDI_COLORS.AMBER_TITLE);
  doc.text('CONFIDENTIAL SECURITY NOTICE:', marginX + 5, cursorY + 6.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...JDI_COLORS.AMBER_BODY);
  doc.text(
    'Keep this access code strictly private. Do not share your passcode with unauthorized persons.',
    marginX + 5,
    cursorY + 12.5
  );
  doc.text(
    `Issued on ${formatLongDate(new Date())}. Contact your school coordinator or tutor if a code rotation is needed.`,
    marginX + 5,
    cursorY + 17.5
  );

  applyFooterAcrossAllPages(doc);
  return doc;
}

export async function generateAccessPassPdf(data: AccessPassPdfInput): Promise<void> {
  const doc = await createAccessPassPdfDocument(data);
  const slug = (data.studentName || 'student').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  doc.save(`${slug}-access-pass.pdf`);
}

/**
 * Generates an official multi-page Student Credentials Directory PDF separated by Class / Grade:
 * - Grade 1 on Page 1
 * - Grade 2 on Page 2
 * - Grade 3 on Page 3
 * - Grade 4 on Page 4
 * - Grade 5 on Page 5, etc.
 * Uses the exact institutional visual design, watermark, header, and typography as Official Academic Performance Reports.
 */
export async function createBulkCredentialsByGradePdfDocument(
  options: BulkCredentialsPdfOptions
): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = PDF_LAYOUT.MARGIN_X;
  const contentWidth = pageWidth - marginX * 2;
  const watermarkAsset = await loadOfficialWatermarkAsset();

  const firstStudentWithSchool = options.students.find((s) => s.schoolName || s.schoolId);
  const distinctSchools = Array.from(
    new Set(
      options.students
        .map((s) => String(s.schoolName || '').trim())
        .filter((n) => n && n.toLowerCase() !== 'none')
    )
  );
  const hasPrivateStudents = options.students.some(
    (s) =>
      String(s.enrolmentType || '').toLowerCase().includes('private') ||
      (!s.schoolName && (!s.schoolId || s.schoolId === 'private'))
  );
  const isSingleHomogeneousSchool =
    Boolean(options.schoolName) || (distinctSchools.length === 1 && !hasPrivateStudents);

  const effectiveSchoolName = isSingleHomogeneousSchool
    ? options.schoolName || distinctSchools[0] || ''
    : '';
  const effectiveSchoolId = isSingleHomogeneousSchool
    ? options.schoolId || firstStudentWithSchool?.schoolId || ''
    : '';

  const identity = resolveDocumentIdentity({
    schoolId: effectiveSchoolId,
    schoolName: effectiveSchoolName,
    enrolmentType: options.enrolmentType,
    parentId: options.parentId,
    parentName: options.parentName,
  });

  const resolvedHeaderTitle = sanitizePdfText(
    options.headerTitleOverride
      ? options.headerTitleOverride.toUpperCase()
      : isSingleHomogeneousSchool && identity.isSchoolDocument
      ? identity.headerTitle
      : distinctSchools.length > 1 && !hasPrivateStudents
      ? 'SCHOOL STUDENTS'
      : hasPrivateStudents && distinctSchools.length === 0
      ? 'PRIVATE STUDENTS'
      : identity.headerTitle
  );

  const resolvedCohortFieldTitle = sanitizePdfText(
    options.cohortFieldTitle
      ? options.cohortFieldTitle.toUpperCase()
      : isSingleHomogeneousSchool && identity.isSchoolDocument
      ? 'PARTNER INSTITUTION'
      : 'INSTITUTION / COHORT SCOPE'
  );

  const resolvedCohortLabel = sanitizePdfText(
    options.cohortLabelOverride
      ? options.cohortLabelOverride
      : options.headerTitleOverride
      ? options.headerTitleOverride
      : isSingleHomogeneousSchool && identity.isSchoolDocument
      ? identity.schoolName
      : distinctSchools.length > 1 && !hasPrivateStudents
      ? `School Students (${distinctSchools.length} Partner Schools)`
      : hasPrivateStudents && distinctSchools.length === 0
      ? 'Private Students'
      : distinctSchools.length > 0 && hasPrivateStudents
      ? `All Assigned Students (${distinctSchools.length} School${distinctSchools.length === 1 ? '' : 's'} & Private)`
      : identity.enrolmentLabel
  );

  const showAffiliationSubline =
    options.showAffiliationSubline !== undefined
      ? options.showAffiliationSubline
      : !isSingleHomogeneousSchool;

  const shortDate = formatShortDateDDMMYY(new Date());
  const portalUrl = sanitizePdfText(options.portalUrl || `https://${JDI_CONTACTS.portalUrl}`);

  // Group students by normalized canonical Grade (Grade 1, Grade 2, Grade 3, ...)
  const gradeMap = new Map<string, BulkCredentialsPdfStudentRow[]>();
  for (const s of options.students) {
    const normalizedGrade = formatNormalizedClassDisplay(s.className || 'Grade 1', 'Grade 1');
    const bucket = gradeMap.get(normalizedGrade) || [];
    bucket.push({
      ...s,
      className: normalizedGrade,
    });
    gradeMap.set(normalizedGrade, bucket);
  }

  const orderedCanonical: readonly string[] = CANONICAL_CLASSES;
  const sortedGrades = Array.from(gradeMap.entries()).sort((a, b) => {
    const idxA = orderedCanonical.indexOf(a[0]);
    const idxB = orderedCanonical.indexOf(b[0]);
    if (idxA >= 0 && idxB >= 0) return idxA - idxB;
    if (idxA >= 0) return -1;
    if (idxB >= 0) return 1;
    return a[0].localeCompare(b[0], undefined, { numeric: true });
  });

  const rowsPerPage = showAffiliationSubline ? 16 : 18;
  let isFirstPageOfDocument = true;

  for (const [gradeName, rawGradeStudents] of sortedGrades) {
    const gradeStudents = [...rawGradeStudents].sort((a, b) =>
      String(a.studentName || '').localeCompare(String(b.studentName || ''), undefined, {
        sensitivity: 'base',
      })
    );

    const totalChunks = Math.max(1, Math.ceil(gradeStudents.length / rowsPerPage));

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx += 1) {
      if (!isFirstPageOfDocument) {
        doc.addPage();
      }
      isFirstPageOfDocument = false;

      const pageStudents = gradeStudents.slice(
        chunkIdx * rowsPerPage,
        (chunkIdx + 1) * rowsPerPage
      );
      const refNo = formatDocumentRefNo(
        'JDI-CRED',
        `${resolvedHeaderTitle || 'ROSTER'}:${gradeName}:${chunkIdx + 1}`
      );

      preparePageBackgroundAndWatermark(doc, watermarkAsset);

      const subtitleSuffix =
        totalChunks > 1 ? ` (PART ${chunkIdx + 1} OF ${totalChunks})` : '';
      let y = drawInstitutionalDocumentHeader(doc, {
        institutionTitle: resolvedHeaderTitle,
        subtitleLine: `OFFICIAL STUDENT PORTAL CREDENTIALS DIRECTORY • ${gradeName.toUpperCase()}${subtitleSuffix}  |  DATE: ${shortDate}`,
        refNo,
      });

      // SECTION 1: Grade & Cohort Summary Card (Official Academic Report Style)
      const summaryH = 23;
      drawTranslucentRect(
        doc,
        marginX,
        y,
        contentWidth,
        summaryH,
        JDI_COLORS.ICE_BG,
        0.8,
        JDI_COLORS.ICE_BORDER,
        2.5
      );

      const col1X = marginX + 5;
      const col2X = marginX + contentWidth * 0.56;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...JDI_COLORS.INK_MUTED);
      doc.text(resolvedCohortFieldTitle, col1X, y + 6.2);
      doc.text('CLASS / GRADE SECTION', col2X, y + 6.2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...JDI_COLORS.INK_DARK);
      doc.text(resolvedCohortLabel, col1X, y + 11.4, { maxWidth: contentWidth * 0.5 });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(...JDI_COLORS.NAVY_PRIMARY);
      doc.text(
        sanitizePdfText(
          `${gradeName.toUpperCase()}  (${gradeStudents.length} STUDENT${
            gradeStudents.length === 1 ? '' : 'S'
          })`
        ),
        col2X,
        y + 11.4
      );

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...JDI_COLORS.INK_MUTED);
      doc.text('PORTAL SIGN-IN URL:', col1X, y + 18.2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...JDI_COLORS.NAVY_ROYAL);
      doc.text(portalUrl, col1X + 31, y + 18.2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...JDI_COLORS.INK_MUTED);
      doc.text('PAGE SCOPE:', col2X, y + 18.2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...JDI_COLORS.INK_BODY);
      const startRowNum = chunkIdx * rowsPerPage + 1;
      const endRowNum = chunkIdx * rowsPerPage + pageStudents.length;
      doc.text(
        sanitizePdfText(
          `Showing ${startRowNum}-${endRowNum} of ${gradeStudents.length} in ${gradeName}`
        ),
        col2X + 20,
        y + 18.2
      );

      y += summaryH + 5;

      // SECTION 2: Student Credentials Table Header
      const tableHeaderH = 8;
      doc.setFillColor(...JDI_COLORS.NAVY_PRIMARY);
      doc.roundedRect(marginX, y, contentWidth, tableHeaderH, 1.5, 1.5, 'F');

      const cSnX = marginX + 3;
      const cNameX = marginX + 13;
      const cClassX = marginX + 70;
      const cProgX = marginX + 93;
      const cUserX = marginX + 128;
      const cCodeX = marginX + 158;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...JDI_COLORS.WHITE);
      doc.text('S/N', cSnX, y + 5.3);
      doc.text('STUDENT FULL NAME', cNameX, y + 5.3);
      doc.text('CLASS', cClassX, y + 5.3);
      doc.text('PROGRAMME / TRACK', cProgX, y + 5.3);
      doc.text('USERNAME', cUserX, y + 5.3);
      doc.text('ACCESS CODE', cCodeX, y + 5.3);

      y += tableHeaderH + 0.8;

      // Table Rows
      const rowH = showAffiliationSubline ? 9.4 : 8.4;
      pageStudents.forEach((student, idx) => {
        const globalIndex = chunkIdx * rowsPerPage + idx + 1;
        const rowBg = idx % 2 === 0 ? JDI_COLORS.WHITE : JDI_COLORS.SOFT_TINT;

        drawTranslucentRect(
          doc,
          marginX,
          y,
          contentWidth,
          rowH,
          rowBg,
          0.78,
          JDI_COLORS.BORDER_LIGHT,
          0
        );

        const affiliationText = sanitizePdfText(
          student.affiliationLabel ||
            (student.schoolName
              ? student.schoolName
              : student.parentName
              ? `Parent-Enrolled (${student.parentName})`
              : 'Private Student')
        );
        const hasSubline = showAffiliationSubline && Boolean(affiliationText);
        const textY = hasSubline ? y + 4.3 : y + 5.5;

        // S/N
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(...JDI_COLORS.INK_MUTED);
        doc.text(String(globalIndex).padStart(2, '0'), cSnX, y + rowH * 0.62);

        // Student Full Name (+ Affiliation Subline when multi-school / private export)
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.3);
        doc.setTextColor(...JDI_COLORS.INK_DARK);
        doc.text(
          sanitizePdfText(student.studentName || 'Student').slice(0, 34),
          cNameX,
          textY,
          { maxWidth: 54 }
        );
        if (hasSubline) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.4);
          doc.setTextColor(...JDI_COLORS.INK_MUTED);
          doc.text(affiliationText.slice(0, 42), cNameX, y + 7.8, { maxWidth: 54 });
        }

        const midY = y + rowH * 0.62;

        // Class
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(...JDI_COLORS.NAVY_PRIMARY);
        doc.text(sanitizePdfText(student.className || gradeName), cClassX, midY, {
          maxWidth: 21,
        });

        // Programme / Track
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(...JDI_COLORS.INK_BODY);
        doc.text(
          sanitizePdfText(student.programName || 'Digital Literacy').slice(0, 24),
          cProgX,
          midY,
          { maxWidth: 33 }
        );

        // Username
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(...JDI_COLORS.NAVY_PRIMARY);
        doc.text(
          sanitizePdfText(student.username || student.studentId || '—').slice(0, 18),
          cUserX,
          midY,
          { maxWidth: 28 }
        );

        // Access Code
        const cleanCode = String(student.accessCode || '').trim();
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.6);
        if (cleanCode) {
          doc.setTextColor(...JDI_COLORS.CRIMSON);
          doc.text(sanitizePdfText(cleanCode), cCodeX, midY, { maxWidth: 22 });
        } else {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          doc.setTextColor(...JDI_COLORS.INK_MUTED);
          doc.text('ISSUED (HASHED)', cCodeX, midY, { maxWidth: 22 });
        }

        y += rowH;
      });

      y += 4;

      // Confidential Notice Banner at bottom of each Grade section
      if (y + 16 <= getSafeBottomY(doc)) {
        drawTranslucentRect(
          doc,
          marginX,
          y,
          contentWidth,
          14.5,
          JDI_COLORS.CREAM_BG,
          0.85,
          JDI_COLORS.CREAM_BORDER,
          2
        );
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(...JDI_COLORS.AMBER_TITLE);
        doc.text(
          `CONFIDENTIAL ${gradeName.toUpperCase()} CREDENTIAL ROSTER:`,
          marginX + 4,
          y + 5.4
        );
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(...JDI_COLORS.AMBER_BODY);
        doc.text(
          `Distribute each student's username and access code privately to authorized learners/parents in ${gradeName}.`,
          marginX + 4,
          y + 10.6
        );
      }
    }
  }

  applyFooterAcrossAllPages(doc);
  return doc;
}

export async function generateBulkCredentialsByGradePdf(
  options: BulkCredentialsPdfOptions
): Promise<void> {
  const doc = await createBulkCredentialsByGradePdfDocument(options);
  const defaultSlug = (
    options.headerTitleOverride ||
    options.schoolName ||
    'student-credentials-by-grade'
  )
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  const finalFileName =
    options.fileName ||
    `${defaultSlug || 'student-credentials'}-${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(finalFileName);
}
