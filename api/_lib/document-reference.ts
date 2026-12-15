import { FieldValue, type Firestore } from "firebase-admin/firestore";

/**
 * Normalizes any institutional reference string for exact case- and punctuation-insensitive lookup.
 * e.g. "JDI-1S5VBT01XGC" -> "JDI1S5VBT01XGC", "jdi-op3c4d26a001" -> "JDIOP3C4D26A001".
 */
export function normalizeReferenceCode(raw?: string | number | null): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

/**
 * Exact server-side parity with `formatDocumentRefNo` in `src/lib/pdf/documentBranding.ts`.
 * Produces the identical deterministic JDI reference number for any prefix and seed.
 */
export function formatDocumentRefNo(prefix = "JDI", seed?: string | number | null): string {
  const cleanPrefix =
    String(prefix || "JDI")
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "")
      .replace(/^-+|-+$/g, "")
      .slice(0, 10) || "JDI";

  const rawSeed = String(seed ?? "").trim();
  if (rawSeed) {
    const cleanAlpha = rawSeed.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanAlpha.startsWith(`${cleanPrefix}`) && cleanAlpha.length >= 8 && cleanAlpha.length <= 16) {
      return `${cleanPrefix}-${cleanAlpha.slice(cleanPrefix.length)}`;
    }
    if (rawSeed.toUpperCase().startsWith("JDI-") && rawSeed.length <= 22) {
      return rawSeed.toUpperCase();
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < rawSeed.length; i += 1) {
      const ch = rawSeed.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    }
    const token = `${h1.toString(36)}${h2.toString(36)}`
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .padEnd(11, "X")
      .slice(0, 11);
    return `${cleanPrefix}-${token}`;
  }

  const timeToken = Date.now().toString(36).toUpperCase().padStart(8, "0").slice(-8);
  const randToken = Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(3, "0");
  return `${cleanPrefix}-${timeToken}${randToken}`;
}

export function coerceIsoString(value: any): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (typeof value?.toDate === "function") {
    try {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : "";
    } catch {
      return "";
    }
  }
  if (typeof value?.seconds === "number") {
    return new Date(value.seconds * 1000).toISOString();
  }
  if (typeof value?._seconds === "number") {
    return new Date(value._seconds * 1000).toISOString();
  }
  return "";
}

/**
 * Resolves the canonical reference number for a `jdiExamAttempts` record.
 */
export function resolveAttemptReferenceNumber(attemptId: string, data?: Record<string, any> | null): string {
  const stored = String(data?.referenceNumber || data?.refNo || data?.reportRef || "").trim();
  if (stored && stored.toUpperCase().startsWith("JDI")) {
    return stored.toUpperCase();
  }
  return formatDocumentRefNo("JDI", attemptId);
}

/**
 * Resolves the canonical reference number for an exam master record (`jdiExams`, `schoolExams`, `exams`).
 */
export function resolveExamReferenceNumber(examId: string, data?: Record<string, any> | null): string {
  const stored = String(data?.referenceNumber || data?.refNo || data?.reportRef || "").trim();
  if (stored && stored.toUpperCase().startsWith("JDI")) {
    return stored.toUpperCase();
  }
  return formatDocumentRefNo("JDI", examId);
}

/**
 * Resolves the canonical reference number for a `tutorProgressReports` record.
 */
export function resolveTutorProgressReportReference(
  docId: string,
  data?: Record<string, any> | null
): string {
  const stored = String(data?.referenceNumber || data?.reportRef || data?.refNo || "").trim();
  if (stored && stored.toUpperCase().startsWith("JDI")) {
    return stored.toUpperCase();
  }
  return formatDocumentRefNo("JDI-RPT", docId || String(data?.title || "Progress Report"));
}

/**
 * Computes ALL candidate normalized reference codes (canonical + historical/legacy PDF seeds)
 * that may have been printed on a PDF for a given record.
 */
export function collectCandidateNormalizedRefs(params: {
  sourceCollection: string;
  id: string;
  data: Record<string, any>;
}): { canonicalRef: string; candidateRefs: string[]; candidateNormalized: Set<string> } {
  const { sourceCollection, id, data } = params;
  const refs = new Set<string>();
  const addRef = (v?: string | null) => {
    const clean = String(v || "").trim();
    if (!clean) return;
    refs.add(clean.toUpperCase());
  };

  // Explicit stored fields on any collection
  for (const field of [
    "reportRef",
    "referenceNumber",
    "refNo",
    "normalizedRef",
    "documentRef",
    "reference",
    "examCode",
    "reportCode",
    "certificateCode",
    "certificateId",
    "invoiceNumber",
    "receiptNumber",
    "studentCode",
    "code",
  ]) {
    const val = data?.[field];
    if (typeof val === "string" && val.trim()) {
      addRef(val);
    }
  }

  // Raw document ID and clean JDI-formatted ID
  addRef(id);
  addRef(formatDocumentRefNo("JDI", id));

  const examId = String(data?.examId || "").trim();
  const studentId = String(data?.studentId || "").trim();
  const studentName = String(data?.studentName || data?.fullName || "").trim();
  const submittedAt = coerceIsoString(data?.submittedAt || data?.completedAt || data?.createdAt);
  const title = String(data?.title || data?.examTitle || data?.name || "").trim();
  const schoolId = String(data?.schoolId || data?.school_id || "").trim();
  const versionNum = Math.max(1, Number(data?.version || 1) || 1);

  if (sourceCollection === "jdiExamAttempts") {
    if (examId && studentId) {
      addRef(formatDocumentRefNo("JDI", `${examId}-${studentId}`));
      addRef(formatDocumentRefNo("JDI", `${examId}_${studentId}`));
      addRef(formatDocumentRefNo("JDI", `${examId}:${studentId}`));
    }
    if (examId || studentName) {
      addRef(formatDocumentRefNo("JDI", `${examId}:${studentName}:${submittedAt}`));
      addRef(formatDocumentRefNo("JDI", `${examId}:${studentName}:`));
    }
    if (data?.attemptId && String(data.attemptId) !== id) {
      addRef(formatDocumentRefNo("JDI", String(data.attemptId)));
    }
  } else if (sourceCollection === "academicPerformanceReports") {
    addRef(formatDocumentRefNo("JDI-RPT", id));
    addRef(formatDocumentRefNo("JDI-TRM", id));
    addRef(formatDocumentRefNo("JDI-SES", id));
    addRef(formatDocumentRefNo("JDI-PRG", id));
    addRef(formatDocumentRefNo("JDI-ANN", id));
    if (data?.supersedesReportRef) addRef(String(data.supersedesReportRef));
  } else if (sourceCollection === "tutorProgressReports") {
    addRef(formatDocumentRefNo("JDI-RPT", id));
    addRef(formatDocumentRefNo("JDI-RPT", `${id}:v${versionNum}`));
    addRef(formatDocumentRefNo("JDI-RPT", `${id}:v1`));
    if (title) {
      addRef(formatDocumentRefNo("JDI-RPT", title));
      addRef(formatDocumentRefNo("JDI-RPT", `${title}:v${versionNum}`));
      addRef(formatDocumentRefNo("JDI-RPT", `${title}:v1`));
    }
  } else if (sourceCollection === "agreements") {
    const rawKind = String(data?.documentType || data?.type || "").toUpperCase();
    const prefixes = new Set<string>(["JDI-AGR", "JDI-CMQ", "JDI-PRP", "JDI-RPT"]);
    if (rawKind.includes("COMMUNIQUE")) prefixes.add("JDI-CMQ");
    if (rawKind.includes("PROPOSAL")) prefixes.add("JDI-PRP");
    for (const prefix of prefixes) {
      addRef(formatDocumentRefNo(prefix, id));
      addRef(formatDocumentRefNo(prefix, `${id}:v${versionNum}`));
      addRef(formatDocumentRefNo(prefix, `${id}:v1`));
      if (title) {
        addRef(formatDocumentRefNo(prefix, title));
        addRef(formatDocumentRefNo(prefix, `${title}:v${versionNum}`));
      }
    }
  } else if (
    sourceCollection === "students" ||
    sourceCollection === "individualStudents"
  ) {
    if (schoolId) {
      addRef(formatDocumentRefNo("JDI-PRG", `${schoolId}:${id}`));
      if (data?.schoolCode) {
        addRef(formatDocumentRefNo("JDI-PRG", `${String(data.schoolCode)}:${id}`));
      }
    }
    addRef(formatDocumentRefNo("JDI-ID", id));
    addRef(formatDocumentRefNo("JDI-CRED", id));
  } else if (sourceCollection === "payments" || sourceCollection === "invoices") {
    addRef(formatDocumentRefNo("JDI-RCP", String(data?.reference || id)));
    addRef(formatDocumentRefNo("JDI-STMT", String(data?.studentId || id)));
  } else if (sourceCollection === "certificates") {
    addRef(formatDocumentRefNo("JDS", id));
  }

  let canonicalRef = "";
  if (sourceCollection === "academicPerformanceReports") {
    canonicalRef = String(data?.reportRef || formatDocumentRefNo("JDI-RPT", id)).toUpperCase();
  } else if (sourceCollection === "tutorProgressReports") {
    canonicalRef = resolveTutorProgressReportReference(id, data);
  } else if (sourceCollection === "agreements") {
    const stored = String(data?.referenceNumber || data?.refNo || data?.reportRef || "").trim();
    canonicalRef = stored ? stored.toUpperCase() : formatDocumentRefNo("JDI-AGR", `${id}:v${versionNum}`);
  } else if (sourceCollection === "jdiExamAttempts") {
    canonicalRef = resolveAttemptReferenceNumber(id, data);
  } else if (
    sourceCollection === "jdiExams" ||
    sourceCollection === "schoolExams" ||
    sourceCollection === "exams"
  ) {
    canonicalRef = resolveExamReferenceNumber(id, data);
  } else if (sourceCollection === "payments" || sourceCollection === "invoices") {
    canonicalRef = String(data?.referenceNumber || formatDocumentRefNo("JDI-RCP", String(data?.reference || id))).toUpperCase();
  } else {
    canonicalRef = String(data?.referenceNumber || data?.reportRef || data?.refNo || formatDocumentRefNo("JDI", id)).toUpperCase();
  }

  addRef(canonicalRef);

  const candidateNormalized = new Set<string>();
  for (const r of refs) {
    const n = normalizeReferenceCode(r);
    if (n) candidateNormalized.add(n);
    // Also support matching without JDI prefix if user enters raw token or prefixed token
    if (n.startsWith("JDI") && n.length > 6) {
      candidateNormalized.add(n.slice(3));
    }
  }

  return {
    canonicalRef,
    candidateRefs: Array.from(refs),
    candidateNormalized,
  };
}

export interface AcademicReferenceIndexRecord {
  refNo: string;
  normalizedRef?: string;
  recordType: string;
  sourceCollection: string;
  sourceId: string;
  title?: string;
  studentId?: string;
  studentUid?: string;
  studentName?: string;
  schoolId?: string;
  schoolName?: string;
  className?: string;
  programName?: string;
  periodLabel?: string;
  enrolmentCategory?: string;
  enrolmentLabel?: string;
  examId?: string;
  attemptId?: string;
  tutorId?: string;
  parentId?: string;
  status?: string;
  scoreSummary?: string;
  percentage?: number | null;
  grade?: string;
  version?: number;
  generatedAt?: string;
  generatedBy?: string;
  aliasRefs?: string[];
}

/**
 * Permanently writes or updates a record in `academicReferenceIndex/{normalizedRef}`
 * (and optional alias keys if historical PDFs could carry an alternate deterministic ref).
 */
export async function upsertAcademicReferenceIndex(
  db: Firestore,
  record: AcademicReferenceIndexRecord
): Promise<string> {
  const refNo = String(record.refNo || "").trim().toUpperCase();
  const normalizedRef = normalizeReferenceCode(record.normalizedRef || refNo);
  if (!normalizedRef) return "";

  const basePayload: Record<string, any> = {
    refNo,
    normalizedRef,
    recordType: String(record.recordType || "ACADEMIC_RECORD"),
    sourceCollection: String(record.sourceCollection || ""),
    sourceId: String(record.sourceId || ""),
    title: String(record.title || "Official Document"),
    studentId: String(record.studentId || ""),
    studentUid: String(record.studentUid || ""),
    studentName: String(record.studentName || ""),
    schoolId: String(record.schoolId || ""),
    schoolName: String(record.schoolName || ""),
    className: String(record.className || ""),
    programName: String(record.programName || ""),
    periodLabel: String(record.periodLabel || ""),
    enrolmentCategory: String(record.enrolmentCategory || ""),
    enrolmentLabel: String(record.enrolmentLabel || ""),
    examId: String(record.examId || ""),
    attemptId: String(record.attemptId || ""),
    tutorId: String(record.tutorId || ""),
    parentId: String(record.parentId || ""),
    status: String(record.status || "RECORDED"),
    scoreSummary: String(record.scoreSummary || "—"),
    percentage: typeof record.percentage === "number" ? record.percentage : null,
    grade: String(record.grade || "—"),
    version: Math.max(1, Number(record.version || 1) || 1),
    generatedAt: String(record.generatedAt || new Date().toISOString()),
    generatedBy: String(record.generatedBy || ""),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db
    .collection("academicReferenceIndex")
    .doc(normalizedRef)
    .set(basePayload, { merge: true });

  // Index explicit secondary alias refs (e.g. legacy DocumentStudio vs Exporter ref)
  if (Array.isArray(record.aliasRefs) && record.aliasRefs.length > 0) {
    const seen = new Set<string>([normalizedRef]);
    const aliasWrites: Promise<any>[] = [];
    for (const rawAlias of record.aliasRefs.slice(0, 4)) {
      const aliasNorm = normalizeReferenceCode(rawAlias);
      if (!aliasNorm || seen.has(aliasNorm) || aliasNorm.length < 8) continue;
      seen.add(aliasNorm);
      aliasWrites.push(
        db
          .collection("academicReferenceIndex")
          .doc(aliasNorm)
          .set(
            {
              ...basePayload,
              aliasOfNormalizedRef: normalizedRef,
              aliasRefNo: String(rawAlias).toUpperCase(),
            },
            { merge: true }
          )
          .catch(() => undefined)
      );
    }
    if (aliasWrites.length) await Promise.all(aliasWrites);
  }

  return normalizedRef;
}
