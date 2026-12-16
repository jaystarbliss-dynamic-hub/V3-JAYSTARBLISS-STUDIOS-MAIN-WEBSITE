/**
 * Pure assessment-domain validation, grading, class normalisation, and permission
 * helpers shared by request handlers, frontend utilities, and automated tests.
 * Keeping one implementation prevents score, denominator, or class-matching drift.
 */
export const OBJECTIVE = new Set(["single_choice", "multiple_choice", "true_false", "dropdown"]);
export const MANUAL_DELIVERABLE_TYPES = new Set([
  "practical_task",
  "link_submission",
  "file_submission",
  "essay",
  "long_answer",
]);
export const TYPES = new Set([
  ...OBJECTIVE,
  ...MANUAL_DELIVERABLE_TYPES,
  "short_answer",
  "learning_resource",
]);

export const CANONICAL_CLASSES = [
  "Early Years",
  "Grade 1",
  "Grade 2",
  "Grade 3",
  "Grade 4",
  "Grade 5",
  "Grade 6",
  "Grade 7",
  "Grade 8",
  "Grade 9",
  "Grade 10",
  "Grade 11",
  "Grade 12",
  "University (Undergraduate)",
  "Graduate (BSc, HND, ND, etc.)",
];

const CANONICAL_CLASS_ORDER = new Map(CANONICAL_CLASSES.map((name, idx) => [name, idx]));

/**
 * Normalises any legacy or variant class/grade label into one of the 15 canonical
 * platform classes: Early Years, Grade 1 .. Grade 12, University (Undergraduate),
 * or Graduate (BSc, HND, ND, etc.).
 */
export function normalizeClassName(input, fallback = "") {
  const raw = String(input ?? "").trim();
  if (!raw) return fallback;

  const cleaned = raw.replace(/\s+/g, " ").trim();
  const lower = cleaned.toLowerCase();

  if (CANONICAL_CLASS_ORDER.has(cleaned)) return cleaned;

  for (const canonical of CANONICAL_CLASSES) {
    if (canonical.toLowerCase() === lower) return canonical;
  }

  // Handle comma-separated or duplicate lists passed into normalizeClassName (e.g. "Grade 5, Grade 5" or "Primary 5, Year 5")
  if (cleaned.includes(",")) {
    const parts = cleaned
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    if (parts.length > 1 && !/^graduate\s*\(/i.test(cleaned)) {
      const uniqueNorms = [];
      const seen = new Set();
      for (const p of parts) {
        const n = normalizeClassName(p, "");
        if (n && !seen.has(n)) {
          seen.add(n);
          uniqueNorms.push(n);
        }
      }
      if (uniqueNorms.length === 1) return uniqueNorms[0];
      if (uniqueNorms.length > 1) return uniqueNorms.join(", ");
    }
  }

  // Early Years variants
  if (
    /^(early\s*years?|eyfs|nursery(\s*\d+)?|kg(\s*\d+)?|kindergarten(\s*\d+)?|pre[\s-]*school|pre[\s-]*kg|pre[\s-]*nursery|reception|creche|crèche|play\s*group|day\s*care|toddler|young\s*creators?)$/i.test(
      lower
    )
  ) {
    return "Early Years";
  }

  // Graduate (BSc, HND, ND, etc.) variants
  if (
    /\b(graduate|post\s*graduate|pgd|b\.?sc|b\.?eng|b\.?tech|b\.?ed|b\.?a\b|hnd|ond|\bnd\b|m\.?sc|m\.?eng|mba|phd|nysc|adult|professional)\b/i.test(
      lower
    ) &&
    !/\bunder\s*graduate\b/i.test(lower)
  ) {
    return "Graduate (BSc, HND, ND, etc.)";
  }

  // University (Undergraduate) variants
  if (
    /\b(university|under\s*graduate|undergrad|uni\s*student|college|tertiary|[1-5]00\s*level|[1-5]00l)\b/i.test(
      lower
    )
  ) {
    return "University (Undergraduate)";
  }

  // Embedded "(Grade X)" such as "JSS 1 (Grade 7)" or "10 years / Grade 5"
  const embeddedGradeMatch = lower.match(/\b(?:grade|grd)\s*0*(\d{1,2})\b/i);
  if (embeddedGradeMatch) {
    const num = Number(embeddedGradeMatch[1]);
    if (num >= 1 && num <= 12) return `Grade ${num}`;
  }

  // Direct Grade 1..12 or G1..G12
  const gradeMatch = lower.match(/^(?:grade|grd|g)\s*0*(\d{1,2})\b/i);
  if (gradeMatch) {
    const num = Number(gradeMatch[1]);
    if (num >= 1 && num <= 12) return `Grade ${num}`;
  }

  // Primary / Basic / Year / Class / Standard 1..12
  const primaryOrYearMatch = lower.match(/^(?:primary|pry|pri|basic|year|yr|class|std|standard|p|b|y)\s*0*(\d{1,2})\b/i);
  if (primaryOrYearMatch) {
    const num = Number(primaryOrYearMatch[1]);
    if (num >= 1 && num <= 12) return `Grade ${num}`;
  }

  // Junior Secondary (JSS 1..3 / JS 1..3 -> Grade 7..9)
  const jssMatch = lower.match(/\b(?:jss|js|junior\s*secondary(?:\s*school)?)\s*0*([1-3])\b/i);
  if (jssMatch) {
    const num = Number(jssMatch[1]);
    return `Grade ${num + 6}`;
  }

  // Senior Secondary (SS 1..3 / SSS 1..3 -> Grade 10..12)
  const ssMatch = lower.match(/\b(?:sss|ss|senior\s*secondary(?:\s*school)?)\s*0*([1-3])\b/i);
  if (ssMatch) {
    const num = Number(ssMatch[1]);
    return `Grade ${num + 9}`;
  }

  // Age-based fallback strings like "10 years" or "Age 8"
  const ageOnlyMatch = lower.match(/^(?:age\s*)?(\d{1,2})\s*(?:years?|yrs?|y\/o)?$/i);
  if (ageOnlyMatch) {
    const num = Number(ageOnlyMatch[1]);
    if (num >= 1 && num <= 12) return `Grade ${num}`;
    if (num >= 13 && num <= 17) return `Grade ${Math.min(12, num - 5)}`;
    if (num >= 18 && num <= 22) return "University (Undergraduate)";
    if (num > 22) return "Graduate (BSc, HND, ND, etc.)";
  }

  // Legacy generic placeholders ("General", "Cadet", "Student")
  if (/^(general|cadet|student|scholar|primary\s*\/\s*secondary)$/i.test(lower)) {
    return fallback || "Grade 1";
  }

  // Bare number "1" .. "12"
  if (/^\d{1,2}$/.test(lower)) {
    const num = Number(lower);
    if (num >= 1 && num <= 12) return `Grade ${num}`;
  }

  return fallback || cleaned;
}

export function isCanonicalClass(input) {
  const norm = normalizeClassName(input);
  return CANONICAL_CLASS_ORDER.has(norm);
}

export function normalizeClassList(input) {
  const splitTokens = value => {
    const s = String(value ?? "").trim();
    if (!s) return [];
    if (/^graduate\s*\(/i.test(s)) return [s];
    // Protect "Graduate (BSc, HND, ND, etc.)" before splitting on commas
    const protectedStr = s.replace(/Graduate\s*\([^)]+\)/gi, match => match.replace(/,/g, "__COMMA__"));
    return protectedStr
      .split(",")
      .map(part => part.replace(/__COMMA__/g, ",").trim())
      .filter(Boolean);
  };

  const list = Array.isArray(input)
    ? input.flatMap(item => splitTokens(item))
    : typeof input === "string" && input.trim()
      ? splitTokens(input)
      : [];
  const seen = new Set();
  const result = [];
  const WILDCARD_CLASSES = new Set(["all", "all classes", "all grades", "any", "any class"]);
  for (const item of list) {
    const rawLower = String(item ?? "").trim().toLowerCase();
    if (!rawLower || WILDCARD_CLASSES.has(rawLower)) continue;
    const norm = normalizeClassName(item);
    if (norm && !WILDCARD_CLASSES.has(norm.toLowerCase()) && !seen.has(norm)) {
      seen.add(norm);
      result.push(norm);
    }
  }
  return result.sort((a, b) => {
    const ia = CANONICAL_CLASS_ORDER.has(a) ? CANONICAL_CLASS_ORDER.get(a) : 999;
    const ib = CANONICAL_CLASS_ORDER.has(b) ? CANONICAL_CLASS_ORDER.get(b) : 999;
    if (ia !== ib) return ia - ib;
    return a.localeCompare(b, undefined, { numeric: true });
  });
}

/**
 * Expands a canonical grade range (inclusive) into an ordered array of canonical class names.
 */
export function expandGradeRange(fromClass, toClass) {
  const fromNorm = normalizeClassName(fromClass, "");
  const toNorm = normalizeClassName(toClass, "");
  if (!fromNorm && !toNorm) return [];
  if (fromNorm && !toNorm) return [fromNorm];
  if (!fromNorm && toNorm) return [toNorm];

  const fromIdx = CANONICAL_CLASS_ORDER.get(fromNorm);
  const toIdx = CANONICAL_CLASS_ORDER.get(toNorm);
  if (fromIdx === undefined || toIdx === undefined) {
    return normalizeClassList([fromNorm, toNorm]);
  }
  const start = Math.min(fromIdx, toIdx);
  const end = Math.max(fromIdx, toIdx);
  return CANONICAL_CLASSES.slice(start, end + 1);
}

export function formatNormalizedClassDisplay(input, fallback = "Grade 1") {
  const list = normalizeClassList(input);
  if (list.length > 0) return list.join(", ");
  return normalizeClassName(input, fallback) || fallback;
}

/**
 * Checks whether a student's class matches a list of target classes on an exam or schedule.
 * Supports legacy class labels on either side by comparing canonical class names.
 */
export function classesMatch(studentClass, targetClasses, options = {}) {
  const targets = Array.isArray(targetClasses)
    ? targetClasses.map(c => String(c ?? "").trim()).filter(Boolean)
    : typeof targetClasses === "string" && targetClasses.trim()
      ? [targetClasses.trim()]
      : [];

  if (targets.length === 0) {
    return options.allowEmptyTarget === true;
  }

  // Wildcard targets ("all", "All Classes", "All Grades", etc.) match every student
  // in the target school/cohort even if the student record lacks a populated class field.
  const hasWildcardTarget = targets.some(target => {
    const rawTargetLower = target.toLowerCase();
    return (
      rawTargetLower === "all" ||
      rawTargetLower === "all classes" ||
      rawTargetLower === "all grades" ||
      rawTargetLower === "any" ||
      rawTargetLower === "any class" ||
      rawTargetLower === "general" ||
      rawTargetLower === "universal"
    );
  });
  if (hasWildcardTarget) return true;

  const rawStudent = String(studentClass ?? "").trim();
  if (!rawStudent) return false;

  const normStudent = normalizeClassName(rawStudent).toLowerCase();
  const rawStudentLower = rawStudent.toLowerCase();

  return targets.some(target => {
    const normTarget = normalizeClassName(target).toLowerCase();
    const rawTargetLower = target.toLowerCase();
    return normStudent === normTarget || rawStudentLower === rawTargetLower;
  });
}

export function isAssessmentStudentRole(role) {
  return new Set(["STUDENT", "INDIVIDUAL_STUDENT", "INDIVIDUALSTUDENT", "SCHOLAR", "CADET"]).has(
    String(role || "").trim().toUpperCase()
  );
}

export function isSchoolAdminRole(role) {
  return new Set(["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN"]).has(String(role || "").trim().toUpperCase());
}

export function isTutorRole(role) {
  return new Set(["TUTOR", "STAFF", "INSTRUCTOR", "TEACHER", "FACULTY"]).has(String(role || "").trim().toUpperCase());
}

export function isPlatformAdminRole(role) {
  return new Set([
    "ADMIN",
    "SUPER_ADMIN",
    "SUPERADMIN",
    "CONTENT_ADMIN",
    "EDUCATION_ADMIN",
    "SERVICES_ADMIN",
    "MARKETING_ADMIN",
    "SUPPORT_ADMIN",
  ]).has(String(role || "").trim().toUpperCase());
}

/**
 * School administrators are strictly read-only for examinations (cannot author, edit, publish, grade, or delete).
 */
export function canAuthorOrMutateExam(role) {
  if (isSchoolAdminRole(role)) return false;
  return isTutorRole(role) || isPlatformAdminRole(role);
}

/**
 * Verifies whether a tutor or admin can edit/republish/delete a specific examination record.
 */
export function canManageExamRecord(examOrOpts, callerUid, callerRole, assignedSchoolIds) {
  let exam = examOrOpts;
  let uid = callerUid;
  let role = callerRole;
  let schoolIds = assignedSchoolIds;
  let extraCallerIds = [];
  if (
    examOrOpts &&
    typeof examOrOpts === "object" &&
    ("uid" in examOrOpts || "exam" in examOrOpts || "role" in examOrOpts) &&
    callerUid === undefined
  ) {
    exam = examOrOpts.exam;
    uid = examOrOpts.uid;
    role = examOrOpts.role;
    schoolIds = examOrOpts.assignedSchoolIds;
    extraCallerIds = Array.isArray(examOrOpts.callerIds) ? examOrOpts.callerIds : [];
  }
  if (!exam || !uid) return false;
  if (isSchoolAdminRole(role)) return false;
  if (isPlatformAdminRole(role)) return true;
  if (!isTutorRole(role)) return false;

  const normalizedUid = String(uid).trim();
  if (!normalizedUid) return false;

  const callerIdSet = new Set(
    [normalizedUid, ...extraCallerIds].map(id => String(id || "").trim()).filter(Boolean)
  );

  // When an explicit assignedSchoolIds list is provided, a tutor can NEVER manage or view
  // a partner-school assessment for a school outside their current assignedSchoolIds — even if they created it previously.
  if (Array.isArray(schoolIds)) {
    const isPrivateExam =
      String(exam.recipientMode || "").trim().toUpperCase() === "PRIVATE_LEARNERS" ||
      String(exam.schoolId || "").trim().toLowerCase() === "private";
    if (!isPrivateExam) {
      const compactKey = val => String(val || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      const examSchoolKeys = [
        exam.schoolId,
        ...(Array.isArray(exam.targetSchoolIds) ? exam.targetSchoolIds : []),
        ...(Array.isArray(exam.schoolIds) ? exam.schoolIds : []),
        resolvePartnerSchoolName(exam.schoolName),
      ]
        .map(s => String(s || "").trim().toLowerCase())
        .filter(s => Boolean(s) && s !== "private" && s !== "all" && s !== "*");

      if (examSchoolKeys.length > 0) {
        const allowedLower = new Set(
          schoolIds.map(s => String(s || "").trim().toLowerCase()).filter(Boolean)
        );
        const allowedCompact = new Set(
          schoolIds.map(s => compactKey(s)).filter(Boolean)
        );
        const matchesAssignedSchool = examSchoolKeys.some(
          k => allowedLower.has(k) || (compactKey(k) && allowedCompact.has(compactKey(k)))
        );
        if (!matchesAssignedSchool) {
          return false;
        }
      }
    }
  }

  const ownerIds = [
    exam.tutorId,
    exam.createdBy,
    exam.authorUid,
    exam.assignedTutorId,
  ]
    .map(id => String(id || "").trim())
    .filter(Boolean);

  const permittedTutorIds = [
    ...(Array.isArray(exam.authorizedTutorIds) ? exam.authorizedTutorIds : []),
    ...(Array.isArray(exam.permittedTutorIds) ? exam.permittedTutorIds : []),
    ...(Array.isArray(exam.collaboratorUids) ? exam.collaboratorUids : []),
    ...(Array.isArray(exam.assignedTutorIds) ? exam.assignedTutorIds : []),
  ]
    .map(id => String(id || "").trim())
    .filter(Boolean);

  if (ownerIds.some(id => callerIdSet.has(id)) || permittedTutorIds.some(id => callerIdSet.has(id))) {
    return true;
  }

  // If the assessment has an explicit creator/owner tutor, another tutor cannot manage it
  // unless explicitly listed in permittedTutorIds above.
  if (ownerIds.length > 0) {
    return false;
  }

  // Fallback for legacy ownerless school assessments
  if (Array.isArray(schoolIds) && exam.schoolId) {
    return schoolIds.map(s => String(s).trim().toLowerCase()).includes(String(exam.schoolId).trim().toLowerCase());
  }
  return false;
}

/**
 * Determines whether deleting an exam should hard-delete the document (0 attempts)
 * or soft-delete / archive it (when 1 or more attempts exist so history is preserved).
 */
export function resolveExamDeletionMode(attemptCount) {
  const count = Number(attemptCount || 0);
  return count > 0 ? "archive" : "delete";
}

/**
 * Resolves the authoritative partner school name, filtering out platform brand fallbacks
 * such as "Jaystarbliss" or "Jaystarbliss Dynamic Institute Partner School".
 */
export function resolvePartnerSchoolName(...candidates) {
  const INVALID_SCHOOL_LABELS = new Set([
    "jaystarbliss",
    "jaystarbliss studios",
    "jaystarbliss dynamic institute",
    "jaystarbliss dynamic institute partner school",
    "jdi",
    "jdi partner school",
    "partner school",
    "partner school institution",
    "school portal",
    "school",
    "school-default",
    "default",
    "unassigned",
    "n/a",
    "none",
  ]);

  for (const candidate of candidates.flat()) {
    const clean = String(candidate ?? "").trim();
    if (!clean) continue;
    if (!INVALID_SCHOOL_LABELS.has(clean.toLowerCase())) {
      return clean;
    }
  }
  return "";
}

/**
 * Resolves the questions list that applies to an attempt (preferring the immutable
 * questionsSnapshot captured on the attempt if the exam was later edited).
 */
export function resolveAttemptQuestions(exam, attempt) {
  if (Array.isArray(attempt?.questionsSnapshot) && attempt.questionsSnapshot.length > 0) {
    return attempt.questionsSnapshot;
  }
  if (Array.isArray(attempt?.questions) && attempt.questions.length > 0 && attempt.questions[0]?.prompt) {
    return attempt.questions;
  }
  if (Array.isArray(exam?.questions) && exam.questions.length > 0) {
    return exam.questions;
  }
  return [];
}

/**
 * Computes the authoritative maximum score (denominator) for an examination or attempt.
 * Never defaults to 100 when questions or questionResults define the actual marks.
 */
export function computeExamMaxScore(exam, attempt) {
  const questions = resolveAttemptQuestions(exam, attempt);
  if (questions.length > 0) {
    const sum = questions.reduce(
      (acc, q) => acc + Math.max(0, Number(q?.points ?? q?.maxPoints ?? 1) || 0),
      0
    );
    if (sum > 0) return Number(sum.toFixed(2));
  }

  if (Array.isArray(attempt?.questionResults) && attempt.questionResults.length > 0) {
    const sum = attempt.questionResults.reduce(
      (acc, r) => acc + Math.max(0, Number(r?.maxPoints ?? r?.points ?? 0) || 0),
      0
    );
    if (sum > 0) return Number(sum.toFixed(2));
  }

  const explicitAttemptMax = Number(attempt?.maxScore);
  if (Number.isFinite(explicitAttemptMax) && explicitAttemptMax > 0) {
    return explicitAttemptMax;
  }

  const explicitExamMax = Number(exam?.maxScore);
  if (Number.isFinite(explicitExamMax) && explicitExamMax > 0) {
    return explicitExamMax;
  }

  return 0;
}

export function calculateScorePercentage(score, maxScore) {
  const numScore = Number(score);
  const numMax = Number(maxScore);
  if (!Number.isFinite(numScore) || !Number.isFinite(numMax) || numMax <= 0) {
    return 0;
  }
  const pct = (Math.max(0, numScore) / numMax) * 100;
  return Number(pct.toFixed(2));
}

export function calculateGradeLetter(percentage) {
  const pct = Number(percentage) || 0;
  if (pct >= 70) return "A";
  if (pct >= 60) return "B";
  if (pct >= 50) return "C";
  if (pct >= 45) return "D";
  if (pct >= 40) return "E";
  return "F";
}

export function formatScoreSummary(score, maxScore) {
  const validScore = typeof score === "number" && Number.isFinite(score) ? Number(score.toFixed(2)) : null;
  const validMax = typeof maxScore === "number" && Number.isFinite(maxScore) && maxScore > 0 ? Number(maxScore.toFixed(2)) : 0;
  if (validScore === null) {
    return {
      score: null,
      maxScore: validMax,
      percentage: null,
      percentageLabel: "Pending",
      fractionLabel: validMax > 0 ? `Pending / ${validMax}` : "Pending",
      summaryLabel: "Pending",
      display: "Pending",
      grade: "—",
    };
  }
  const percentage = validMax > 0 ? calculateScorePercentage(validScore, validMax) : 0;
  const pctFormatted = Number.isInteger(percentage) ? `${percentage}%` : `${percentage.toFixed(2).replace(/\.?0+$/, "")}%`;
  const fractionLabel = validMax > 0 ? `${validScore} / ${validMax}` : `${validScore}`;
  const summaryLabel = validMax > 0 ? `${fractionLabel} (${pctFormatted})` : `${validScore}`;
  return {
    score: validScore,
    maxScore: validMax,
    percentage,
    percentageLabel: pctFormatted,
    fractionLabel,
    summaryLabel,
    display: summaryLabel,
    grade: validMax > 0 ? calculateGradeLetter(percentage) : "—",
  };
}

export function normalizeQuestions(input, gradingMode = "automatic") {
  if (!Array.isArray(input) || input.length < 1 || input.length > 200) {
    return { error: "Provide between 1 and 200 questions." };
  }
  const ids = new Set();
  const questions = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Each question must be an object." };
    const id = String(raw.id || `q${index + 1}`).trim();
    const prompt = String(raw.prompt || raw.title || "").trim();
    const type = String(raw.type || "single_choice").trim();
    const isResourceBlock = type === "learning_resource";
    const defaultPoints = isResourceBlock ? 0 : 1;
    const rawPoints = raw.points !== undefined && raw.points !== null && raw.points !== "" ? Number(raw.points) : defaultPoints;
    const points = isResourceBlock ? 0 : rawPoints;
    if (!id || id.length > 120 || ids.has(id)) return { error: "Question IDs must be unique and no longer than 120 characters." };
    if (!prompt || prompt.length > 5000 || !TYPES.has(type)) return { error: "Each question needs valid text and a supported question type." };
    if (!Number.isFinite(points) || (isResourceBlock ? points < 0 : points < 0) || points > 1000) {
      return { error: "Question marks must be between 0 and 1000." };
    }
    if (!isResourceBlock && points <= 0 && raw.submissionMethod !== "none") {
      return { error: "Question marks must be greater than 0 and at most 1000." };
    }
    ids.add(id);

    const options = Array.isArray(raw.options) ? raw.options : [];
    const cleanOptions = options.map((option, optionIndex) => ({
      id: String(option?.id || optionIndex).trim(),
      text: String(option?.text || "").trim(),
    }));
    if (OBJECTIVE.has(type)) {
      if (
        cleanOptions.length < 2 ||
        cleanOptions.length > 10 ||
        (type === "true_false" && cleanOptions.length !== 2) ||
        cleanOptions.some(option => !option.id || option.id.length > 80 || !option.text || option.text.length > 1000) ||
        new Set(cleanOptions.map(option => option.id)).size !== cleanOptions.length
      ) {
        return { error: "Objective questions need valid, unique options (2–10; exactly 2 for true/false)." };
      }
    }
    const optionIds = new Set(cleanOptions.map(option => option.id));
    const providedCorrect = Array.isArray(raw.correctOptionIds) ? raw.correctOptionIds.map(String) : [];
    const correctOptionIds = [...new Set(providedCorrect)];
    if (OBJECTIVE.has(type)) {
      if (gradingMode !== "manual" && !correctOptionIds.length)
        return { error: "Automatically graded objective questions need at least one correct answer." };
      if (correctOptionIds.some(optionId => !optionIds.has(optionId)))
        return { error: "Correct answers must refer to existing options." };
      if ((type === "single_choice" || type === "true_false" || type === "dropdown") && correctOptionIds.length > 1)
        return { error: "Single-choice questions must have exactly one correct answer." };
    }
    const acceptedAnswers = Array.isArray(raw.acceptedAnswers)
      ? [
          ...new Set(
            raw.acceptedAnswers
              .map(value => String(value).trim())
              .filter(Boolean)
              .map(value => value.slice(0, 500))
          ),
        ].slice(0, 20)
      : [];

    const resourceUrl = String(raw.resourceUrl || raw.videoUrl || "").trim().slice(0, 2000);
    const submissionMethod = String(
      raw.submissionMethod ||
        (type === "link_submission"
          ? "link"
          : type === "file_submission"
          ? "file"
          : type === "practical_task"
          ? "both"
          : type === "learning_resource"
          ? "none"
          : "text")
    ).trim();
    const acceptedFileTypes = String(raw.acceptedFileTypes || ".pdf,.png,.jpg,.jpeg,.zip,.sb3,.py,.html,.docx,.pptx")
      .trim()
      .slice(0, 400);
    const maxFileSizeMb = Math.max(1, Math.min(25, Number(raw.maxFileSizeMb || 10) || 10));
    const deliverableInstructions = String(raw.deliverableInstructions || raw.instructions || "").trim().slice(0, 3000);

    questions.push({
      id,
      type,
      prompt,
      options: OBJECTIVE.has(type) ? cleanOptions : [],
      correctOptionIds: OBJECTIVE.has(type) ? correctOptionIds : [],
      acceptedAnswers: type === "short_answer" ? acceptedAnswers : [],
      points: Number(points.toFixed(2)),
      required: isResourceBlock ? false : raw.required !== false,
      ...(raw.explanation ? { explanation: String(raw.explanation).trim().slice(0, 2000) } : {}),
      ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
      ...(MANUAL_DELIVERABLE_TYPES.has(type) || isResourceBlock
        ? {
            submissionMethod,
            acceptedFileTypes,
            maxFileSizeMb,
            ...(deliverableInstructions ? { deliverableInstructions } : {}),
          }
        : {}),
    });
  }
  const maxScore = Number(questions.reduce((sum, q) => sum + Number(q.points || 0), 0).toFixed(2));
  return { questions, maxScore };
}

/**
 * Resolves the canonical examination delivery mode ("NATIVE" | "EXTERNAL_LINK").
 * Preserves existing external-link examinations even when they have 0 native questions.
 */
export function normalizeDeliveryMode(input, fallbackExam = null) {
  const examObj =
    input && typeof input === "object" && !Array.isArray(input) ? input : fallbackExam;
  const raw =
    typeof input === "string"
      ? input.trim().toUpperCase()
      : String(examObj?.deliveryMode ?? "").trim().toUpperCase();

  if (raw === "CODING_LAB" || raw === "CODING" || raw === "SCRATCH" || raw === "SCRATCH_LAB") {
    return "CODING_LAB";
  }
  if (raw === "EXTERNAL_LINK" || raw === "EXTERNAL" || raw === "GOOGLE_FORMS" || raw === "GOOGLE_FORM") {
    return "EXTERNAL_LINK";
  }
  if (raw === "NATIVE" || raw === "INTERNAL" || raw === "JDI") {
    return "NATIVE";
  }
  if (examObj && typeof examObj === "object") {
    const fbMode = String(examObj.deliveryMode ?? "").trim().toUpperCase();
    if (fbMode === "CODING_LAB" || fbMode === "CODING" || fbMode === "SCRATCH") return "CODING_LAB";
    if (fbMode === "EXTERNAL_LINK" || fbMode === "EXTERNAL") return "EXTERNAL_LINK";
    if (fbMode === "NATIVE") return "NATIVE";
    if (examObj.codingLabConfig && typeof examObj.codingLabConfig === "object") return "CODING_LAB";
    if (examObj.codingLabGameConfig && typeof examObj.codingLabGameConfig === "object") return "CODING_LAB";
    const hasQuestions = Array.isArray(examObj.questions) && examObj.questions.length > 0;
    const hasExternalUrl = Boolean(
      String(examObj.externalUrl || examObj.url || examObj.link || "").trim()
    );
    if (!hasQuestions && hasExternalUrl) return "EXTERNAL_LINK";
  }
  return "NATIVE";
}

/**
 * Validates an external examination / Google Forms URL.
 */
export function validateExternalExamUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) {
    return { valid: false, error: "Provide a valid external URL (e.g., Google Forms link)." };
  }
  if (raw.length > 2000) {
    return { valid: false, error: "External examination URL must be at most 2000 characters." };
  }
  try {
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return { valid: false, error: "External examination URL must be a valid http:// or https:// URL." };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, error: "Provide a valid external URL starting with http:// or https://." };
  }
}

/**
 * Validates examination creation/update payload for both EXTERNAL_LINK and NATIVE modes.
 * Supports task-only practical assignments without requiring conventional question-and-answer fields.
 */
export function validateExamCreationPayload(body = {}, existingDoc = null) {
  const deliveryMode = normalizeDeliveryMode(body.deliveryMode, body.deliveryMode ? existingDoc : body || existingDoc);
  const title = String(body.title ?? existingDoc?.title ?? "").trim();
  const subject = String(body.subject ?? existingDoc?.subject ?? "").trim();
  const description = String(body.description ?? body.instructions ?? existingDoc?.description ?? existingDoc?.instructions ?? "")
    .trim()
    .slice(0, 5000);
  const resourceUrl = String(body.resourceUrl ?? body.videoUrl ?? existingDoc?.resourceUrl ?? existingDoc?.videoUrl ?? "")
    .trim()
    .slice(0, 2000);
  const submissionFormat = String(body.submissionFormat ?? body.submissionMethod ?? existingDoc?.submissionFormat ?? "")
    .trim()
    .toLowerCase();
  const isTaskOnlyAssignment = Boolean(body.isTaskOnlyAssignment ?? existingDoc?.isTaskOnlyAssignment);
  const rawStatus = String(body.status || "").trim().toLowerCase();
  const status =
    rawStatus === "published"
      ? "active"
      : ["active", "scheduled", "completed", "archived", "draft"].includes(rawStatus)
      ? rawStatus
      : "draft";

  if (!title || title.length > 200) {
    return { error: "Provide an examination title (1–200 characters)." };
  }
  if (!subject || subject.length > 120) {
    return { error: "Provide an examination subject (1–120 characters)." };
  }

  const classIds = normalizeClassList(
    body.classIds || body.targetClass || body.className || existingDoc?.classIds || existingDoc?.targetClass || []
  );

  const workType = normalizeWorkType(body.workType, body.workType ? existingDoc : body || existingDoc);
  const requiresPasscode = workType === "TEST" || workType === "EXAMINATION";
  const hasPasscode = requiresPasscode
    ? true
    : Boolean(body.hasPasscode ?? existingDoc?.hasPasscode ?? Boolean(body.passcode || existingDoc?.passcode));
  const resolvedPasscode = String(body.passcode ?? existingDoc?.passcode ?? "").trim();
  if (requiresPasscode && status !== "draft" && (body.hasPasscode === false || ("passcode" in body && !resolvedPasscode))) {
    return { error: `A passcode is required for all ${workType === "TEST" ? "Tests" : "Examinations"}.` };
  }
  const releaseGradesPolicy =
    String(body.releaseGradesPolicy ?? existingDoc?.releaseGradesPolicy ?? "immediate").toLowerCase() === "manual"
      ? "manual"
      : "immediate";
  const deliverables = String(body.deliverables ?? existingDoc?.deliverables ?? "").trim().slice(0, 5000);
  const resourceTitle = String(body.resourceTitle ?? existingDoc?.resourceTitle ?? "").trim().slice(0, 300);
  const rawLearningResources = body.learningResources ?? existingDoc?.learningResources;
  const learningResources = Array.isArray(rawLearningResources)
    ? rawLearningResources
        .filter((r) => r && typeof r === "object" && (r.url || r.youtubeUrl || r.title))
        .map((r, idx) => ({
          id: String(r.id || `res_${idx + 1}`),
          title: String(r.title || `Resource ${idx + 1}`).trim().slice(0, 300),
          instructions: String(r.instructions || "").trim().slice(0, 2000),
          url: String(r.url || r.youtubeUrl || "").trim().slice(0, 2000),
          youtubeUrl: String(r.youtubeUrl || "").trim().slice(0, 2000),
        }))
    : [];
  const programId = String(body.programId ?? existingDoc?.programId ?? "").trim();
  const programName = String(body.programName ?? body.programTitle ?? existingDoc?.programName ?? existingDoc?.programTitle ?? "").trim();
  const subProgramName = String(body.subProgramName ?? existingDoc?.subProgramName ?? "").trim();
  const limitOneAttempt =
    body.limitOneAttempt !== undefined
      ? Boolean(body.limitOneAttempt)
      : existingDoc?.limitOneAttempt !== undefined
      ? Boolean(existingDoc.limitOneAttempt)
      : Number(body.maxAttempts ?? existingDoc?.maxAttempts ?? 1) <= 1;
  const maxAttempts = limitOneAttempt
    ? 1
    : Math.max(2, Math.min(50, Number(body.maxAttempts ?? existingDoc?.maxAttempts ?? 10) || 10));

  if (deliveryMode === "EXTERNAL_LINK") {
    const urlCandidate = body.externalUrl ?? body.url ?? existingDoc?.externalUrl ?? existingDoc?.url ?? "";
    const urlCheck = validateExternalExamUrl(urlCandidate);
    if (urlCheck.error) return { error: urlCheck.error };

    const rawDuration = body.durationMinutes !== undefined && body.durationMinutes !== null && body.durationMinutes !== ""
      ? Number(body.durationMinutes)
      : 0;
    const durationMinutes =
      rawDuration !== null && Number.isFinite(rawDuration) && rawDuration >= 1 && rawDuration <= 525600
        ? Math.round(rawDuration)
        : 0;

    return {
      deliveryMode: "EXTERNAL_LINK",
      workType,
      hasPasscode,
      hasTimeLimit: durationMinutes > 0,
      limitOneAttempt,
      maxAttempts,
      title,
      subject,
      description,
      ...(deliverables ? { deliverables } : {}),
      ...(resourceTitle ? { resourceTitle } : {}),
      ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
      ...(learningResources.length > 0 ? { learningResources } : {}),
      ...(programId ? { programId } : {}),
      ...(programName ? { programName, programTitle: programName } : {}),
      ...(subProgramName ? { subProgramName } : {}),
      externalUrl: urlCheck.url,
      classIds,
      questions: [],
      questionCount: 0,
      maxScore: 0,
      durationMinutes,
      gradingMode: "automatic",
      releaseGradesPolicy,
      status,
    };
  }

  if (deliveryMode === "CODING_LAB") {
    const explicitNoTimeLimit =
      body.hasTimeLimit === false ||
      body.durationMinutes === null ||
      body.durationMinutes === 0 ||
      body.durationMinutes === "";
    const hasTimeLimit = explicitNoTimeLimit
      ? false
      : body.hasTimeLimit === true
      ? true
      : body.durationMinutes !== undefined
      ? true
      : existingDoc?.hasTimeLimit !== undefined
      ? Boolean(existingDoc.hasTimeLimit)
      : existingDoc?.durationMinutes !== undefined &&
        existingDoc?.durationMinutes !== null &&
        Number(existingDoc?.durationMinutes) > 0;

    let durationMinutes = null;
    if (hasTimeLimit) {
      const rawDuration = Number(body.durationMinutes ?? existingDoc?.durationMinutes ?? 45);
      if (!Number.isInteger(rawDuration) || rawDuration < 1 || rawDuration > 525600) {
        return { error: "Provide a whole-number duration of at least 1 minute." };
      }
      durationMinutes = rawDuration;
    }

    const isGameV2 =
      String(body.engineVersion || existingDoc?.engineVersion || "").trim().toLowerCase() === "game-v2" ||
      Boolean(body.codingLabGameConfig && typeof body.codingLabGameConfig === "object") ||
      Boolean(existingDoc?.codingLabGameConfig && typeof existingDoc.codingLabGameConfig === "object");

    if (isGameV2) {
      const rawGame =
        (body.codingLabGameConfig && typeof body.codingLabGameConfig === "object"
          ? body.codingLabGameConfig
          : existingDoc?.codingLabGameConfig && typeof existingDoc.codingLabGameConfig === "object"
          ? existingDoc.codingLabGameConfig
          : {}) || {};
      const rawGameMethod = String(rawGame.gradingMethod || "automatic").trim().toLowerCase();
      const gameGradingMethod = ["automatic", "manual", "hybrid"].includes(rawGameMethod)
        ? rawGameMethod
        : "automatic";
      const gameCriteria = Array.isArray(rawGame.rubricCriteria)
        ? rawGame.rubricCriteria
            .filter((c) => c && typeof c === "object" && String(c.type || "").trim())
            .slice(0, 40)
            .map((c, idx) => ({
              id: String(c.id || `gcrit_${idx + 1}`).slice(0, 80),
              label: String(c.label || `Criterion ${idx + 1}`).trim().slice(0, 200),
              ...(c.description ? { description: String(c.description).trim().slice(0, 400) } : {}),
              type: String(c.type).trim().slice(0, 60),
              marks: Math.max(0, Math.min(500, Number(c.marks ?? 1) || 0)),
              ...(c.blockType ? { blockType: String(c.blockType).trim().slice(0, 60) } : {}),
              ...(c.minCount !== undefined ? { minCount: Math.max(0, Number(c.minCount) || 0) } : {}),
              ...(c.maxAllowed !== undefined ? { maxAllowed: Math.max(1, Number(c.maxAllowed) || 1) } : {}),
            }))
        : [];
      const gameRubricTotal = gameCriteria.reduce((acc, c) => acc + Number(c.marks || 0), 0);
      const gameManualMarks = Math.max(0, Math.min(1000, Number(rawGame.manualRubricMaxMarks ?? 0) || 0));
      const requestedMax = Number(body.maxScore ?? rawGame.maxScore ?? existingDoc?.maxScore ?? 0);
      const computedGameMax =
        Number.isFinite(requestedMax) && requestedMax > 0
          ? Math.min(1000, Math.round(requestedMax))
          : gameRubricTotal + gameManualMarks > 0
          ? Math.min(1000, Math.round(gameRubricTotal + gameManualMarks))
          : 20;

      const codingLabGameConfig = {
        engineVersion: "game-v2",
        programmingEnvironment: "jaystarbliss-3d-blockly-v2",
        gradingMethod: gameGradingMethod,
        gameType: String(rawGame.gameType || "maze_adventures").trim().slice(0, 60),
        challengeId: String(rawGame.challengeId || "w1-l1").trim().slice(0, 120),
        challengeTitle: String(rawGame.challengeTitle || title).trim().slice(0, 200),
        challengeVersion: Math.max(1, Number(rawGame.challengeVersion) || 1),
        challengeSnapshot: rawGame.challengeSnapshot || null,
        ...(rawGame.learningPathId ? { learningPathId: String(rawGame.learningPathId).trim().slice(0, 120) } : {}),
        rubricCriteria: gameCriteria,
        ...(gameManualMarks > 0 ? { manualRubricMaxMarks: gameManualMarks } : {}),
        passMark: Math.max(0, Math.min(100, Number(rawGame.passMark ?? 50) || 50)),
        allowHints: Boolean(rawGame.allowHints),
        ...(rawGame.heroOverride ? { heroOverride: String(rawGame.heroOverride).trim().slice(0, 40) } : {}),
      };

      const resolvedGameGradingMode = gameGradingMethod === "automatic" ? "automatic" : "manual";
      const resolvedGameReleasePolicy =
        gameGradingMethod === "automatic" ? releaseGradesPolicy : "manual";

      return {
        deliveryMode: "CODING_LAB",
        engineVersion: "game-v2",
        workType,
        hasPasscode,
        hasTimeLimit,
        limitOneAttempt,
        maxAttempts,
        title,
        subject,
        description,
        ...(deliverables ? { deliverables } : {}),
        ...(resourceTitle ? { resourceTitle } : {}),
        ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
        ...(learningResources.length > 0 ? { learningResources } : {}),
        ...(programId ? { programId } : {}),
        ...(programName ? { programName, programTitle: programName } : {}),
        ...(subProgramName ? { subProgramName } : {}),
        externalUrl: "",
        classIds,
        questions: [],
        questionCount: 0,
        maxScore: computedGameMax,
        durationMinutes,
        gradingMode: resolvedGameGradingMode,
        releaseGradesPolicy: resolvedGameReleasePolicy,
        codingLabGameConfig,
        status,
      };
    }

    const rawCoding =
      (body.codingLabConfig && typeof body.codingLabConfig === "object"
        ? body.codingLabConfig
        : existingDoc?.codingLabConfig && typeof existingDoc.codingLabConfig === "object"
        ? existingDoc.codingLabConfig
        : {}) || {};
    const rawMethod = String(rawCoding.gradingMethod || "hybrid").trim().toLowerCase();
    const gradingMethod = ["automatic", "manual", "hybrid"].includes(rawMethod)
      ? rawMethod
      : "hybrid";
    const rubricCriteria = Array.isArray(rawCoding.rubricCriteria)
      ? rawCoding.rubricCriteria
          .filter((c) => c && typeof c === "object" && String(c.type || "").trim())
          .slice(0, 50)
          .map((c, idx) => ({
            id: String(c.id || `crit_${idx + 1}`).slice(0, 80),
            label: String(c.label || `Criterion ${idx + 1}`).trim().slice(0, 200),
            ...(c.description ? { description: String(c.description).trim().slice(0, 500) } : {}),
            type: String(c.type).trim().slice(0, 60),
            marks: Math.max(0, Math.min(500, Number(c.marks ?? c.points ?? 1) || 0)),
            ...(c.opcode ? { opcode: String(c.opcode).trim().slice(0, 120) } : {}),
            ...(c.minCount !== undefined ? { minCount: Math.max(0, Number(c.minCount) || 0) } : {}),
            ...(c.targetScope ? { targetScope: String(c.targetScope).trim().slice(0, 40) } : {}),
            ...(c.requireAttachedScript !== undefined
              ? { requireAttachedScript: Boolean(c.requireAttachedScript) }
              : {}),
            ...(c.inputName ? { inputName: String(c.inputName).trim().slice(0, 80) } : {}),
            ...(c.expectedValue !== undefined ? { expectedValue: String(c.expectedValue).slice(0, 200) } : {}),
            ...(c.comparison ? { comparison: String(c.comparison).trim().slice(0, 40) } : {}),
            ...(c.fieldName ? { fieldName: String(c.fieldName).trim().slice(0, 80) } : {}),
            ...(Array.isArray(c.opcodes)
              ? { opcodes: c.opcodes.map((o) => String(o).trim().slice(0, 120)).filter(Boolean).slice(0, 20) }
              : {}),
            ...(c.strictAdjacent !== undefined ? { strictAdjacent: Boolean(c.strictAdjacent) } : {}),
            ...(c.outerOpcode ? { outerOpcode: String(c.outerOpcode).trim().slice(0, 120) } : {}),
            ...(c.innerOpcode ? { innerOpcode: String(c.innerOpcode).trim().slice(0, 120) } : {}),
            ...(c.outerInputName ? { outerInputName: String(c.outerInputName).trim().slice(0, 80) } : {}),
            ...(c.outerExpectedValue !== undefined
              ? { outerExpectedValue: String(c.outerExpectedValue).slice(0, 200) }
              : {}),
            ...(c.variableKind ? { variableKind: String(c.variableKind).trim().slice(0, 40) } : {}),
            ...(c.variableName ? { variableName: String(c.variableName).trim().slice(0, 120) } : {}),
            ...(c.requireReferencedInBlocks !== undefined
              ? { requireReferencedInBlocks: Boolean(c.requireReferencedInBlocks) }
              : {}),
            ...(c.minSprites !== undefined ? { minSprites: Math.max(0, Number(c.minSprites) || 0) } : {}),
            ...(c.maxSprites !== undefined ? { maxSprites: Math.max(0, Number(c.maxSprites) || 0) } : {}),
            ...(c.assetTargetKind ? { assetTargetKind: String(c.assetTargetKind).trim().slice(0, 40) } : {}),
          }))
      : [];

    if (gradingMethod === "automatic" && status !== "draft" && rubricCriteria.length === 0) {
      return {
        error: "Automatic Coding Lab grading requires at least one structural rubric criterion before publishing.",
      };
    }

    const rubricPointsTotal = rubricCriteria.reduce((acc, c) => acc + Number(c.marks || 0), 0);
    const manualRubricMaxMarks = Math.max(0, Math.min(1000, Number(rawCoding.manualRubricMaxMarks ?? 0) || 0));
    const requestedMax = Number(body.maxScore ?? rawCoding.maxScore ?? existingDoc?.maxScore ?? 0);
    const computedCodingMax =
      Number.isFinite(requestedMax) && requestedMax > 0
        ? Math.min(1000, Math.round(requestedMax))
        : rubricPointsTotal + manualRubricMaxMarks > 0
        ? Math.min(1000, Math.round(rubricPointsTotal + manualRubricMaxMarks))
        : 20;
    const rawPassMark = Number(rawCoding.passMark ?? Math.round(computedCodingMax * 0.5));
    const passMark = Number.isFinite(rawPassMark)
      ? Math.max(0, Math.min(computedCodingMax, Math.round(rawPassMark)))
      : Math.round(computedCodingMax * 0.5);

    const codingLabConfig = {
      programmingEnvironment: "scratch-3-visual",
      gradingMethod,
      rubricCriteria,
      ...(manualRubricMaxMarks > 0 ? { manualRubricMaxMarks } : {}),
      passMark,
      allowSb3Import: rawCoding.allowSb3Import !== false,
      disableCustomAudio: true,
      disableMicrophoneRecording: true,
      ...(rawCoding.starterProject && typeof rawCoding.starterProject === "object"
        ? { starterProject: rawCoding.starterProject }
        : {}),
    };

    const resolvedCodingGradingMode = gradingMethod === "automatic" ? "automatic" : "manual";
    const resolvedCodingReleasePolicy =
      gradingMethod === "automatic" ? releaseGradesPolicy : "manual";

    return {
      deliveryMode: "CODING_LAB",
      workType,
      hasPasscode,
      hasTimeLimit,
      limitOneAttempt,
      maxAttempts,
      title,
      subject,
      description,
      ...(deliverables ? { deliverables } : {}),
      ...(resourceTitle ? { resourceTitle } : {}),
      ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
      ...(learningResources.length > 0 ? { learningResources } : {}),
      ...(programId ? { programId } : {}),
      ...(programName ? { programName, programTitle: programName } : {}),
      ...(subProgramName ? { subProgramName } : {}),
      externalUrl: "",
      classIds,
      questions: [],
      questionCount: 0,
      maxScore: computedCodingMax,
      durationMinutes,
      gradingMode: resolvedCodingGradingMode,
      releaseGradesPolicy: resolvedCodingReleasePolicy,
      codingLabConfig,
      status,
    };
  }

  // NATIVE examination validation: time limit is genuinely optional when hasTimeLimit is false or durationMinutes is null/0
  const explicitNoTimeLimit =
    body.hasTimeLimit === false ||
    body.durationMinutes === null ||
    body.durationMinutes === 0 ||
    body.durationMinutes === "";
  const hasTimeLimit = explicitNoTimeLimit
    ? false
    : body.hasTimeLimit === true
    ? true
    : body.durationMinutes !== undefined
    ? true
    : existingDoc?.hasTimeLimit !== undefined
    ? Boolean(existingDoc.hasTimeLimit)
    : existingDoc?.durationMinutes !== undefined && existingDoc?.durationMinutes !== null && Number(existingDoc?.durationMinutes) > 0;

  let durationMinutes = null;
  if (hasTimeLimit) {
    const rawDuration = Number(body.durationMinutes ?? existingDoc?.durationMinutes ?? 30);
    if (!Number.isInteger(rawDuration) || rawDuration < 1 || rawDuration > 525600) {
      return { error: "Provide a whole-number duration of at least 1 minute." };
    }
    durationMinutes = rawDuration;
  }

  let rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  const gradingMode = body.gradingMode === "manual" ? "manual" : "automatic";

  // Synthesize a structured deliverable block when the tutor configures a Practical Task-Only assignment
  // without conventional question-and-answer fields.
  if (rawQuestions.length === 0 && (isTaskOnlyAssignment || ["link", "file", "both", "none", "text"].includes(submissionFormat))) {
    const taskPoints = Math.max(0, Math.min(1000, Number(body.maxScore ?? existingDoc?.maxScore ?? (submissionFormat === "none" ? 0 : 20)) || 0));
    const autoType =
      submissionFormat === "link"
        ? "link_submission"
        : submissionFormat === "file"
        ? "file_submission"
        : submissionFormat === "none"
        ? "learning_resource"
        : "practical_task";
    rawQuestions = [
      {
        id: "q_deliverable_1",
        type: autoType,
        prompt: description || title,
        points: autoType === "learning_resource" ? 0 : Math.max(1, taskPoints),
        submissionMethod: submissionFormat || "both",
        resourceUrl,
        videoUrl: resourceUrl,
        required: autoType !== "learning_resource",
      },
    ];
  }

  // Allow empty questions list only when saving as draft
  if (rawQuestions.length === 0 && status === "draft") {
    let draftLayout = null;
    if (body.assessmentLayout !== undefined && body.assessmentLayout !== null) {
      const checkedLayout = normalizeAssessmentLayout(body.assessmentLayout, []);
      if (checkedLayout.error) return { error: checkedLayout.error };
      draftLayout = checkedLayout.layout;
    } else if (existingDoc?.assessmentLayout) {
      const checkedLayout = normalizeAssessmentLayout(existingDoc.assessmentLayout, []);
      if (!checkedLayout.error) draftLayout = checkedLayout.layout;
    }

    return {
      deliveryMode: "NATIVE",
      workType,
      hasPasscode,
      hasTimeLimit,
      limitOneAttempt,
      maxAttempts,
      title,
      subject,
      description,
      ...(deliverables ? { deliverables } : {}),
      ...(resourceTitle ? { resourceTitle } : {}),
      ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
      ...(learningResources.length > 0 ? { learningResources } : {}),
      ...(programId ? { programId } : {}),
      ...(programName ? { programName, programTitle: programName } : {}),
      ...(subProgramName ? { subProgramName } : {}),
      ...(submissionFormat ? { submissionFormat } : {}),
      ...(isTaskOnlyAssignment ? { isTaskOnlyAssignment: true } : {}),
      externalUrl: String(body.externalUrl ?? existingDoc?.externalUrl ?? "").trim(),
      classIds,
      questions: [],
      questionCount: 0,
      maxScore: 0,
      ...(draftLayout ? { assessmentLayout: draftLayout } : {}),
      durationMinutes,
      gradingMode,
      releaseGradesPolicy,
      status,
    };
  }

  if (rawQuestions.length === 0) {
    return { error: "At least 1 valid question or assignment task block is required before publishing." };
  }

  const normalized = normalizeQuestions(rawQuestions, gradingMode);
  if (normalized.error) return { error: normalized.error };

  let assessmentLayout = null;
  if (body.assessmentLayout !== undefined && body.assessmentLayout !== null) {
    const checkedLayout = normalizeAssessmentLayout(body.assessmentLayout, normalized.questions);
    if (checkedLayout.error) return { error: checkedLayout.error };
    assessmentLayout = checkedLayout.layout;
  } else if (existingDoc?.assessmentLayout) {
    const checkedLayout = normalizeAssessmentLayout(existingDoc.assessmentLayout, normalized.questions, {
      dropUnknownQuestions: true,
    });
    if (!checkedLayout.error) {
      assessmentLayout = checkedLayout.layout;
    }
  }

  return {
    deliveryMode: "NATIVE",
    workType,
    hasPasscode,
    hasTimeLimit,
    limitOneAttempt,
    maxAttempts,
    title,
    subject,
    description,
    ...(deliverables ? { deliverables } : {}),
    ...(resourceTitle ? { resourceTitle } : {}),
    ...(resourceUrl ? { resourceUrl, videoUrl: resourceUrl } : {}),
    ...(learningResources.length > 0 ? { learningResources } : {}),
    ...(programId ? { programId } : {}),
    ...(programName ? { programName, programTitle: programName } : {}),
    ...(subProgramName ? { subProgramName } : {}),
    ...(submissionFormat ? { submissionFormat } : {}),
    ...(isTaskOnlyAssignment ? { isTaskOnlyAssignment: true } : {}),
    externalUrl: String(body.externalUrl ?? existingDoc?.externalUrl ?? "").trim(),
    classIds,
    questions: normalized.questions,
    questionCount: normalized.questions.length,
    maxScore: normalized.maxScore,
    ...(assessmentLayout ? { assessmentLayout } : {}),
    durationMinutes,
    gradingMode,
    releaseGradesPolicy,
    status,
  };
}

export function gradeAnswers(exam, answers = {}) {
  let score = 0;
  let maxScore = 0;
  let autoGraded = exam?.gradingMode !== "manual";
  const questionResults = [];
  const questions = Array.isArray(exam?.questions) ? exam.questions : [];
  for (const question of questions) {
    const qType = String(question.type || "single_choice");
    const answer = answers?.[question.id];
    let correct = false;
    let manualReview = false;
    let autoScored = false;
    let pointsAwarded = 0;

    if (qType === "learning_resource") {
      questionResults.push({
        questionId: question.id,
        ...(answer === undefined ? {} : { answer }),
        manualReview: false,
        autoScored: false,
        pointsAwarded: 0,
        maxPoints: 0,
      });
      continue;
    }

    if (MANUAL_DELIVERABLE_TYPES.has(qType)) {
      autoGraded = false;
      manualReview = true;
    } else if (OBJECTIVE.has(qType)) {
      const expected = [
        ...new Set(
          (Array.isArray(question.correctOptionIds) ? question.correctOptionIds : [])
            .map(String)
            .filter(Boolean)
        ),
      ].sort();
      const actual = [
        ...new Set((Array.isArray(answer) ? answer : [String(answer ?? "")]).map(String).filter(Boolean)),
      ].sort();
      if (!expected.length) {
        autoGraded = false;
        manualReview = true;
      } else {
        autoScored = true;
        correct = expected.length === actual.length && expected.every((value, index) => value === actual[index]);
      }
    } else if (qType === "short_answer") {
      const normalize = value => String(value ?? "").trim().toLocaleLowerCase();
      const accepted = Array.isArray(question.acceptedAnswers)
        ? question.acceptedAnswers.map(normalize).filter(Boolean)
        : [];
      if (accepted.length > 0) {
        autoScored = true;
        const normalizedAnswer = normalize(answer);
        correct = Boolean(normalizedAnswer) && accepted.some(value => value === normalizedAnswer);
      } else {
        autoGraded = false;
        manualReview = true;
      }
    } else {
      autoGraded = false;
      manualReview = true;
    }
    const maxPoints = Math.max(0, Math.min(1000, Number(question.points ?? 1) || 0));
    maxScore += maxPoints;
    if (correct) pointsAwarded = maxPoints;
    score += pointsAwarded;
    questionResults.push({
      questionId: question.id,
      ...(answer === undefined ? {} : { answer }),
      ...(manualReview ? {} : { correct }),
      manualReview,
      autoScored,
      pointsAwarded,
      maxPoints,
    });
  }
  const finalScore = Number(score.toFixed(2));
  const finalMaxScore = Number(maxScore.toFixed(2));
  const percentage = calculateScorePercentage(finalScore, finalMaxScore);
  return { score: finalScore, maxScore: finalMaxScore, percentage, autoGraded, questionResults };
}

function buildSyncedQuestionsSnapshot(updatedQuestions, existingSnapshot) {
  if (!Array.isArray(updatedQuestions) || !updatedQuestions.length) return [];
  const byId = new Map();
  for (const q of updatedQuestions) {
    if (q && q.id !== undefined) byId.set(String(q.id), q);
  }
  if (!Array.isArray(existingSnapshot) || !existingSnapshot.length) {
    return updatedQuestions.map(q => ({ ...q }));
  }
  const seen = new Set();
  const synced = [];
  for (const prevQ of existingSnapshot) {
    const qId = String(prevQ?.id ?? "");
    const nextQ = byId.get(qId);
    if (nextQ) {
      synced.push({ ...prevQ, ...nextQ });
      seen.add(qId);
    }
  }
  for (const q of updatedQuestions) {
    const qId = String(q?.id ?? "");
    if (!seen.has(qId)) {
      synced.push({ ...q });
      seen.add(qId);
    }
  }
  return synced;
}

function questionResultsDiffer(prevList, nextList) {
  const prev = Array.isArray(prevList) ? prevList : [];
  const next = Array.isArray(nextList) ? nextList : [];
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    const a = prev[i] || {};
    const b = next[i] || {};
    if (
      String(a.questionId ?? "") !== String(b.questionId ?? "") ||
      Number(a.pointsAwarded ?? 0) !== Number(b.pointsAwarded ?? 0) ||
      Number(a.maxPoints ?? 0) !== Number(b.maxPoints ?? 0) ||
      Boolean(a.manualReview) !== Boolean(b.manualReview) ||
      (typeof a.correct === "boolean" || typeof b.correct === "boolean"
        ? Boolean(a.correct) !== Boolean(b.correct)
        : false)
    ) {
      return true;
    }
  }
  return false;
}

function questionsSnapshotDiffers(prevSnap, nextSnap) {
  const prev = Array.isArray(prevSnap) ? prevSnap : [];
  const next = Array.isArray(nextSnap) ? nextSnap : [];
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    const a = prev[i] || {};
    const b = next[i] || {};
    if (
      String(a.id ?? "") !== String(b.id ?? "") ||
      Number(a.points ?? 0) !== Number(b.points ?? 0) ||
      String(a.type ?? "") !== String(b.type ?? "")
    ) {
      return true;
    }
    const aOpts = Array.isArray(a.correctOptionIds) ? [...a.correctOptionIds].map(String).sort().join(",") : "";
    const bOpts = Array.isArray(b.correctOptionIds) ? [...b.correctOptionIds].map(String).sort().join(",") : "";
    if (aOpts !== bOpts) return true;
    const aAcc = Array.isArray(a.acceptedAnswers) ? [...a.acceptedAnswers].map(String).sort().join(",") : "";
    const bAcc = Array.isArray(b.acceptedAnswers) ? [...b.acceptedAnswers].map(String).sort().join(",") : "";
    if (aAcc !== bAcc) return true;
  }
  return false;
}

function parseAttemptTimestampMs(val) {
  if (!val) return NaN;
  if (typeof val === "number") return val;
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.seconds === "number") return val.seconds * 1000;
  if (typeof val?._seconds === "number") return val._seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Computes updated deadlineAt / remainingSecondsAtPause / allocatedDurationMinutes
 * for an active (`in_progress`) student attempt when a tutor increases or modifies
 * the assessment's durationMinutes (e.g., from 30 minutes to 60 minutes -> adds +30 minutes).
 */
export function computeUpdatedAttemptTiming(exam, attempt, previousDurationMinutes) {
  if (!exam || !attempt || typeof attempt !== "object") {
    return { changed: false };
  }
  const status = String(attempt.status || "").trim().toLowerCase();
  if (status !== "in_progress") {
    return { changed: false };
  }
  const hasTimeLimit =
    exam.hasTimeLimit !== undefined
      ? Boolean(exam.hasTimeLimit)
      : exam.durationMinutes != null && Number(exam.durationMinutes) > 0;
  const nextDurationMinutes = hasTimeLimit
    ? Math.max(0, Number(exam.durationMinutes || 0))
    : 0;
  if (!hasTimeLimit || nextDurationMinutes <= 0) {
    return { changed: false };
  }

  const startedMs = parseAttemptTimestampMs(attempt.startedAt);
  const existingDeadlineMs = parseAttemptTimestampMs(attempt.deadlineAt);
  const inferredPrevMinutes =
    Number.isFinite(startedMs) &&
    Number.isFinite(existingDeadlineMs) &&
    existingDeadlineMs > startedMs
      ? Math.max(1, Math.round((existingDeadlineMs - startedMs) / 60000))
      : 0;

  const prevDurationMinutes = Math.max(
    0,
    Number(
      attempt.allocatedDurationMinutes ||
        previousDurationMinutes ||
        exam.previousDurationMinutes ||
        inferredPrevMinutes ||
        0
    )
  );

  if (prevDurationMinutes <= 0 || nextDurationMinutes === prevDurationMinutes) {
    return { changed: false };
  }

  const deltaMinutes = nextDurationMinutes - prevDurationMinutes;
  const deltaMs = deltaMinutes * 60 * 1000;

  let nextDeadlineAt = attempt.deadlineAt || null;
  if (Number.isFinite(existingDeadlineMs) && existingDeadlineMs > 0) {
    nextDeadlineAt = new Date(existingDeadlineMs + deltaMs).toISOString();
  } else if (Number.isFinite(startedMs) && startedMs > 0) {
    nextDeadlineAt = new Date(startedMs + nextDurationMinutes * 60000).toISOString();
  } else {
    nextDeadlineAt = new Date(Date.now() + nextDurationMinutes * 60000).toISOString();
  }

  const result = {
    changed: true,
    previousDurationMinutes: prevDurationMinutes,
    allocatedDurationMinutes: nextDurationMinutes,
    durationDeltaMinutes: deltaMinutes,
    deadlineAt: nextDeadlineAt,
  };

  if (attempt.isPaused && typeof attempt.remainingSecondsAtPause === "number") {
    result.remainingSecondsAtPause = Math.max(
      0,
      Math.round(attempt.remainingSecondsAtPause + deltaMinutes * 60)
    );
  }

  return result;
}

/**
 * Automatically recalculates an existing student attempt's score, maxScore, percentage,
 * questionResults, questionsSnapshot, and active attempt deadline whenever an assessment's
 * point values, answer keys, or durationMinutes are updated.
 *
 * - Objective / auto-gradable questions are re-scored against the updated question `points` & keys.
 * - Manually graded questions preserve tutor-awarded marks (proportionally rescaled only if that
 *   question's max points changed, and always clamped to `[0, newMaxPoints]`).
 * - Unsubmitted `in_progress` attempts never have their score fabricated; their
 *   `questionsSnapshot`, `maxScore`, and `deadlineAt` (if durationMinutes changed) are synced.
 */
export function recalculateAttemptForUpdatedExam(exam, attempt, options = {}) {
  if (!attempt || typeof attempt !== "object") {
    return { skipped: true, changed: false, isSubmitted: false };
  }

  const status = String(attempt.status || "").trim().toLowerCase();
  const isSubmitted =
    status === "submitted" ||
    status === "graded" ||
    status === "completed" ||
    status === "expired" ||
    status === "released" ||
    (status !== "in_progress" && Boolean(attempt.submittedAt));

  const updatedQuestions = Array.isArray(exam?.questions) ? exam.questions : [];
  const hasExistingSnapshot = Array.isArray(attempt.questionsSnapshot) && attempt.questionsSnapshot.length > 0;
  const syncedSnapshot = updatedQuestions.length
    ? buildSyncedQuestionsSnapshot(updatedQuestions, hasExistingSnapshot ? attempt.questionsSnapshot : null)
    : undefined;

  if (!isSubmitted) {
    if (status === "in_progress") {
      const timingUpdate = computeUpdatedAttemptTiming(
        exam,
        attempt,
        options?.previousDurationMinutes
      );
      const nextMaxScore = updatedQuestions.length > 0
        ? Number(
            updatedQuestions
              .reduce(
                (sum, q) => sum + (String(q?.type || "") === "learning_resource" ? 0 : Math.max(0, Math.min(1000, Number(q?.points ?? 1) || 0))),
                0
              )
              .toFixed(2)
          )
        : Number(attempt.maxScore ?? 0);
      const prevMax = Number(attempt.maxScore ?? 0);
      const snapChanged = updatedQuestions.length > 0 && hasExistingSnapshot && questionsSnapshotDiffers(attempt.questionsSnapshot, syncedSnapshot);
      const maxChanged = updatedQuestions.length > 0 && nextMaxScore !== prevMax;
      let syncedLayoutSnapshot = undefined;
      let layoutChanged = false;
      if (exam?.assessmentLayout && typeof exam.assessmentLayout === "object") {
        const effectiveQuestions =
          hasExistingSnapshot && syncedSnapshot ? syncedSnapshot : updatedQuestions;
        const resolvedNextLayout = resolveAssessmentLayout(
          {
            ...attempt,
            assessmentLayout: exam.assessmentLayout,
          },
          effectiveQuestions
        );
        if (
          JSON.stringify(attempt.assessmentLayoutSnapshot || null) !==
          JSON.stringify(resolvedNextLayout)
        ) {
          syncedLayoutSnapshot = resolvedNextLayout;
          layoutChanged = true;
        }
      }
      if (snapChanged || maxChanged || timingUpdate.changed || layoutChanged) {
        return {
          skipped: false,
          changed: true,
          isSubmitted: false,
          maxScore: nextMaxScore,
          ...(hasExistingSnapshot && syncedSnapshot ? { questionsSnapshot: syncedSnapshot } : {}),
          ...(layoutChanged && syncedLayoutSnapshot
            ? { assessmentLayoutSnapshot: syncedLayoutSnapshot }
            : {}),
          ...(timingUpdate.changed
            ? {
                deadlineAt: timingUpdate.deadlineAt,
                allocatedDurationMinutes: timingUpdate.allocatedDurationMinutes,
                durationDeltaMinutes: timingUpdate.durationDeltaMinutes,
                ...(typeof timingUpdate.remainingSecondsAtPause === "number"
                  ? { remainingSecondsAtPause: timingUpdate.remainingSecondsAtPause }
                  : {}),
              }
            : {}),
        };
      }
    }
    return { skipped: true, changed: false, isSubmitted: false };
  }

  // Handle non-question assessments (e.g., CODING_LAB / EXTERNAL_LINK / deliverable-only)
  if (updatedQuestions.length === 0) {
    const newMaxScore = Number((computeExamMaxScore(exam) || Number(exam?.maxScore || 0)).toFixed(2));
    const prevMaxScore = Number(attempt.maxScore ?? 0);
    const prevScore = typeof attempt.score === "number" && Number.isFinite(attempt.score) ? attempt.score : null;
    if (newMaxScore > 0 && prevScore !== null && prevMaxScore > 0 && prevMaxScore !== newMaxScore) {
      const rescaledScore = Math.max(
        0,
        Math.min(newMaxScore, Number(((prevScore / prevMaxScore) * newMaxScore).toFixed(2)))
      );
      const nextPercentage = calculateScorePercentage(rescaledScore, newMaxScore);
      return {
        skipped: false,
        changed: true,
        isSubmitted: true,
        score: rescaledScore,
        maxScore: newMaxScore,
        percentage: nextPercentage,
      };
    }
    return {
      skipped: false,
      changed: false,
      isSubmitted: true,
      score: prevScore ?? 0,
      maxScore: prevMaxScore,
      percentage: Number(attempt.percentage ?? 0),
    };
  }

  const answers = attempt.answers && typeof attempt.answers === "object" ? attempt.answers : {};
  const prevResults = Array.isArray(attempt.questionResults) ? attempt.questionResults : [];
  const prevById = new Map();
  for (const res of prevResults) {
    if (res && res.questionId !== undefined) {
      prevById.set(String(res.questionId), res);
    }
  }

  let totalScore = 0;
  let totalMaxScore = 0;
  const nextQuestionResults = [];

  for (const question of updatedQuestions) {
    const qId = String(question?.id ?? "");
    const qType = String(question?.type || "single_choice");
    const prevRes = prevById.get(qId);
    const hasOwnAnswerKey = Object.prototype.hasOwnProperty.call(answers, qId);
    const rawAnswer = hasOwnAnswerKey ? answers[qId] : prevRes?.answer;

    if (qType === "learning_resource") {
      nextQuestionResults.push({
        ...(prevRes || {}),
        questionId: qId,
        ...(rawAnswer === undefined ? {} : { answer: rawAnswer }),
        manualReview: false,
        pointsAwarded: 0,
        maxPoints: 0,
      });
      continue;
    }

    const maxPoints = Math.max(0, Math.min(1000, Number(question?.points ?? 1) || 0));
    totalMaxScore += maxPoints;

    const isObjectiveOption =
      OBJECTIVE.has(qType) && Array.isArray(question?.correctOptionIds) && question.correctOptionIds.length > 0;
    const isAutoShortAnswer =
      qType === "short_answer" && Array.isArray(question?.acceptedAnswers) && question.acceptedAnswers.length > 0;

    if (isObjectiveOption || isAutoShortAnswer) {
      const hasRawAnswer =
        rawAnswer !== undefined &&
        rawAnswer !== null &&
        !(Array.isArray(rawAnswer) && rawAnswer.length === 0) &&
        String(rawAnswer).trim() !== "";

      let correct = false;
      if (isObjectiveOption) {
        if (hasRawAnswer) {
          const expected = [...new Set(question.correctOptionIds.map(String))].sort();
          const actual = [
            ...new Set((Array.isArray(rawAnswer) ? rawAnswer : [String(rawAnswer)]).map(String).filter(Boolean)),
          ].sort();
          correct = expected.length === actual.length && expected.every((val, idx) => val === actual[idx]);
        } else if (!hasOwnAnswerKey && prevRes && typeof prevRes.correct === "boolean") {
          correct = prevRes.correct;
        }
      } else {
        if (hasRawAnswer) {
          const norm = value => String(value ?? "").trim().toLocaleLowerCase();
          correct = question.acceptedAnswers.some(value => norm(value) === norm(rawAnswer));
        } else if (!hasOwnAnswerKey && prevRes && typeof prevRes.correct === "boolean") {
          correct = prevRes.correct;
        }
      }

      const prevMax = Math.max(0, Number(prevRes?.maxPoints ?? 0) || 0);
      const prevAwarded = Math.max(0, Number(prevRes?.pointsAwarded ?? 0) || 0);
      const hadCustomTutorOverride =
        Boolean(prevRes?.gradedByTutor) && prevMax > 0;

      const pointsAwarded = hadCustomTutorOverride
        ? Math.max(0, Math.min(maxPoints, Number(((prevAwarded / prevMax) * maxPoints).toFixed(2))))
        : correct
          ? maxPoints
          : 0;

      totalScore += pointsAwarded;
      nextQuestionResults.push({
        ...(prevRes || {}),
        questionId: qId,
        ...(rawAnswer === undefined ? {} : { answer: rawAnswer }),
        correct,
        manualReview: false,
        pointsAwarded: Number(pointsAwarded.toFixed(2)),
        maxPoints,
      });
    } else {
      const prevMax = Math.max(0, Number(prevRes?.maxPoints ?? 0) || 0);
      const prevAwarded = Math.max(0, Number(prevRes?.pointsAwarded ?? 0) || 0);
      let pointsAwarded = prevAwarded;
      if (prevRes && prevMax > 0 && prevMax !== maxPoints) {
        pointsAwarded = (prevAwarded / prevMax) * maxPoints;
      }
      pointsAwarded = Math.max(0, Math.min(maxPoints, Number(pointsAwarded.toFixed(2))));
      const stillNeedsManualReview = prevRes ? Boolean(prevRes.manualReview) && !prevRes.gradedByTutor : true;

      totalScore += pointsAwarded;
      nextQuestionResults.push({
        ...(prevRes || {}),
        questionId: qId,
        ...(rawAnswer === undefined ? {} : { answer: rawAnswer }),
        manualReview: stillNeedsManualReview,
        pointsAwarded,
        maxPoints,
      });
    }
  }

  const finalScore = Number(totalScore.toFixed(2));
  const finalMaxScore = Number(totalMaxScore.toFixed(2));
  const finalPercentage = calculateScorePercentage(finalScore, finalMaxScore);

  const prevScoreNum = Number(attempt.score ?? NaN);
  const prevMaxNum = Number(attempt.maxScore ?? NaN);
  const prevPctNum = Number(attempt.percentage ?? NaN);

  const changed =
    prevScoreNum !== finalScore ||
    prevMaxNum !== finalMaxScore ||
    prevPctNum !== finalPercentage ||
    questionResultsDiffer(prevResults, nextQuestionResults) ||
    (hasExistingSnapshot && questionsSnapshotDiffers(attempt.questionsSnapshot, syncedSnapshot));

  return {
    skipped: false,
    changed,
    isSubmitted: true,
    score: finalScore,
    maxScore: finalMaxScore,
    percentage: finalPercentage,
    questionResults: nextQuestionResults,
    ...(hasExistingSnapshot ? { questionsSnapshot: syncedSnapshot } : {}),
  };
}

/** Safe projections for school-level and student-attempt delivery; never include answer keys. */
export function schoolSafeQuestion(question) {
  return {
    id: String(question?.id || ""),
    prompt: String(question?.prompt || ""),
    type: String(question?.type || ""),
    points: Math.max(0, Math.min(1000, Number(question?.points ?? (question?.type === "learning_resource" ? 0 : 1)) || 0)),
    ...(question?.required !== undefined ? { required: question.type === "learning_resource" ? false : Boolean(question.required) } : {}),
    options: Array.isArray(question?.options)
      ? question.options.map(option => ({
          id: String(option?.id || ""),
          text: String(option?.text || ""),
        }))
      : [],
    ...(question?.resourceUrl || question?.videoUrl
      ? {
          resourceUrl: String(question.resourceUrl || question.videoUrl),
          videoUrl: String(question.videoUrl || question.resourceUrl),
        }
      : {}),
    ...(question?.submissionMethod ? { submissionMethod: String(question.submissionMethod) } : {}),
    ...(question?.acceptedFileTypes ? { acceptedFileTypes: String(question.acceptedFileTypes) } : {}),
    ...(question?.maxFileSizeMb ? { maxFileSizeMb: Number(question.maxFileSizeMb) } : {}),
    ...(question?.deliverableInstructions
      ? { deliverableInstructions: String(question.deliverableInstructions) }
      : {}),
  };
}

export function schoolSafeQuestionResult(result) {
  return {
    questionId: String(result?.questionId || ""),
    ...(typeof result?.correct === "boolean" ? { correct: result.correct } : {}),
    manualReview: result?.manualReview === true,
    pointsAwarded: Math.max(0, Number(result?.pointsAwarded) || 0),
    maxPoints: Math.max(0, Number(result?.maxPoints) || 0),
  };
}

/** Parent result lookup must bind the record ID to the child's verified portal UID. */
export function attemptBelongsToLinkedChild(attempt, child) {
  return Boolean(
    child?.id &&
      child?.studentUid &&
      attempt?.studentId &&
      attempt?.studentUid &&
      String(attempt.studentId) === String(child.id) &&
      String(attempt.studentUid) === String(child.studentUid)
  );
}

/** Finalize only answers that were persisted before the deadline. */
export function answersForFinalization(currentAnswers = {}, requestedAnswers, deadlinePassed = false) {
  return deadlinePassed ? currentAnswers || {} : requestedAnswers || currentAnswers || {};
}

// ============================================================================
// UNIFIED ACADEMIC WORK TYPES (ASSIGNMENT, ACTIVITY, TEST, EXAMINATION)
// ============================================================================

export const WORK_TYPES = ["ASSIGNMENT", "ACTIVITY", "TEST", "EXAMINATION"];

export function normalizeWorkType(input, fallbackObj = null) {
  const raw =
    typeof input === "string" && input.trim()
      ? input.trim().toUpperCase()
      : String(
          fallbackObj?.workType ??
            fallbackObj?.assessmentCategory ??
            fallbackObj?.workCategory ??
            fallbackObj?.type ??
            ""
        )
          .trim()
          .toUpperCase();

  if (["ASSIGNMENT", "HOMEWORK", "PROJECT", "COURSEWORK", "DELIVERABLE"].includes(raw)) {
    return "ASSIGNMENT";
  }
  if (["ACTIVITY", "PRACTICE", "EXERCISE", "CLASSWORK", "REFLECTION", "DRILL", "LAB"].includes(raw)) {
    return "ACTIVITY";
  }
  if (["TEST", "QUIZ", "CA", "CONTINUOUS_ASSESSMENT", "SHORT_TEST", "POP_QUIZ"].includes(raw)) {
    return "TEST";
  }
  if (["EXAMINATION", "EXAM", "CBT", "MID_TERM", "FINAL_EXAM", "MOCK_EXAM"].includes(raw)) {
    return "EXAMINATION";
  }

  if (fallbackObj && typeof fallbackObj === "object") {
    if (fallbackObj.isUngradedActivity === true || fallbackObj.ungraded === true) {
      return "ACTIVITY";
    }
    if (
      fallbackObj.submissionFormat ||
      (fallbackObj.dueDate && !fallbackObj.durationMinutes && !Array.isArray(fallbackObj.questions))
    ) {
      return "ASSIGNMENT";
    }
  }

  return "EXAMINATION";
}

export function validateWorkTypeTransition(existingRecordOrOpts, nextWorkType, attemptCount = 0) {
  let existingRecord = existingRecordOrOpts;
  let targetRaw = nextWorkType;
  let attempts = attemptCount;

  if (
    existingRecordOrOpts &&
    typeof existingRecordOrOpts === "object" &&
    ("currentType" in existingRecordOrOpts || "nextType" in existingRecordOrOpts)
  ) {
    existingRecord = {
      workType: existingRecordOrOpts.currentType,
      status: existingRecordOrOpts.status,
      attemptCount: existingRecordOrOpts.attemptCount,
      resultsReleased: existingRecordOrOpts.resultsReleased,
    };
    targetRaw = existingRecordOrOpts.nextType;
    attempts = Number(existingRecordOrOpts.attemptCount || 0);
  }

  if (!existingRecord) {
    return { allowed: true, workType: normalizeWorkType(targetRaw) };
  }
  const prevType = normalizeWorkType(existingRecord.workType, existingRecord);
  const targetType = normalizeWorkType(targetRaw, existingRecord);
  if (prevType === targetType) {
    return { allowed: true, workType: targetType };
  }
  const status = String(existingRecord.status || "").trim().toLowerCase();
  const totalAttempts = Number(attempts || existingRecord.attemptCount || existingRecord.submissionCount || 0);
  const hasLiveHistory =
    totalAttempts > 0 ||
    status === "completed" ||
    existingRecord.resultsReleased === true;

  if (hasLiveHistory) {
    const msg = `Cannot convert an existing ${prevType.toLowerCase()} into a ${targetType.toLowerCase()} because it already has ${totalAttempts || 1} recorded student submission(s) or released results. Create a new item or duplicate instead.`;
    return {
      allowed: false,
      requiresConfirmation: true,
      previousWorkType: prevType,
      requestedWorkType: targetType,
      reason: msg,
      error: msg,
    };
  }
  return { allowed: true, workType: targetType };
}

/**
 * Normalises recipient targeting across School + Class, Grade Ranges, Multi-Programmes,
 * Private Learners, Explicit Student Exclusions, and Multi-target modes.
 */
export function normalizeRecipientTargets(body = {}, existingDoc = null) {
  const rawMode = String(body.recipientMode ?? existingDoc?.recipientMode ?? "").trim().toUpperCase();
  const rawSchoolIds = [
    ...(Array.isArray(body.targetSchoolIds) ? body.targetSchoolIds : []),
    ...(Array.isArray(body.schoolIds) ? body.schoolIds : []),
    ...(body.schoolId ? [body.schoolId] : []),
    ...(existingDoc?.schoolId && !body.schoolId && !body.targetSchoolIds ? [existingDoc.schoolId] : []),
  ]
    .map(s => String(s ?? "").trim())
    .filter(s => s && s !== "all" && s !== "none" && s !== "private");
  const targetSchoolIds = [...new Set(rawSchoolIds)];

  const rawGradeRange = body.gradeRange !== undefined ? body.gradeRange : existingDoc?.gradeRange;
  let gradeRange = null;
  if (rawGradeRange && typeof rawGradeRange === "object" && (rawGradeRange.from || rawGradeRange.to)) {
    const fromNorm = normalizeClassName(rawGradeRange.from || rawGradeRange.to, "");
    const toNorm = normalizeClassName(rawGradeRange.to || rawGradeRange.from, "");
    if (fromNorm && toNorm) {
      const expanded = expandGradeRange(fromNorm, toNorm);
      gradeRange = {
        from: expanded[0] || fromNorm,
        to: expanded[expanded.length - 1] || toNorm,
      };
    }
  }

  const rawGradeTargetMode = String(body.gradeTargetMode ?? existingDoc?.gradeTargetMode ?? "")
    .trim()
    .toUpperCase();

  let classIds = [];
  if (rawGradeTargetMode === "RANGE" && gradeRange) {
    classIds = expandGradeRange(gradeRange.from, gradeRange.to);
  } else if (rawGradeTargetMode === "ALL") {
    classIds = [];
    gradeRange = null;
  } else {
    const explicitClasses = normalizeClassList(
      body.classIds ?? body.targetClass ?? body.className ?? existingDoc?.classIds ?? existingDoc?.targetClass ?? []
    );
    if (gradeRange && explicitClasses.length === 0) {
      classIds = expandGradeRange(gradeRange.from, gradeRange.to);
    } else {
      classIds = explicitClasses;
    }
  }

  const gradeTargetMode =
    rawGradeTargetMode === "RANGE" && gradeRange
      ? "RANGE"
      : classIds.length > 0
        ? gradeRange && rawGradeTargetMode !== "SPECIFIC"
          ? "RANGE"
          : "SPECIFIC"
        : "ALL";

  const rawStudentIds = [
    ...(Array.isArray(body.targetStudentIds) ? body.targetStudentIds : []),
    ...(Array.isArray(body.assignedStudentIds) ? body.assignedStudentIds : []),
    ...(body.studentId ? [body.studentId] : []),
    ...(existingDoc?.targetStudentIds && !body.targetStudentIds ? existingDoc.targetStudentIds : []),
  ]
    .map(id => String(id ?? "").trim())
    .filter(Boolean);
  const targetStudentIds = [...new Set(rawStudentIds)];

  const rawExcludedIds =
    body.excludedStudentIds !== undefined
      ? Array.isArray(body.excludedStudentIds)
        ? body.excludedStudentIds
        : []
      : Array.isArray(existingDoc?.excludedStudentIds)
        ? existingDoc.excludedStudentIds
        : [];
  const excludedStudentIds = [
    ...new Set(rawExcludedIds.map(id => String(id ?? "").trim()).filter(Boolean)),
  ];

  const rawProgramIds =
    body.targetProgramIds !== undefined
      ? Array.isArray(body.targetProgramIds)
        ? body.targetProgramIds
        : []
      : Array.isArray(existingDoc?.targetProgramIds)
        ? existingDoc.targetProgramIds
        : [];
  const targetProgramIds = [
    ...new Set(rawProgramIds.map(id => String(id ?? "").trim()).filter(Boolean)),
  ];

  const rawProgramTitles =
    body.targetProgramTitles !== undefined
      ? Array.isArray(body.targetProgramTitles)
        ? body.targetProgramTitles
        : []
      : Array.isArray(existingDoc?.targetProgramTitles)
        ? existingDoc.targetProgramTitles
        : [];
  const targetProgramTitles = [
    ...new Set(rawProgramTitles.map(t => String(t ?? "").trim()).filter(Boolean)),
  ];

  let recipientMode = "SCHOOL_CLASS";
  if (rawMode === "PRIVATE_LEARNERS" || rawMode === "PRIVATE" || (targetStudentIds.length > 0 && targetSchoolIds.length === 0)) {
    recipientMode = "PRIVATE_LEARNERS";
  } else if (rawMode === "MULTI_TARGET" || (targetStudentIds.length > 0 && targetSchoolIds.length > 0) || targetSchoolIds.length > 1) {
    recipientMode = "MULTI_TARGET";
  }

  return {
    recipientMode,
    schoolId: targetSchoolIds[0] || (recipientMode === "PRIVATE_LEARNERS" ? "private" : ""),
    targetSchoolIds,
    schoolIds: targetSchoolIds,
    classIds,
    targetClass: classIds[0] || "",
    gradeTargetMode,
    gradeRange,
    targetProgramIds,
    targetProgramTitles,
    targetStudentIds,
    excludedStudentIds,
  };
}

/**
 * Checks whether a student is eligible to view/attempt a work item or resource.
 */
export function isStudentEligibleForWork(studentOrOpts = {}, workItemArg = {}) {
  let student = studentOrOpts;
  let workItem = workItemArg;

  if (
    studentOrOpts &&
    typeof studentOrOpts === "object" &&
    ("work" in studentOrOpts || "studentSchoolId" in studentOrOpts || "studentClass" in studentOrOpts)
  ) {
    workItem = studentOrOpts.work || workItemArg || {};
    student = {
      id: studentOrOpts.studentId || studentOrOpts.id,
      uid: studentOrOpts.studentUid || studentOrOpts.uid,
      studentIds: studentOrOpts.studentIds || studentOrOpts.studentAliases,
      notifiedExamIds: studentOrOpts.notifiedExamIds,
      schoolId: studentOrOpts.studentSchoolId ?? studentOrOpts.schoolId,
      schoolAliases: studentOrOpts.schoolAliases,
      schoolName: studentOrOpts.schoolName,
      className: studentOrOpts.studentClass ?? studentOrOpts.className ?? studentOrOpts.class,
      programIds: studentOrOpts.programIds ?? studentOrOpts.studentProgramIds,
      programTitles: studentOrOpts.programTitles ?? studentOrOpts.studentProgramTitles,
      schoolProgramIds: studentOrOpts.schoolProgramIds,
      schoolProgramTitles: studentOrOpts.schoolProgramTitles,
      selectedProgramIds: studentOrOpts.selectedProgramIds,
      assignedProgramIds: studentOrOpts.assignedProgramIds,
      assignedTrackIds: studentOrOpts.assignedTrackIds,
      enrolledProgramIds: studentOrOpts.enrolledProgramIds,
      enrolledPrograms: studentOrOpts.enrolledPrograms,
      programs: studentOrOpts.programs,
      subjects: studentOrOpts.subjects,
      programId: studentOrOpts.programId,
      track: studentOrOpts.track,
      plan: studentOrOpts.plan,
      program: studentOrOpts.program,
      learningTrack: studentOrOpts.learningTrack,
      programName: studentOrOpts.programName,
    };
  } else if (
    studentOrOpts &&
    workItemArg &&
    typeof studentOrOpts === "object" &&
    typeof workItemArg === "object" &&
    ("questions" in studentOrOpts ||
      "workType" in studentOrOpts ||
      "deliveryMode" in studentOrOpts ||
      "passcode" in studentOrOpts ||
      "passcodeHash" in studentOrOpts ||
      "recipientMode" in studentOrOpts ||
      "targetClass" in studentOrOpts ||
      "classIds" in studentOrOpts ||
      "gradeRange" in studentOrOpts ||
      "targetProgramIds" in studentOrOpts ||
      "excludedStudentIds" in studentOrOpts ||
      "targetStudentIds" in studentOrOpts ||
      "targetSchoolIds" in studentOrOpts) &&
    !("questions" in workItemArg) &&
    !("workType" in workItemArg) &&
    !("deliveryMode" in workItemArg)
  ) {
    // Auto-correct callers that passed (workItem, student)
    workItem = studentOrOpts;
    student = workItemArg;
  }

  if (!student || !workItem) return false;

  const rawStatus = String(workItem.status || "").trim().toLowerCase();
  if (rawStatus === "draft" || rawStatus === "archived" || workItem.isDraft === true || workItem.isArchived === true) {
    return false;
  }
  const canonicalStatus = resolveCanonicalExamStatus(workItem);
  if (canonicalStatus === "draft" || canonicalStatus === "archived") {
    return false;
  }

  const studentIds = [
    student.id,
    student.uid,
    student.studentUid,
    student.studentId,
    student.studentDocId,
    student.firebaseUid,
    student.userId,
    ...(Array.isArray(student.studentIds) ? student.studentIds : []),
    ...(Array.isArray(student.studentAliases) ? student.studentAliases : []),
  ]
    .map(v => String(v ?? "").trim())
    .filter(Boolean);

  const excludedStudentIds = (
    Array.isArray(workItem.excludedStudentIds) ? workItem.excludedStudentIds : []
  )
    .map(v => String(v ?? "").trim())
    .filter(Boolean);
  if (excludedStudentIds.length > 0 && studentIds.some(id => excludedStudentIds.includes(id))) {
    return false;
  }

  const targetStudentIds = [
    ...(Array.isArray(workItem.targetStudentIds) ? workItem.targetStudentIds : []),
    ...(Array.isArray(workItem.targetStudentUids) ? workItem.targetStudentUids : []),
    ...(Array.isArray(workItem.assignedStudentIds) ? workItem.assignedStudentIds : []),
    ...(Array.isArray(workItem.studentIds) ? workItem.studentIds : []),
    ...(Array.isArray(workItem.studentUids) ? workItem.studentUids : []),
    ...(workItem.studentId ? [workItem.studentId] : []),
  ]
    .map(v => String(v ?? "").trim())
    .filter(Boolean);

  if (targetStudentIds.length > 0 && studentIds.some(id => targetStudentIds.includes(id))) {
    return true;
  }

  const workItemId = String(workItem.id || workItem.examId || "").trim();
  const notifiedExamIds = Array.isArray(student.notifiedExamIds)
    ? student.notifiedExamIds.map(v => String(v ?? "").trim()).filter(Boolean)
    : student.notifiedExamIds instanceof Set
      ? Array.from(student.notifiedExamIds).map(v => String(v ?? "").trim()).filter(Boolean)
      : [];
  const isNotifiedForWork = Boolean(
    workItemId && notifiedExamIds.length > 0 && notifiedExamIds.includes(workItemId)
  );

  if (targetStudentIds.length > 0 && !isNotifiedForWork) {
    return false;
  }

  const recipientMode = String(workItem.recipientMode || "").toUpperCase();
  const audienceType = String(workItem.audienceType || "").toLowerCase();

  const normalizeSchoolKey = (val) =>
    String(val ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const normalizeCompactSchoolKey = (val) =>
    String(val ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

  const rawStudentSchoolValues = [
    student.schoolId,
    student.schoolDocId,
    student.school_id,
    student.schoolCode,
    student.school,
    ...(Array.isArray(student.schoolAliases) ? student.schoolAliases : []),
    resolvePartnerSchoolName(student.schoolName),
  ];

  const studentSchoolKeys = new Set(
    rawStudentSchoolValues
      .map(normalizeSchoolKey)
      .filter(s => s && s !== "private" && s !== "none")
  );
  const studentCompactSchoolKeys = new Set(
    rawStudentSchoolValues
      .map(normalizeCompactSchoolKey)
      .filter(s => s && s.length >= 4 && s !== "private" && s !== "none")
  );

  if (
    (recipientMode === "PRIVATE_LEARNERS" || recipientMode === "PRIVATE" || audienceType === "individual") &&
    studentSchoolKeys.size > 0
  ) {
    return false;
  }

  const rawWorkSchoolValues = [
    ...(Array.isArray(workItem.targetSchoolIds) ? workItem.targetSchoolIds : []),
    ...(Array.isArray(workItem.schoolIds) ? workItem.schoolIds : []),
    ...(workItem.schoolId ? [workItem.schoolId] : []),
    ...(resolvePartnerSchoolName(workItem.schoolName) ? [resolvePartnerSchoolName(workItem.schoolName)] : []),
  ];
  const workSchoolIds = rawWorkSchoolValues
    .map(normalizeSchoolKey)
    .filter(s => s && s !== "private" && s !== "none");
  const workCompactSchoolIds = rawWorkSchoolValues
    .map(normalizeCompactSchoolKey)
    .filter(s => s && s.length >= 4 && s !== "private" && s !== "none" && s !== "assignedpartnerschool");

  let matchedPartnerSchool = false;
  if (workSchoolIds.length > 0 && !workSchoolIds.includes("all")) {
    const matchesExactSchool = workSchoolIds.some(ws => studentSchoolKeys.has(ws));
    const matchesCompactSchool =
      !matchesExactSchool &&
      workCompactSchoolIds.some(wc => {
        if (studentCompactSchoolKeys.has(wc)) return true;
        if (wc.length >= 10) {
          for (const sc of studentCompactSchoolKeys) {
            if (sc.length >= 10 && (sc.includes(wc) || wc.includes(sc))) return true;
          }
        }
        return false;
      });
    if (!matchesExactSchool && !matchesCompactSchool) {
      return false;
    }
    matchedPartnerSchool = true;
  }

  const PLACEHOLDER_CLASS_VALUES = new Set(["general", "none", "n/a", "na", "unassigned", "unknown"]);
  const pickMeaningfulClass = (...candidates) => {
    for (const c of candidates) {
      const s = String(c ?? "").trim();
      if (!s) continue;
      if (!PLACEHOLDER_CLASS_VALUES.has(s.toLowerCase())) {
        return s;
      }
    }
    return "";
  };
  const studentClass = pickMeaningfulClass(
    student.className,
    student.grade,
    student.class,
    student.classLevel,
    student.level
  );
  const rangeClasses =
    workItem.gradeRange && typeof workItem.gradeRange === "object"
      ? expandGradeRange(workItem.gradeRange.from, workItem.gradeRange.to)
      : [];
  const targetClasses =
    Array.isArray(workItem.classIds) && workItem.classIds.length > 0
      ? workItem.classIds
      : Array.isArray(workItem.targetClasses) && workItem.targetClasses.length > 0
        ? workItem.targetClasses
        : rangeClasses.length > 0
          ? rangeClasses
          : workItem.targetClass || workItem.className || workItem.class || [];

  // If a partner-school student already matched the exact school but their profile has no class
  // (or only a placeholder like "General"), do not exclude them on class alone.
  if (!(matchedPartnerSchool && !studentClass)) {
    if (!classesMatch(studentClass, targetClasses, { allowEmptyTarget: true })) {
      return false;
    }
  }

  if (isNotifiedForWork) {
    return true;
  }

  const normalizeProgramText = (val) =>
    String(val ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .replace(/\bprogrammes?\b/g, "program");

  const classifyProgramDomainFamily = (text) => {
    const t = normalizeProgramText(text).replace(/[_-]+/g, " ");
    if (!t) return null;
    if (
      /\b(tech|technology|smart\s*techie|digital\s*literacy|coding|programming|python|web\s*dev|scratch|robotics|cyber|artificial\s*intelligence|computer|ict|software)\b/i.test(
        t
      )
    ) {
      return "technology";
    }
    if (
      /\b(music|piano|keyboard|guitar|violin|drum|vocal|singing|choir|sight[\s-]*reading|audio\s*production|instrument)\b/i.test(
        t
      )
    ) {
      return "music";
    }
    if (
      /\b(design|graphic|branding|ui\/ux|illustration|motion\s*graphics|canva|creative\s*arts?)\b/i.test(
        t
      )
    ) {
      return "design";
    }
    if (
      /\b(academic|waec|jamb|utme|mathematics|further\s*maths|english|physics|chemistry|biology|stem|quantitative|verbal\s*reasoning)\b/i.test(
        t
      )
    ) {
      return "academics";
    }
    return null;
  };

  const workProgramIds = (
    Array.isArray(workItem.targetProgramIds) ? workItem.targetProgramIds : []
  )
    .map(v => String(v ?? "").trim().toLowerCase())
    .filter(Boolean);
  const workProgramTitles = (
    Array.isArray(workItem.targetProgramTitles) ? workItem.targetProgramTitles : []
  )
    .map(normalizeProgramText)
    .filter(Boolean);

  if (workProgramIds.length > 0 || workProgramTitles.length > 0) {
    const GENERIC_PROGRAM_PLACEHOLDERS = new Set([
      "general",
      "all",
      "none",
      "default",
      "school",
      "school partner",
      "partner school",
      "student",
      "standard",
      "n/a",
      "na",
      "unassigned",
    ]);
    const extractProgramTokens = (v) => {
      if (!v) return [];
      if (typeof v === "string") {
        return v
          .split(/[,•|]/)
          .flatMap((part) => {
            const raw = part.trim().toLowerCase();
            const norm = normalizeProgramText(part);
            return raw && norm && raw !== norm ? [raw, norm] : norm ? [norm] : [];
          });
      }
      if (Array.isArray(v)) {
        return v.flatMap(extractProgramTokens);
      }
      if (typeof v === "object") {
        const direct = [
          v.id,
          v.programId,
          v.title,
          v.name,
          v.programName,
          v.subProgramName,
          v.subject,
          v.category,
        ].flatMap((x) => {
          if (!x) return [];
          const raw = String(x).trim().toLowerCase();
          const norm = normalizeProgramText(x);
          return raw && norm && raw !== norm ? [raw, norm] : norm ? [norm] : [];
        });
        const nested = [v.subPrograms, v.children, v.tracks]
          .filter(Array.isArray)
          .flatMap((arr) => arr.flatMap(extractProgramTokens));
        return [...direct, ...nested];
      }
      const raw = String(v).trim().toLowerCase();
      return raw ? [raw] : [];
    };

    const studentProgramKeys = new Set(
      [
        ...(Array.isArray(student.programIds) ? student.programIds : []),
        ...(Array.isArray(student.schoolProgramIds) ? student.schoolProgramIds : []),
        ...(Array.isArray(student.selectedProgramIds) ? student.selectedProgramIds : []),
        ...(Array.isArray(student.assignedProgramIds) ? student.assignedProgramIds : []),
        ...(Array.isArray(student.assignedTrackIds) ? student.assignedTrackIds : []),
        ...(Array.isArray(student.enrolledProgramIds) ? student.enrolledProgramIds : []),
        ...(Array.isArray(student.programTitles) ? student.programTitles : []),
        ...(Array.isArray(student.schoolProgramTitles) ? student.schoolProgramTitles : []),
        ...(Array.isArray(student.enrolledPrograms) ? student.enrolledPrograms : []),
        ...(Array.isArray(student.programs) ? student.programs : []),
        ...(Array.isArray(student.registeredPrograms) ? student.registeredPrograms : []),
        ...(Array.isArray(student.subjects) ? student.subjects : []),
        student.programId,
        student.programTitle,
        student.programName,
        student.subProgramName,
        student.program,
        student.track,
        student.learningTrack,
        student.plan,
      ]
        .flatMap(extractProgramTokens)
        .filter(k => Boolean(k) && !GENERIC_PROGRAM_PLACEHOLDERS.has(k))
    );

    const matchesProgramId =
      workProgramIds.length > 0 && workProgramIds.some(pid => studentProgramKeys.has(pid));
    const matchesProgramTitle =
      workProgramTitles.length > 0 &&
      workProgramTitles.some(pt => {
        if (studentProgramKeys.has(pt)) return true;
        for (const sk of studentProgramKeys) {
          if (sk.length >= 4 && (sk.includes(pt) || pt.includes(sk))) return true;
        }
        return false;
      });

    const isBroadRootProgramTarget = [
      ...workProgramIds,
      ...workProgramTitles,
      normalizeProgramText(workItem.programId),
      normalizeProgramText(workItem.programTitle || workItem.programName),
      normalizeProgramText(workItem.subProgramName || workItem.subProgram),
    ].some(
      k =>
        k === "root-technology-programme" ||
        k === "root-technology-program" ||
        k === "root-music-programme" ||
        k === "root-music-program" ||
        k === "root-creative-design" ||
        k === "root-academic-excellence" ||
        k === "technology program" ||
        k === "smart techies program" ||
        k === "music program" ||
        k === "digital arts program" ||
        k === "academic program"
    );

    const workFamilies = new Set(
      [
        ...workProgramIds,
        ...workProgramTitles,
        workItem.programTitle,
        workItem.programName,
        workItem.subProgramName,
        workItem.subject,
        workItem.program,
      ]
        .map(classifyProgramDomainFamily)
        .filter(Boolean)
    );
    const studentFamilies = new Set(
      Array.from(studentProgramKeys)
        .map(classifyProgramDomainFamily)
        .filter(Boolean)
    );
    const matchesDomainFamily =
      workFamilies.size > 0 &&
      studentFamilies.size > 0 &&
      Array.from(workFamilies).some(wf => studentFamilies.has(wf));
    const hasConflictingDomain =
      workFamilies.size > 0 &&
      studentFamilies.size > 0 &&
      !Array.from(workFamilies).some(wf => studentFamilies.has(wf));

    if (
      !matchesProgramId &&
      !matchesProgramTitle &&
      !(matchedPartnerSchool && studentProgramKeys.size === 0) &&
      !(
        matchedPartnerSchool &&
        isBroadRootProgramTarget &&
        matchesDomainFamily &&
        !hasConflictingDomain
      )
    ) {
      return false;
    }
  }

  return true;
}

// ============================================================================
// BULK STUDENT ONBOARDING PARSER & VALIDATOR
// ============================================================================

export function parseBulkStudentText(rawText, defaultProgramme = "Digital Literacy") {
  const lines = String(rawText ?? "")
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const delimiter = line.includes("|") ? "|" : line.includes("\t") ? "\t" : ",";
    const cols = line.split(delimiter).map(c => c.trim().replace(/^["']|["']$/g, ""));

    // Skip header row
    const firstLower = (cols[0] || "").toLowerCase();
    const secondLower = (cols[1] || "").toLowerCase();
    if (
      i === 0 &&
      (firstLower === "full name" || firstLower === "fullname" || firstLower === "student name" || firstLower === "name") &&
      (secondLower.includes("class") || secondLower.includes("grade"))
    ) {
      continue;
    }

    const fullName = String(cols[0] || "").replace(/\s+/g, " ").trim();
    const rawClass = String(cols[1] || "").trim();
    const programme = String(cols[2] || defaultProgramme || "Digital Literacy").trim();
    const col3 = String(cols[3] || "").trim();
    const col4 = String(cols[4] || "").trim();
    const col5 = String(cols[5] || "").trim();

    let email = "";
    let username = "";
    let accessCode = "";

    for (const c of [col3, col4, col5]) {
      if (!c) continue;
      if (/^https?:\/\//i.test(c) || c.startsWith("/portal")) continue;
      if (c.includes("@")) {
        if (!email) email = c.toLowerCase();
      } else if (/^JBS-[A-Z0-9]+$/i.test(c) || (username && !accessCode && /^[A-Z0-9-]{4,24}$/i.test(c))) {
        accessCode = c.toUpperCase();
      } else if (!username) {
        username = c.toLowerCase().replace(/\s+/g, "_");
      } else if (!accessCode) {
        accessCode = c.toUpperCase();
      }
    }

    const canonicalClass = rawClass ? normalizeClassName(rawClass, "") : "";
    const validClass = Boolean(rawClass && CANONICAL_CLASS_ORDER.has(canonicalClass));

    rows.push({
      rowNumber: i + 1,
      fullName,
      rawClass,
      canonicalClass: validClass ? canonicalClass : "",
      className: validClass ? canonicalClass : rawClass,
      isValidClass: validClass,
      programme: programme || defaultProgramme,
      programName: programme || defaultProgramme,
      email,
      username,
      accessCode,
    });
  }
  return rows;
}

export function validateBulkStudentRows(rows = [], existingStudentsOrOpts = []) {
  const existingKeys = new Set();
  const existingEmails = new Set();
  const existingUsernames = new Set();

  const existingStudentsList = Array.isArray(existingStudentsOrOpts)
    ? existingStudentsOrOpts
    : Array.isArray(existingStudentsOrOpts?.existingStudents)
    ? existingStudentsOrOpts.existingStudents
    : [];

  if (existingStudentsOrOpts && !Array.isArray(existingStudentsOrOpts)) {
    const extraUsernames = existingStudentsOrOpts.existingUsernames || [];
    for (const u of extraUsernames) {
      if (u) existingUsernames.add(String(u).trim().toLowerCase());
    }
    const extraEmails = existingStudentsOrOpts.existingEmails || [];
    for (const e of extraEmails) {
      if (e) existingEmails.add(String(e).trim().toLowerCase());
    }
  }

  for (const s of existingStudentsList) {
    const nameNorm = String(s?.fullName || s?.name || "").trim().toLowerCase().replace(/\s+/g, " ");
    const classNorm = normalizeClassName(s?.className || s?.grade || s?.class || "", "").toLowerCase();
    if (nameNorm && classNorm) {
      existingKeys.add(`${nameNorm}::${classNorm}`);
    }
    const emailNorm = String(s?.email || "").trim().toLowerCase();
    if (emailNorm) existingEmails.add(emailNorm);
    const userNorm = String(s?.username || s?.loginIdentifier || "").trim().toLowerCase();
    if (userNorm) existingUsernames.add(userNorm);
  }

  const batchKeys = new Set();
  const batchEmails = new Set();
  const batchUsernames = new Set();

  const validatedRows = rows.map((row, idx) => {
    const errors = [];
    const fullName = String(row?.fullName || "").replace(/\s+/g, " ").trim();
    const rawClass = String(row?.rawClass ?? row?.canonicalClass ?? row?.className ?? "").trim();
    const canonicalClass = rawClass ? normalizeClassName(rawClass, "") : "";
    const isValidClass = Boolean(rawClass && CANONICAL_CLASS_ORDER.has(canonicalClass));
    const programme = String(row?.programme || row?.programName || "Digital Literacy").trim();
    const email = String(row?.email || "").trim().toLowerCase();
    const fallbackUsername = fullName
      ? fullName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
      : "";
    const username = String(row?.username || fallbackUsername).trim().toLowerCase();
    const accessCode = String(row?.accessCode || "").trim().toUpperCase();

    if (!fullName || fullName.length < 2) {
      errors.push("Full name is required (at least 2 characters).");
    }
    if (!rawClass) {
      errors.push("Class/Grade is required.");
    } else if (!isValidClass) {
      errors.push(`Unrecognised class "${rawClass}". Use Early Years or Grade 1–12.`);
    }
    if (!programme) {
      errors.push("Programme is required.");
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Invalid email format "${email}".`);
    }

    const nameKey = `${fullName.toLowerCase()}::${canonicalClass.toLowerCase()}`;
    let status = "READY";

    if (errors.length > 0) {
      status = "INVALID";
    } else if (
      existingKeys.has(nameKey) ||
      (email && existingEmails.has(email)) ||
      (username && existingUsernames.has(username))
    ) {
      status = "DUPLICATE_EXISTING";
      errors.push("Student already exists in this school roster.");
    } else if (
      batchKeys.has(nameKey) ||
      (email && batchEmails.has(email)) ||
      (username && batchUsernames.has(username))
    ) {
      status = "DUPLICATE_IN_BATCH";
      errors.push("Duplicate student entry within this import batch.");
    } else {
      batchKeys.add(nameKey);
      if (email) batchEmails.add(email);
      if (username) batchUsernames.add(username);
    }

    const isReady = status === "READY";
    return {
      rowNumber: row?.rowNumber ?? idx + 1,
      fullName,
      rawClass,
      canonicalClass: isValidClass ? canonicalClass : "",
      className: isValidClass ? canonicalClass : rawClass,
      isValidClass,
      programme,
      programName: programme,
      email,
      username,
      accessCode,
      status,
      errors,
      isValid: isReady,
      valid: isReady,
    };
  });

  const validCount = validatedRows.filter(r => r.valid).length;
  const invalidCount = validatedRows.length - validCount;
  Object.defineProperties(validatedRows, {
    rows: { value: validatedRows, enumerable: false },
    validCount: { value: validCount, enumerable: false },
    invalidCount: { value: invalidCount, enumerable: false },
  });
  return validatedRows;
}

// ============================================================================
// SESSION-AWARE ATTENDANCE IDENTITY
// ============================================================================

export function buildAttendanceRecordKey({ studentId, dateKey, date, scheduleId } = {}) {
  const cleanStudentId = String(studentId || "").trim();
  const rawDate = String(dateKey || date || "").trim();
  const cleanDate = rawDate ? rawDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const cleanScheduleId = String(scheduleId || "").trim();

  if (!cleanStudentId) {
    return "";
  }
  if (cleanScheduleId) {
    return `${cleanScheduleId}__${cleanStudentId}__${cleanDate}`;
  }
  return `legacy__${cleanStudentId}__${cleanDate}`;
}

// ============================================================================
// AGREEMENTS CENTRE: PROPOSALS, COMMUNICATIONS & CONTRACTS
// ============================================================================

export const AGREEMENT_CATEGORIES = ["PROPOSAL", "COMMUNICATION", "CONTRACT"];

export const AGREEMENT_STATUSES = [
  "DRAFT",
  "SHARED",
  "UNDER_DISCUSSION",
  "REVISION_REQUESTED",
  "AGREED",
  "SIGNED",
  "DECLINED",
  "ACTIVE",
  "EXPIRED",
  "SUPERSEDED",
  "ARCHIVED",
];

export function createAgreementVersionSnapshot(agreement = {}, actor = {}) {
  const existingVersions = Array.isArray(agreement.versions) ? agreement.versions : [];
  const nextVersionNumber = Number(agreement.versionNumber) || existingVersions.length + 1;
  const nowIso = agreement.createdAt || new Date().toISOString();
  const contentHtml = String(agreement.contentHtml || agreement.content || "").trim();

  return {
    versionNumber: nextVersionNumber,
    immutable: true,
    title: String(agreement.title || "").trim(),
    category: AGREEMENT_CATEGORIES.includes(String(agreement.category || "").toUpperCase())
      ? String(agreement.category).toUpperCase()
      : "PROPOSAL",
    status: AGREEMENT_STATUSES.includes(String(agreement.status || "").toUpperCase())
      ? String(agreement.status).toUpperCase()
      : "DRAFT",
    contentHtml,
    content: contentHtml,
    effectiveDate: String(agreement.effectiveDate || "").trim(),
    expiryDate: String(agreement.expiryDate || "").trim(),
    attachmentUrl: String(agreement.attachmentUrl || "").trim(),
    summary: String(agreement.versionSummary || agreement.summary || `Version ${nextVersionNumber}`).trim(),
    createdAt: nowIso,
    createdBy: String(actor.uid || agreement.updatedBy || agreement.createdBy || "").trim(),
    createdByName: String(actor.name || agreement.updatedByName || "Administrator").trim(),
  };
}

export function canAccessAgreement(agreementOrOpts = {}, actorArg = {}) {
  let agreement = agreementOrOpts;
  let actor = actorArg;

  if (
    agreementOrOpts &&
    typeof agreementOrOpts === "object" &&
    "agreement" in agreementOrOpts &&
    agreementOrOpts.agreement
  ) {
    agreement = agreementOrOpts.agreement;
    actor = {
      uid: agreementOrOpts.uid,
      role: agreementOrOpts.role,
      schoolId: agreementOrOpts.schoolId,
    };
  }

  if (!agreement || !actor) return false;
  const role = String(actor.role || "").trim().toUpperCase();
  if (isPlatformAdminRole(role)) return true;

  const status = String(agreement.status || "").trim().toUpperCase();
  if (status === "DRAFT" || status === "ARCHIVED") {
    return false;
  }

  const recipientType = String(agreement.recipientType || "").trim().toUpperCase();
  const recipientId = String(agreement.recipientId || "").trim();
  const recipientSchoolId = String(agreement.recipientSchoolId || agreement.schoolId || "").trim();
  const actorUid = String(actor.uid || "").trim();
  const actorSchoolId = String(actor.schoolId || "").trim();

  if (isSchoolAdminRole(role)) {
    if (recipientType === "SCHOOL") {
      return Boolean(
        (recipientSchoolId && actorSchoolId && recipientSchoolId === actorSchoolId) ||
          (recipientId && actorUid && recipientId === actorUid) ||
          (recipientId && actorSchoolId && recipientId === actorSchoolId)
      );
    }
    return false;
  }

  if (isTutorRole(role) || role === "MNO_TUTOR") {
    if (recipientType === "TUTOR" || recipientType === "STAFF") {
      return Boolean(recipientId && actorUid && recipientId === actorUid);
    }
    return false;
  }

  if (role === "PARENT") {
    if (recipientType === "PARENT") {
      return Boolean(recipientId && actorUid && recipientId === actorUid);
    }
    return false;
  }

  if (role === "STUDENT" || role === "INDIVIDUAL_STUDENT" || role === "INDIVIDUALSTUDENT") {
    if (recipientType === "STUDENT") {
      return Boolean(recipientId && actorUid && recipientId === actorUid);
    }
    return false;
  }

  return false;
}

// ============================================================================
// ASSESSMENT RESULT RELEASE & PRINTING AUTHORIZATION
// ============================================================================

export function shouldAutoReleaseAttemptResult(exam = {}, grading = {}) {
  if (!exam || typeof exam !== "object") return false;
  if (exam.isUngradedActivity === true) return false;
  const gradingMode = String(exam.gradingMode || "automatic").trim().toLowerCase();
  const releasePolicy = String(exam.releaseGradesPolicy || "immediate").trim().toLowerCase();
  if (gradingMode === "manual" || releasePolicy === "manual") return false;
  if (grading && grading.autoGraded === false) return false;
  const questions = Array.isArray(exam.questions) ? exam.questions : [];
  const hasManualQuestion = questions.some((q) =>
    ["essay", "long_answer", "practical_task", "link_submission", "file_submission"].includes(
      String(q?.type || "").toLowerCase()
    )
  );
  if (hasManualQuestion) return false;
  return true;
}

export function isAttemptResultReleased(attempt = {}, exam = {}) {
  if (!attempt || typeof attempt !== "object") return false;
  if (attempt.releasedAt || attempt.resultReleased === true) return true;

  const status = String(attempt.status || "").toLowerCase();
  if (!["submitted", "expired", "graded"].includes(status)) return false;

  const autoReleaseAt = attempt.autoReleaseAt || exam?.autoReleaseAt || exam?.autoReleaseDate;
  if (autoReleaseAt) {
    const relTime = new Date(autoReleaseAt).getTime();
    if (!isNaN(relTime) && Date.now() >= relTime) return true;
  }
  if (attempt.autoRelease === true || exam?.autoRelease === true) {
    return true;
  }
  // If exam context is provided and configured for automatic grading + immediate release,
  // auto-graded attempts are immediately released to the student without waiting for manual release.
  if (
    exam &&
    typeof exam === "object" &&
    Object.keys(exam).length > 0 &&
    shouldAutoReleaseAttemptResult(exam, { autoGraded: attempt.autoGraded })
  ) {
    return true;
  }
  return false;
}

export function canViewOrPrintAttemptResult(attempt = {}, callerRole = "", exam = {}) {
  if (!attempt || typeof attempt !== "object") return false;
  const status = String(attempt.status || "").trim().toLowerCase();
  if (!["submitted", "expired", "graded"].includes(status)) {
    return false;
  }
  const role = String(callerRole || "").trim().toUpperCase();
  if (canAuthorOrMutateExam(role)) {
    return true;
  }
  return isAttemptResultReleased(attempt, exam);
}

// ============================================================================
// ASSESSMENT TYPE LABELS (RULE A UMBRELLA vs RULE B SPECIFIC WORK TYPES)
// ============================================================================

const WORK_TYPE_LABEL_MAP = {
  ASSIGNMENT: {
    code: "ASSIGNMENT",
    workType: "ASSIGNMENT",
    singular: "Assignment",
    plural: "Assignments",
    lowerSingular: "assignment",
    lowerPlural: "assignments",
    articleSingular: "an assignment",
    startLabel: "Start Assignment",
    startCta: "Start Assignment",
    resumeLabel: "Resume Assignment",
    resumeCta: "Resume Assignment",
    submitLabel: "Submit Assignment",
    submitCta: "Submit Assignment",
    unlockAndStartCta: "Unlock & Start Assignment",
    publishCta: "Publish Assignment",
    reportTitle: "Official Assignment Performance Report",
  },
  ACTIVITY: {
    code: "ACTIVITY",
    workType: "ACTIVITY",
    singular: "Activity",
    plural: "Activities",
    lowerSingular: "activity",
    lowerPlural: "activities",
    articleSingular: "an activity",
    startLabel: "Start Activity",
    startCta: "Start Activity",
    resumeLabel: "Resume Activity",
    resumeCta: "Resume Activity",
    submitLabel: "Submit Activity",
    submitCta: "Submit Activity",
    unlockAndStartCta: "Unlock & Start Activity",
    publishCta: "Publish Activity",
    reportTitle: "Official Activity Performance Report",
  },
  TEST: {
    code: "TEST",
    workType: "TEST",
    singular: "Test",
    plural: "Tests",
    lowerSingular: "test",
    lowerPlural: "tests",
    articleSingular: "a test",
    startLabel: "Start Test",
    startCta: "Start Test",
    resumeLabel: "Resume Test",
    resumeCta: "Resume Test",
    submitLabel: "Submit Test",
    submitCta: "Submit Test",
    unlockAndStartCta: "Unlock & Start Test",
    publishCta: "Publish Test",
    reportTitle: "Official Test Performance Report",
  },
  EXAMINATION: {
    code: "EXAMINATION",
    workType: "EXAMINATION",
    singular: "Examination",
    plural: "Examinations",
    lowerSingular: "examination",
    lowerPlural: "examinations",
    articleSingular: "an examination",
    startLabel: "Start Examination",
    startCta: "Start Examination",
    resumeLabel: "Resume Examination",
    resumeCta: "Resume Examination",
    submitLabel: "Submit Examination",
    submitCta: "Submit Examination",
    unlockAndStartCta: "Unlock & Start Examination",
    publishCta: "Publish Examination",
    reportTitle: "Official Examination Performance Report",
  },
};

export function getWorkTypeLabels(input = null, fallbackObj = null) {
  const sourceObj =
    input && typeof input === "object" ? input : fallbackObj && typeof fallbackObj === "object" ? fallbackObj : null;
  const rawType =
    input && typeof input === "string"
      ? input
      : sourceObj?.workType || sourceObj?.examWorkType || sourceObj?.type || "";
  const normalized = normalizeWorkType(rawType, sourceObj);
  return WORK_TYPE_LABEL_MAP[normalized] || WORK_TYPE_LABEL_MAP.EXAMINATION;
}

export function classifyStudentEnrolment(studentRecord = {}, options = {}) {
  const s = studentRecord && typeof studentRecord === "object" ? studentRecord : {};
  const rawType = String(s.studentType || "").trim().toLowerCase();
  const rawCategory = String(s.assignmentCategory || "").trim().toLowerCase();
  const rawSource = String(s.source || s.docSource || "").trim().toLowerCase();
  const rawSchoolId = String(s.schoolId || s.school_id || "").trim();
  const rawSchoolIdLower = rawSchoolId.toLowerCase();
  const rawSchoolName = String(s.schoolName || s.school || s.institutionName || "").trim();
  const rawSchoolNameLower = rawSchoolName.toLowerCase();

  const nonSchoolTokens = new Set([
    "",
    "private",
    "private mentorship",
    "private learner",
    "private learners",
    "private student",
    "independent",
    "personal",
    "individual",
    "parent",
    "none",
    "null",
    "undefined",
    "jaystarbliss dynamic innovations",
    "jaystarbliss studios",
  ]);

  const hasValidSchoolId = Boolean(rawSchoolId && !nonSchoolTokens.has(rawSchoolIdLower));
  const hasValidSchoolName = Boolean(rawSchoolName && !nonSchoolTokens.has(rawSchoolNameLower));
  const isBulkSchoolSource = rawSource.includes("school");

  if (
    rawType === "school" ||
    rawCategory === "school" ||
    hasValidSchoolId ||
    hasValidSchoolName ||
    isBulkSchoolSource
  ) {
    return {
      category: "school",
      isSchool: true,
      isPrivate: false,
      privateSubType: null,
      privateLabel: "",
    };
  }

  const parentId = String(s.parentId || s.parentUid || s.parent_id || "").trim();
  const parentEmail = String(s.parentEmail || s.guardianEmail || "").trim().toLowerCase();
  const parentName = String(s.parentName || s.guardianName || "").trim();
  const knownParentIds = options?.knownParentIds instanceof Set ? options.knownParentIds : null;
  const knownParentEmails = options?.knownParentEmails instanceof Set ? options.knownParentEmails : null;
  const knownParentChildIds = options?.knownParentChildIds instanceof Set ? options.knownParentChildIds : null;
  const docId = String(s.id || s.studentDocId || s.studentId || "").trim();

  const isParentLinked =
    rawType === "parent" ||
    Boolean(parentId) ||
    Boolean(parentEmail) ||
    Boolean(parentName) ||
    Boolean(s.enrollmentRequestId) ||
    rawSource.includes("parent") ||
    Boolean(docId && knownParentChildIds && knownParentChildIds.has(docId)) ||
    Boolean(parentId && knownParentIds && knownParentIds.has(parentId)) ||
    Boolean(parentEmail && knownParentEmails && knownParentEmails.has(parentEmail));

  if (isParentLinked) {
    return {
      category: "private_parent",
      isSchool: false,
      isPrivate: true,
      privateSubType: "parent",
      privateLabel: "Parent-Enrolled Private",
    };
  }

  const email = String(s.email || s.studentEmail || "").trim().toLowerCase();
  const isSyntheticSchoolEmail = email.endsWith("@jbs-portal.local") && !rawSource.includes("admin") && !rawType;
  const deliveryType = String(s.deliveryType || s.billingModel || s.teachingMode || "").trim().toUpperCase();
  const hasAssignedTutor = Boolean(
    s.tutorId ||
      s.assignedTutorId ||
      s.staffId ||
      s.assignedStaffId ||
      s.instructorId ||
      (Array.isArray(s.assignedTutors) && s.assignedTutors.length > 0)
  );
  const hasExplicitProgram = Boolean(
    (Array.isArray(s.selectedProgramIds) && s.selectedProgramIds.length > 0) ||
      (Array.isArray(s.assignedProgramIds) && s.assignedProgramIds.length > 0) ||
      s.programId ||
      s.plan ||
      s.track
  );

  const isIndividualPrivate =
    !isSyntheticSchoolEmail &&
    (["personal", "individual", "independent", "private"].includes(rawType) ||
      rawCategory === "private" ||
      s.isPrivate === true ||
      rawSchoolIdLower === "private" ||
      rawSource === "individualstudents" ||
      rawSource === "admin_onboarding" ||
      Boolean(deliveryType) ||
      hasAssignedTutor ||
      (Boolean(email) && !email.endsWith("@jbs-portal.local")) ||
      hasExplicitProgram);

  if (isIndividualPrivate) {
    return {
      category: "private_individual",
      isSchool: false,
      isPrivate: true,
      privateSubType: "individual",
      privateLabel: "Individual Private",
    };
  }

  return {
    category: "unclassified",
    isSchool: false,
    isPrivate: false,
    privateSubType: null,
    privateLabel: "",
  };
}

export function isAttemptOverdueForExpiry(attempt = {}, exam = {}, nowMs = Date.now()) {
  if (!attempt || String(attempt.status || "").trim().toLowerCase() !== "in_progress") {
    return false;
  }

  // 1. If the attempt has an explicit countdown deadlineAt, ONLY expire when that timer elapses.
  // Never expire an active timed attempt early due to dueDate or availableUntil timezone/date-only parsing.
  if (attempt.deadlineAt) {
    const attemptDeadlineMs =
      typeof attempt.deadlineAt?.toDate === "function"
        ? attempt.deadlineAt.toDate().getTime()
        : typeof attempt.deadlineAt?.toMillis === "function"
        ? attempt.deadlineAt.toMillis()
        : new Date(attempt.deadlineAt).getTime();
    if (Number.isFinite(attemptDeadlineMs) && attemptDeadlineMs > 0) {
      return nowMs >= attemptDeadlineMs;
    }
  }

  // 2. If the parent exam is configured with a time limit (hasTimeLimit or durationMinutes > 0),
  // compute the countdown from startedAt if available; otherwise do not prematurely expire.
  const examHasTimeLimit =
    exam?.hasTimeLimit !== undefined
      ? Boolean(exam.hasTimeLimit)
      : exam?.durationMinutes !== null &&
        exam?.durationMinutes !== undefined &&
        Number(exam?.durationMinutes) > 0;
  if (examHasTimeLimit) {
    const durationMin = Math.max(1, Number(exam?.durationMinutes) || 30);
    const startedMs =
      typeof attempt.startedAt?.toDate === "function"
        ? attempt.startedAt.toDate().getTime()
        : typeof attempt.startedAt?.toMillis === "function"
        ? attempt.startedAt.toMillis()
        : attempt.startedAt
        ? new Date(attempt.startedAt).getTime()
        : NaN;
    if (Number.isFinite(startedMs) && startedMs > 0) {
      return nowMs >= startedMs + durationMin * 60 * 1000;
    }
    return false;
  }

  // 3. For untimed assessments (no countdown timer), check availableUntil / dueDate,
  // treating date-only YYYY-MM-DD (or midnight T00:00) strings as the end of that calendar day (23:59:59.999 local).
  const rawClosing =
    exam?.availableUntil ||
    exam?.dueDate ||
    attempt?.availableUntil ||
    attempt?.dueDate ||
    null;

  if (rawClosing) {
    const rawStr = typeof rawClosing === "string" ? rawClosing.trim() : "";
    let closingDeadlineMs = NaN;

    if (typeof rawClosing?.toDate === "function") {
      closingDeadlineMs = rawClosing.toDate().getTime();
    } else if (typeof rawClosing?.toMillis === "function") {
      closingDeadlineMs = rawClosing.toMillis();
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawStr)) {
      const [y, m, d] = rawStr.split("-").map(Number);
      closingDeadlineMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
    } else if (/^\d{4}-\d{2}-\d{2}T00:00(:00(\.000)?)?$/.test(rawStr)) {
      const [y, m, d] = rawStr.slice(0, 10).split("-").map(Number);
      closingDeadlineMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
    } else {
      closingDeadlineMs = new Date(rawClosing).getTime();
    }

    if (Number.isFinite(closingDeadlineMs) && closingDeadlineMs > 0) {
      // If the student started the attempt after the old closing date (e.g. tutor reopened it)
      // or within the last 2 minutes, do not immediately auto-expire on open.
      const startedMs =
        typeof attempt.startedAt?.toDate === "function"
          ? attempt.startedAt.toDate().getTime()
          : typeof attempt.startedAt?.toMillis === "function"
          ? attempt.startedAt.toMillis()
          : attempt.startedAt
          ? new Date(attempt.startedAt).getTime()
          : NaN;
      if (Number.isFinite(startedMs) && (startedMs >= closingDeadlineMs || nowMs - startedMs < 120000)) {
        return false;
      }
      if (isExamPastEffectiveDeadline(exam, nowMs) && nowMs > closingDeadlineMs) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Determines whether an assessment has passed its effective closing deadline (`availableUntil` or `dueDate`),
 * accounting for manual reopening (`manuallyReopenedAt`).
 * When an administrator or authorized tutor manually reopens/activates a closed assessment whose original
 * `availableUntil` or `dueDate` was in the past, the manual reopen supersedes that past deadline without
 * erasing the original metadata fields.
 */
export function isExamPastEffectiveDeadline(exam = {}, nowMs = Date.now()) {
  if (!exam || typeof exam !== "object") return false;

  const parseTimestampMs = (rawVal, treatDateOnlyAsEndOfDay = false) => {
    if (!rawVal) return NaN;
    if (typeof rawVal?.toDate === "function") return rawVal.toDate().getTime();
    if (typeof rawVal?.toMillis === "function") return rawVal.toMillis();
    if (rawVal instanceof Date) return rawVal.getTime();
    const str = typeof rawVal === "string" ? rawVal.trim() : "";
    if (!str) return NaN;
    if (treatDateOnlyAsEndOfDay) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        const [y, m, d] = str.split("-").map(Number);
        return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
      if (/^\d{4}-\d{2}-\d{2}T00:00(:00(\.000)?)?$/.test(str)) {
        const [y, m, d] = str.slice(0, 10).split("-").map(Number);
        return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
    }
    return new Date(str).getTime();
  };

  const reopenedMs = parseTimestampMs(exam.manuallyReopenedAt, false);
  const openedMs = parseTimestampMs(exam.manuallyOpenedAt, false);
  const createdMs = parseTimestampMs(exam.createdAt, false);
  const publishedMs = parseTimestampMs(exam.publishedAt, false);
  const effectiveManualOpenMs = Math.max(
    Number.isFinite(reopenedMs) ? reopenedMs : -Infinity,
    Number.isFinite(openedMs) ? openedMs : -Infinity
  );
  const effectiveOriginMs = Math.max(
    effectiveManualOpenMs,
    Number.isFinite(publishedMs) ? publishedMs : -Infinity,
    Number.isFinite(createdMs) ? createdMs : -Infinity
  );

  if (exam.availableUntil) {
    const untilMs = parseTimestampMs(exam.availableUntil, false);
    if (Number.isFinite(untilMs) && untilMs > 0) {
      const supersededByReopen =
        (Number.isFinite(effectiveManualOpenMs) && effectiveManualOpenMs >= untilMs) ||
        (Number.isFinite(effectiveOriginMs) && effectiveOriginMs > 0 && untilMs < effectiveOriginMs);
      if (!supersededByReopen && nowMs >= untilMs) {
        return true;
      }
    }
  }

  if (exam.dueDate) {
    const dueMs = parseTimestampMs(exam.dueDate, true);
    if (Number.isFinite(dueMs) && dueMs > 0) {
      const supersededByReopen =
        (Number.isFinite(effectiveManualOpenMs) && effectiveManualOpenMs >= dueMs) ||
        (Number.isFinite(effectiveOriginMs) && effectiveOriginMs > 0 && dueMs < effectiveOriginMs);
      if (!supersededByReopen && nowMs > dueMs) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Resolves the single canonical status ("draft" | "scheduled" | "active" | "completed" | "archived")
 * for any examination or work item across Tutor, Admin, School, Parent, and Student views.
 *
 * Key guarantees:
 * 1. Explicit "draft" assessments resolve to "draft" (unless they already have recorded student submissions)
 *    and are strictly hidden from all student-facing views.
 * 2. Legacy/past external-link CBT assessments ("EXTERNAL_LINK") that lack a status field or were created
 *    in past sessions without an active reopen override or future closing date resolve to "completed".
 * 3. Any assessment past its effective deadline (accounting for manual reopening) resolves to "completed".
 */
export function resolveCanonicalExamStatus(exam = {}, nowMs = Date.now()) {
  if (!exam || typeof exam !== "object") return "draft";

  const parseTsMs = (rawVal, treatDateOnlyAsEndOfDay = false) => {
    if (!rawVal) return NaN;
    if (typeof rawVal?.toDate === "function") return rawVal.toDate().getTime();
    if (typeof rawVal?.toMillis === "function") return rawVal.toMillis();
    if (rawVal instanceof Date) return rawVal.getTime();
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) return rawVal;
    if (typeof rawVal?.seconds === "number") return rawVal.seconds * 1000;
    const str = typeof rawVal === "string" ? rawVal.trim() : "";
    if (!str) return NaN;
    if (treatDateOnlyAsEndOfDay) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        const [y, m, d] = str.split("-").map(Number);
        return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
      if (/^\d{4}-\d{2}-\d{2}T00:00(:00(\.000)?)?$/.test(str)) {
        const [y, m, d] = str.slice(0, 10).split("-").map(Number);
        return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
      }
    }
    return new Date(str).getTime();
  };

  const rawStatus = String(exam.status || "").trim().toLowerCase();
  if (rawStatus === "archived" || exam.isArchived === true) {
    return "archived";
  }

  const closedMs = parseTsMs(exam.manuallyClosedAt, false);
  const reopenedMs = parseTsMs(exam.manuallyReopenedAt, false);
  const openedMs = parseTsMs(exam.manuallyOpenedAt, false);
  const createdMs = parseTsMs(exam.createdAt, false);
  const publishedMs = parseTsMs(exam.publishedAt, false);
  const latestManualOpenMs = Math.max(
    Number.isFinite(reopenedMs) ? reopenedMs : -Infinity,
    Number.isFinite(openedMs) ? openedMs : -Infinity
  );
  const latestOpenOrCreateMs = Math.max(
    latestManualOpenMs,
    Number.isFinite(publishedMs) ? publishedMs : -Infinity,
    Number.isFinite(createdMs) ? createdMs : -Infinity
  );
  const isManuallyClosed =
    Number.isFinite(closedMs) &&
    closedMs > 0 &&
    (!Number.isFinite(latestOpenOrCreateMs) || closedMs >= latestOpenOrCreateMs);

  const isAccidentalUnclosedCompletion =
    (rawStatus === "completed" || rawStatus === "closed") &&
    !isManuallyClosed &&
    exam.closureReason !== "manual" &&
    !exam.autoClosedAt &&
    !isExamPastEffectiveDeadline(exam, nowMs) &&
    (exam.closureReason === null ||
      (Number.isFinite(latestManualOpenMs) && latestManualOpenMs > 0));

  if (
    !isAccidentalUnclosedCompletion &&
    (rawStatus === "completed" || rawStatus === "closed" || (isManuallyClosed && rawStatus !== "draft"))
  ) {
    return "completed";
  }

  const isExternal =
    normalizeDeliveryMode(exam.deliveryMode, exam) === "EXTERNAL_LINK" ||
    Boolean(
      String(exam.externalUrl || exam.url || exam.link || "").trim() &&
        (!Array.isArray(exam.questions) || exam.questions.length === 0)
    );

  const attemptCount = Number(exam.attemptCount ?? exam.submissionCount ?? 0) || 0;

  if (rawStatus === "draft" || exam.isDraft === true) {
    if (isExternal && attemptCount > 0) {
      return "completed";
    }
    return "draft";
  }

  if (isExamPastEffectiveDeadline(exam, nowMs)) {
    return "completed";
  }

  // Legacy external-link CBT assessments without an explicit status field were conducted via external forms
  // and previously defaulted to "draft" in Tutor views and "active" in Student views. Mark them "completed".
  if (isExternal) {
    if (!rawStatus) {
      return "completed";
    }
    const untilMs = parseTsMs(exam.availableUntil, false);
    const dueMs = parseTsMs(exam.dueDate, true);
    const hasFutureDeadline =
      (Number.isFinite(untilMs) && untilMs > nowMs) ||
      (Number.isFinite(dueMs) && dueMs >= nowMs);
    const hasManualReopen =
      Number.isFinite(latestManualOpenMs) &&
      latestManualOpenMs > 0 &&
      (!Number.isFinite(closedMs) || latestManualOpenMs > closedMs);

    if (!hasFutureDeadline && !hasManualReopen) {
      const createdMs = parseTsMs(exam.availableFrom || exam.publishedAt || exam.createdAt || exam.updatedAt, false);
      const ONE_DAY_MS = 24 * 60 * 60 * 1000;
      if (Number.isFinite(createdMs) && createdMs > 0 && nowMs - createdMs > ONE_DAY_MS) {
        return "completed";
      }
    }
  }

  const fromMs = parseTsMs(exam.availableFrom, false);
  if (rawStatus === "scheduled") {
    if (Number.isFinite(fromMs) && fromMs > 0 && nowMs >= fromMs) {
      return "active";
    }
    return "scheduled";
  }

  if (rawStatus === "active" || rawStatus === "published") {
    const hasManualOpenOrReopen = Number.isFinite(latestManualOpenMs) && latestManualOpenMs > 0;
    if (Number.isFinite(fromMs) && fromMs > nowMs && !hasManualOpenOrReopen) {
      return "scheduled";
    }
    return "active";
  }

  // Fallback when status is missing on a native assessment:
  // If questions is explicitly an empty array on a native exam document (and not a task-only assignment), treat as draft.
  const isTaskOrSubmission =
    exam.isTaskOnlyAssignment === true ||
    Boolean(String(exam.submissionFormat || "").trim());
  if (Array.isArray(exam.questions) && exam.questions.length === 0 && !isTaskOrSubmission && !isExternal) {
    return "draft";
  }

  return "active";
}

const EXAM_COLLECTION_PRECEDENCE = {
  exams: 1,
  schoolExams: 2,
  jdiExams: 3,
};

/**
 * Merges duplicate assessment records across `exams`, `schoolExams`, and `jdiExams` so that
 * `jdiExams` is always the authoritative source of truth and stale `schoolExams`/`exams` copies
 * can never overwrite `jdiExams` status (e.g., turning a draft or completed exam back into active).
 */
export function mergeExamRecordByPrecedence(
  existing = null,
  incoming = null,
  incomingSource = "jdiExams",
  nowMs = Date.now()
) {
  if (!incoming || typeof incoming !== "object") return existing;
  const incomingRank = EXAM_COLLECTION_PRECEDENCE[incomingSource] || 2;

  if (!existing || typeof existing !== "object") {
    const mergedSingle = {
      ...incoming,
      _sourceCollection: incomingSource,
    };
    mergedSingle.status = resolveCanonicalExamStatus(mergedSingle, nowMs);
    return mergedSingle;
  }

  const existingSource = existing._sourceCollection || "schoolExams";
  const existingRank = EXAM_COLLECTION_PRECEDENCE[existingSource] || 2;

  const primary = incomingRank >= existingRank ? incoming : existing;
  const secondary = incomingRank >= existingRank ? existing : incoming;
  const winningSource = incomingRank >= existingRank ? incomingSource : existingSource;

  // Preserve questions array from whichever document carries full questions (since schoolExams often strips questions)
  const primaryQuestions = Array.isArray(primary.questions) ? primary.questions : [];
  const secondaryQuestions = Array.isArray(secondary.questions) ? secondary.questions : [];
  const questions = primaryQuestions.length > 0 ? primaryQuestions : secondaryQuestions;

  // Preserve rich assessmentLayout from whichever record carries sections, instructions, or comprehension passages
  const primaryLayout = primary.assessmentLayout && typeof primary.assessmentLayout === "object" ? primary.assessmentLayout : null;
  const secondaryLayout = secondary.assessmentLayout && typeof secondary.assessmentLayout === "object" ? secondary.assessmentLayout : null;
  const effectiveAssessmentLayout =
    hasRichAssessmentLayout(primaryLayout)
      ? primaryLayout
      : hasRichAssessmentLayout(secondaryLayout)
      ? secondaryLayout
      : primaryLayout || secondaryLayout || null;

  // If either record explicitly marks the exam as draft or archived in jdiExams (or if primary has a status),
  // use primary's status; never let a missing status in one collection override an explicit status in another.
  const primaryRawStatus = String(primary.status || "").trim().toLowerCase();
  const secondaryRawStatus = String(secondary.status || "").trim().toLowerCase();
  const effectiveRawStatus =
    primaryRawStatus ||
    secondaryRawStatus ||
    "";

  const combined = {
    ...secondary,
    ...primary,
    ...(questions.length > 0 ? { questions } : {}),
    ...(effectiveAssessmentLayout ? { assessmentLayout: effectiveAssessmentLayout } : {}),
    ...(effectiveRawStatus ? { status: effectiveRawStatus } : {}),
    _sourceCollection: winningSource,
  };

  combined.status = resolveCanonicalExamStatus(combined, nowMs);
  return combined;
}

/* ============================================================================
 * ASSESSMENT LAYOUT v1, COMPREHENSION GROUPS, GROUP-AWARE RANDOMIZATION & PAUSE
 * ============================================================================ */

const VALID_CONTENT_BLOCK_TYPES = new Set(["instruction", "text"]);
const MAX_LAYOUT_SECTIONS = 50;
const MAX_LAYOUT_ITEMS_PER_SECTION = 250;
const MAX_CONTENT_TITLE_LEN = 300;
const MAX_CONTENT_BODY_LEN = 20000;
const MAX_COMPREHENSION_BODY_LEN = 30000;

export function hasRichAssessmentLayout(layout) {
  if (!layout || typeof layout !== "object" || !Array.isArray(layout.sections)) {
    return false;
  }
  if (layout.sections.length > 1) return true;
  for (const sec of layout.sections) {
    if (!sec || typeof sec !== "object") continue;
    const secTitle = String(sec.title || "").trim();
    const secDesc = String(sec.description || "").trim();
    if ((secTitle && secTitle.toLowerCase() !== "section 1") || secDesc) {
      return true;
    }
    const items = Array.isArray(sec.items) ? sec.items : [];
    for (const item of items) {
      if (item && (item.kind === "content" || item.kind === "comprehension")) {
        return true;
      }
    }
  }
  return false;
}

function extractQuestionOrderFromLayout(layout) {
  const ordered = [];
  if (!layout || !Array.isArray(layout.sections)) return ordered;
  for (const sec of layout.sections) {
    for (const item of sec?.items || []) {
      if (item?.kind === "question" && item.questionId) {
        ordered.push(String(item.questionId));
      } else if (item?.kind === "comprehension" && Array.isArray(item.questionIds)) {
        for (const qId of item.questionIds) {
          if (qId) ordered.push(String(qId));
        }
      }
    }
  }
  return ordered;
}

function applyQuestionOrderingToLayout(baseLayout, orderedIds = [], questionOrderByGroup = null) {
  if (!baseLayout || !Array.isArray(baseLayout.sections)) return baseLayout;
  const orderIndexMap = new Map();
  if (Array.isArray(orderedIds)) {
    orderedIds.forEach((id, idx) => {
      const k = String(id || "").trim();
      if (k && !orderIndexMap.has(k)) orderIndexMap.set(k, idx);
    });
  }
  if (orderIndexMap.size === 0 && (!questionOrderByGroup || typeof questionOrderByGroup !== "object")) {
    return baseLayout;
  }

  const sortQuestionIdsByOrder = (ids) => {
    if (orderIndexMap.size === 0) return [...ids];
    return [...ids].sort((a, b) => {
      const ia = orderIndexMap.has(String(a)) ? orderIndexMap.get(String(a)) : Number.MAX_SAFE_INTEGER;
      const ib = orderIndexMap.has(String(b)) ? orderIndexMap.get(String(b)) : Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  };

  return {
    version: 1,
    sections: baseLayout.sections.map((sec) => {
      const outItems = [];
      let standaloneRun = [];
      const flushStandalone = () => {
        if (standaloneRun.length === 0) return;
        if (standaloneRun.length > 1 && orderIndexMap.size > 0) {
          standaloneRun.sort((a, b) => {
            const ia = orderIndexMap.has(String(a.questionId))
              ? orderIndexMap.get(String(a.questionId))
              : Number.MAX_SAFE_INTEGER;
            const ib = orderIndexMap.has(String(b.questionId))
              ? orderIndexMap.get(String(b.questionId))
              : Number.MAX_SAFE_INTEGER;
            return ia - ib;
          });
        }
        for (const item of standaloneRun) {
          outItems.push({ ...item });
        }
        standaloneRun = [];
      };

      for (const item of sec.items || []) {
        if (item.kind === "question") {
          standaloneRun.push(item);
        } else {
          flushStandalone();
          if (item.kind === "comprehension") {
            const groupOrder =
              questionOrderByGroup &&
              typeof questionOrderByGroup === "object" &&
              Array.isArray(questionOrderByGroup[item.id])
                ? questionOrderByGroup[item.id]
                : null;
            let nextChildIds = Array.isArray(item.questionIds) ? [...item.questionIds] : [];
            if (groupOrder && groupOrder.length > 0) {
              const groupMap = new Map();
              groupOrder.forEach((id, idx) => groupMap.set(String(id), idx));
              nextChildIds.sort((a, b) => {
                const ia = groupMap.has(String(a)) ? groupMap.get(String(a)) : Number.MAX_SAFE_INTEGER;
                const ib = groupMap.has(String(b)) ? groupMap.get(String(b)) : Number.MAX_SAFE_INTEGER;
                return ia - ib;
              });
            } else {
              nextChildIds = sortQuestionIdsByOrder(nextChildIds);
            }
            outItems.push({
              ...item,
              questionIds: nextChildIds,
            });
          } else {
            outItems.push({ ...item });
          }
        }
      }
      flushStandalone();

      return {
        ...sec,
        items: outItems,
      };
    }),
  };
}

function sanitizeStableLayoutId(raw, fallbackPrefix, index) {
  const s = String(raw || "").trim().slice(0, 80);
  if (s && /^[a-zA-Z0-9_-]+$/.test(s)) return s;
  return `${fallbackPrefix}_${index + 1}`;
}

/**
 * Synthesizes a backward-compatible default v1 AssessmentLayout in memory
 * for legacy assessments that only stored a flat `questions[]` array.
 */
export function buildDefaultAssessmentLayout(questions = []) {
  const list = Array.isArray(questions) ? questions : [];
  return {
    version: 1,
    sections: [
      {
        id: "sec_1",
        title: "",
        items: list
          .filter((q) => q && typeof q === "object" && String(q.id || "").trim())
          .map((q, idx) => ({
            id: `item_${sanitizeStableLayoutId(q.id, "q", idx)}`,
            kind: "question",
            questionId: String(q.id).trim(),
          })),
      },
    ],
  };
}

/**
 * Validates and normalizes an AssessmentLayout v1 document against the flat `questions[]` array.
 * - Passages, content/instruction blocks, and sections NEVER hold marks or count as questions.
 * - Rejects unknown block kinds, unsupported content block types, unknown question references
 *   (unless `options.dropUnknownQuestions` is true for legacy partial updates), and duplicate
 *   question references across groups or sections.
 * - Ensures every answerable question in `questions[]` appears exactly once.
 */
export function normalizeAssessmentLayout(rawLayout, questions = [], options = {}) {
  if (!rawLayout || typeof rawLayout !== "object" || Array.isArray(rawLayout)) {
    return { error: "Assessment layout must be a valid object." };
  }

  const version = rawLayout.version === undefined ? 1 : Number(rawLayout.version);
  if (version !== 1) {
    return { error: `Unsupported assessmentLayout version: ${String(rawLayout.version)}.` };
  }

  if (!Array.isArray(rawLayout.sections)) {
    return { error: "Assessment layout must include a sections array." };
  }
  if (rawLayout.sections.length > MAX_LAYOUT_SECTIONS) {
    return { error: `An assessment cannot exceed ${MAX_LAYOUT_SECTIONS} sections.` };
  }

  const questionList = Array.isArray(questions) ? questions : [];
  const validQuestionIds = new Set(
    questionList
      .filter((q) => q && typeof q === "object" && String(q.id || "").trim())
      .map((q) => String(q.id).trim())
  );

  const dropUnknown = Boolean(options.dropUnknownQuestions);
  const seenQuestionIds = new Set();
  const seenSectionIds = new Set();
  const seenItemIds = new Set();
  const normalizedSections = [];

  for (let sIdx = 0; sIdx < rawLayout.sections.length; sIdx += 1) {
    const rawSec = rawLayout.sections[sIdx];
    if (!rawSec || typeof rawSec !== "object" || Array.isArray(rawSec)) {
      return { error: `Section ${sIdx + 1} is invalid.` };
    }

    let secId = sanitizeStableLayoutId(rawSec.id, "sec", sIdx);
    while (seenSectionIds.has(secId)) secId = `${secId}_${sIdx + 1}`;
    seenSectionIds.add(secId);

    const title = String(rawSec.title || "").trim().slice(0, MAX_CONTENT_TITLE_LEN);
    const description = String(rawSec.description || "").trim().slice(0, 4000);
    const rawItems = Array.isArray(rawSec.items) ? rawSec.items : [];
    if (rawItems.length > MAX_LAYOUT_ITEMS_PER_SECTION) {
      return {
        error: `Section "${title || `Section ${sIdx + 1}`}" exceeds the maximum item limit (${MAX_LAYOUT_ITEMS_PER_SECTION}).`,
      };
    }

    const normalizedItems = [];
    for (let iIdx = 0; iIdx < rawItems.length; iIdx += 1) {
      const rawItem = rawItems[iIdx];
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        return { error: `Section ${sIdx + 1}, item ${iIdx + 1} is invalid.` };
      }

      const kind = String(rawItem.kind || "").trim().toLowerCase();
      let itemId = sanitizeStableLayoutId(rawItem.id, "item", sIdx * 1000 + iIdx);
      while (seenItemIds.has(itemId)) itemId = `${itemId}_${iIdx + 1}`;
      seenItemIds.add(itemId);

      if (kind === "question") {
        const qId = String(rawItem.questionId || "").trim();
        if (!qId || !validQuestionIds.has(qId)) {
          if (dropUnknown) continue;
          return {
            error: `Assessment layout references unknown question ID "${qId || "(empty)"}".`,
          };
        }
        if (seenQuestionIds.has(qId)) {
          return {
            error: `Assessment layout references question "${qId}" more than once.`,
          };
        }
        seenQuestionIds.add(qId);
        normalizedItems.push({
          id: itemId,
          kind: "question",
          questionId: qId,
        });
      } else if (kind === "content") {
        const blockType = String(rawItem.blockType || "text").trim().toLowerCase();
        if (!VALID_CONTENT_BLOCK_TYPES.has(blockType)) {
          return {
            error: `Unsupported content block type "${String(rawItem.blockType || "")}".`,
          };
        }
        const blockTitle = String(rawItem.title || "").trim().slice(0, MAX_CONTENT_TITLE_LEN);
        const rawBody = String(rawItem.body ?? "");
        if (rawBody.length > MAX_CONTENT_BODY_LEN) {
          return {
            error: `Text / instruction block "${blockTitle || itemId}" exceeds the maximum length (${MAX_CONTENT_BODY_LEN} characters).`,
          };
        }
        normalizedItems.push({
          id: itemId,
          kind: "content",
          blockType,
          ...(blockTitle ? { title: blockTitle } : {}),
          body: rawBody,
        });
      } else if (kind === "comprehension") {
        const compTitle = String(rawItem.title || "").trim().slice(0, MAX_CONTENT_TITLE_LEN);
        const rawBody = String(rawItem.body ?? "");
        if (rawBody.length > MAX_COMPREHENSION_BODY_LEN) {
          return {
            error: `Comprehension passage "${compTitle || itemId}" exceeds the maximum length (${MAX_COMPREHENSION_BODY_LEN} characters).`,
          };
        }
        if (rawItem.questionIds !== undefined && !Array.isArray(rawItem.questionIds)) {
          return {
            error: `Comprehension passage "${compTitle || itemId}" must provide a questionIds array.`,
          };
        }
        const rawChildIds = Array.isArray(rawItem.questionIds) ? rawItem.questionIds : [];
        const childIds = [];
        for (const rawChildId of rawChildIds) {
          const qId = String(rawChildId || "").trim();
          if (!qId || !validQuestionIds.has(qId)) {
            if (dropUnknown) continue;
            return {
              error: `Comprehension passage "${compTitle || itemId}" references unknown question ID "${qId || "(empty)"}".`,
            };
          }
          if (seenQuestionIds.has(qId)) {
            return {
              error: `Question "${qId}" is referenced more than once across assessment sections or comprehension groups.`,
            };
          }
          seenQuestionIds.add(qId);
          childIds.push(qId);
        }
        normalizedItems.push({
          id: itemId,
          kind: "comprehension",
          ...(compTitle ? { title: compTitle } : {}),
          body: rawBody,
          questionIds: childIds,
        });
      } else {
        return { error: `Unsupported assessment layout item kind "${String(rawItem.kind || "")}".` };
      }
    }

    normalizedSections.push({
      id: secId,
      title,
      ...(description ? { description } : {}),
      items: normalizedItems,
    });
  }

  // Ensure every answerable question appears exactly once (append any newly added/unplaced question cleanly)
  const missingQuestionIds = [];
  for (const q of questionList) {
    const qId = String(q?.id || "").trim();
    if (qId && !seenQuestionIds.has(qId)) {
      missingQuestionIds.push(qId);
      seenQuestionIds.add(qId);
    }
  }
  if (missingQuestionIds.length > 0) {
    if (normalizedSections.length === 0) {
      normalizedSections.push({ id: "sec_1", title: "", items: [] });
    }
    const targetSection = normalizedSections[normalizedSections.length - 1];
    missingQuestionIds.forEach((qId, idx) => {
      let fallbackItemId = `item_${sanitizeStableLayoutId(qId, "q", idx)}`;
      while (seenItemIds.has(fallbackItemId)) fallbackItemId = `${fallbackItemId}_${idx + 1}`;
      seenItemIds.add(fallbackItemId);
      targetSection.items.push({
        id: fallbackItemId,
        kind: "question",
        questionId: qId,
      });
    });
  }

  if (normalizedSections.length === 0) {
    normalizedSections.push({ id: "sec_1", title: "", items: [] });
  }

  return {
    layout: {
      version: 1,
      sections: normalizedSections,
    },
  };
}

/**
 * Resolves the effective AssessmentLayout for any exam or attempt,
 * falling back cleanly to a single default section for legacy assessments.
 * If both an attempt snapshot (`assessmentLayoutSnapshot`) and the live exam's
 * `assessmentLayout` are provided, preserves the attempt's question order while
 * ensuring any rich sections, instruction/text blocks, or comprehension passages
 * authored on `assessmentLayout` are never lost behind a bare snapshot.
 */
export function resolveAssessmentLayout(examOrAttempt, questions = []) {
  const qList = Array.isArray(questions)
    ? questions
    : Array.isArray(examOrAttempt?.questions)
    ? examOrAttempt.questions
    : [];

  const rawSnapshot =
    examOrAttempt?.assessmentLayoutSnapshot &&
    typeof examOrAttempt.assessmentLayoutSnapshot === "object"
      ? examOrAttempt.assessmentLayoutSnapshot
      : null;
  const rawLive =
    examOrAttempt?.assessmentLayout &&
    typeof examOrAttempt.assessmentLayout === "object"
      ? examOrAttempt.assessmentLayout
      : null;

  let snapshotLayout = null;
  if (rawSnapshot) {
    const normSnap = normalizeAssessmentLayout(rawSnapshot, qList, {
      dropUnknownQuestions: true,
    });
    if (!normSnap.error && normSnap.layout) {
      snapshotLayout = normSnap.layout;
    }
  }

  let liveLayout = null;
  if (rawLive) {
    const normLive = normalizeAssessmentLayout(rawLive, qList, {
      dropUnknownQuestions: true,
    });
    if (!normLive.error && normLive.layout) {
      liveLayout = normLive.layout;
    }
  }

  if (liveLayout && snapshotLayout) {
    if (hasRichAssessmentLayout(liveLayout)) {
      const orderedIds =
        Array.isArray(examOrAttempt?.questionOrder) && examOrAttempt.questionOrder.length > 0
          ? examOrAttempt.questionOrder
          : extractQuestionOrderFromLayout(snapshotLayout);
      return applyQuestionOrderingToLayout(
        liveLayout,
        orderedIds,
        examOrAttempt?.questionOrderByGroup || null
      );
    }
    return snapshotLayout;
  }

  if (snapshotLayout) {
    return snapshotLayout;
  }

  if (liveLayout) {
    if (
      Array.isArray(examOrAttempt?.questionOrder) &&
      examOrAttempt.questionOrder.length > 0
    ) {
      return applyQuestionOrderingToLayout(
        liveLayout,
        examOrAttempt.questionOrder,
        examOrAttempt?.questionOrderByGroup || null
      );
    }
    return liveLayout;
  }

  return buildDefaultAssessmentLayout(qList);
}

/**
 * Deterministic-ready Fisher-Yates shuffle returning a new array without mutating input.
 */
export function shuffleArrayWithRng(items, rng = Math.random) {
  const arr = Array.isArray(items) ? [...items] : [];
  const nextRand = typeof rng === "function" ? rng : Math.random;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const r = Number(nextRand());
    const clamped = Number.isFinite(r) ? Math.min(0.9999999999, Math.max(0, r)) : Math.random();
    const j = Math.floor(clamped * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Comprehension-aware and section-aware attempt ordering generator.
 * - Preserves section order and non-question content block positions.
 * - Keeps every comprehension passage attached to all of its linked child questions.
 * - When `shuffleQuestions` is true:
 *   - Shuffles child questions ONLY within their own comprehension group.
 *   - Shuffles standalone questions ONLY within their contiguous run (never crossing a
 *     content block, comprehension group, or section boundary).
 * - When `shuffleOptions` is true:
 *   - Shuffles objective question options independently using stable option IDs,
 *     never modifying `correctOptionIds`.
 */
export function generateAttemptOrdering(exam = {}, questions = [], rng = Math.random) {
  const qList = Array.isArray(questions)
    ? questions
    : Array.isArray(exam?.questions)
    ? exam.questions
    : [];

  const baseLayout = resolveAssessmentLayout(exam, qList);
  const shouldShuffleQuestions = Boolean(exam?.shuffleQuestions);
  const shouldShuffleOptions = Boolean(exam?.shuffleOptions);

  const questionOrder = [];
  const questionOrderByGroup = {};
  const snapshotSections = [];

  for (const sec of baseLayout.sections) {
    const outItems = [];
    let standaloneRun = [];

    const flushStandaloneRun = () => {
      if (standaloneRun.length === 0) return;
      const orderedRun =
        shouldShuffleQuestions && standaloneRun.length > 1
          ? shuffleArrayWithRng(standaloneRun, rng)
          : standaloneRun;
      for (const item of orderedRun) {
        outItems.push({ ...item });
        questionOrder.push(item.questionId);
      }
      standaloneRun = [];
    };

    for (const item of sec.items) {
      if (item.kind === "question") {
        standaloneRun.push(item);
      } else {
        flushStandaloneRun();
        if (item.kind === "comprehension") {
          const orderedChildIds =
            shouldShuffleQuestions && item.questionIds.length > 1
              ? shuffleArrayWithRng(item.questionIds, rng)
              : [...item.questionIds];
          questionOrderByGroup[item.id] = orderedChildIds;
          outItems.push({
            ...item,
            questionIds: orderedChildIds,
          });
          for (const qId of orderedChildIds) {
            questionOrder.push(qId);
          }
        } else {
          // Non-question content/instruction block stays anchored at its exact authored position
          outItems.push({ ...item });
        }
      }
    }
    flushStandaloneRun();

    snapshotSections.push({
      id: sec.id,
      title: sec.title || "",
      ...(sec.description ? { description: sec.description } : {}),
      items: outItems,
    });
  }

  const optionOrderMap = {};
  if (shouldShuffleOptions) {
    for (const q of qList) {
      if (
        q &&
        (q.type === "single_choice" || q.type === "multiple_choice" || q.type === "dropdown") &&
        Array.isArray(q.options) &&
        q.options.length > 1
      ) {
        optionOrderMap[q.id] = shuffleArrayWithRng(
          q.options.map((o) => o.id),
          rng
        );
      }
    }
  }

  return {
    questionOrder,
    optionOrderMap,
    assessmentLayoutSnapshot: {
      version: 1,
      sections: snapshotSections,
    },
    questionOrderByGroup,
  };
}

/**
 * Builds a fast lookup mapping each questionId to its enclosing section,
 * linked comprehension passage (if any), and any preceding/active/trailing content/instruction blocks.
 * Used by Focused ("One at a time") viewing mode so passages and instruction blocks stay visible alongside questions.
 */
export function buildQuestionContextMap(layout) {
  const map = {};
  if (!layout || !Array.isArray(layout.sections)) return map;

  const dedupeBlocks = (blocks) => {
    const seen = new Set();
    const out = [];
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      const key = String(b.id || "");
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      out.push(b);
    }
    return out;
  };

  layout.sections.forEach((sec, sectionIndex) => {
    let pendingContent = [];
    let sectionLeadingContent = [];
    let currentRunContent = [];
    let seenAnyQuestionInSection = false;
    const sectionQuestionIds = [];
    const unlinkedComprehensions = [];

    for (const item of sec.items || []) {
      if (item.kind === "content") {
        pendingContent.push(item);
        if (!seenAnyQuestionInSection) {
          sectionLeadingContent.push(item);
        }
      } else if (item.kind === "question") {
        seenAnyQuestionInSection = true;
        if (pendingContent.length > 0) {
          currentRunContent = [...pendingContent];
        }
        const activeBlocks = dedupeBlocks([
          ...sectionLeadingContent,
          ...currentRunContent,
          ...pendingContent,
        ]);
        map[item.questionId] = {
          section: sec,
          sectionIndex,
          comprehension: null,
          comprehensionQuestionIndex: -1,
          comprehensionQuestionTotal: 0,
          precedingContentBlocks: pendingContent,
          trailingContentBlocks: [],
          activeContentBlocks: activeBlocks,
        };
        sectionQuestionIds.push(item.questionId);
        pendingContent = [];
      } else if (item.kind === "comprehension") {
        const childIds = Array.isArray(item.questionIds) ? item.questionIds : [];
        if (childIds.length === 0) {
          if (String(item.title || "").trim() || String(item.body || "").trim()) {
            unlinkedComprehensions.push(item);
          }
          continue;
        }
        seenAnyQuestionInSection = true;
        if (pendingContent.length > 0) {
          currentRunContent = [...pendingContent];
        }
        const groupContent = [...pendingContent];
        childIds.forEach((qId, idx) => {
          const activeBlocks = dedupeBlocks([
            ...sectionLeadingContent,
            ...currentRunContent,
            ...groupContent,
          ]);
          map[qId] = {
            section: sec,
            sectionIndex,
            comprehension: item,
            comprehensionQuestionIndex: idx,
            comprehensionQuestionTotal: childIds.length,
            precedingContentBlocks: idx === 0 ? pendingContent : [],
            trailingContentBlocks: [],
            activeContentBlocks: activeBlocks,
          };
          sectionQuestionIds.push(qId);
        });
        pendingContent = [];
      }
    }

    // If any content blocks were placed after the last question in this section
    // (e.g., tutor clicked "+" on the last question to add instructions), attach them
    // to the last question in the section (and include in activeContentBlocks for the section)
    if (pendingContent.length > 0 && sectionQuestionIds.length > 0) {
      const lastQId = sectionQuestionIds[sectionQuestionIds.length - 1];
      if (map[lastQId]) {
        map[lastQId].trailingContentBlocks = [...pendingContent];
        map[lastQId].activeContentBlocks = dedupeBlocks([
          ...(map[lastQId].activeContentBlocks || []),
          ...pendingContent,
        ]);
      }
      if (sectionLeadingContent.length === 0) {
        for (const qId of sectionQuestionIds) {
          if (map[qId]) {
            map[qId].activeContentBlocks = dedupeBlocks([
              ...(map[qId].activeContentBlocks || []),
              ...pendingContent,
            ]);
          }
        }
      }
    }

    // If the tutor added a comprehension passage in this section without nested child questions
    // (leaving the questions as standalone items in the section), attach the passage to standalone questions
    if (unlinkedComprehensions.length > 0 && sectionQuestionIds.length > 0) {
      const primaryPassage = unlinkedComprehensions[0];
      for (const qId of sectionQuestionIds) {
        if (map[qId] && !map[qId].comprehension) {
          map[qId].comprehension = primaryPassage;
          map[qId].comprehensionQuestionIndex = 0;
          map[qId].comprehensionQuestionTotal = sectionQuestionIds.length;
        }
      }
    }
  });

  return map;
}

/**
 * Pause/Exit policy by academic work type:
 * - ASSIGNMENT and ACTIVITY: Students MAY save & pause / exit and return later.
 * - TEST and EXAMINATION: NEVER pausable; timer continues server-side across reloads.
 */
export function canPauseAssessmentWorkType(workType) {
  const normalized = normalizeWorkType(workType);
  return normalized === "ASSIGNMENT" || normalized === "ACTIVITY";
}

