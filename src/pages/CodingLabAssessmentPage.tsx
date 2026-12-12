import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Lock,
} from 'lucide-react';
import { auth, db, getAllClientDatabases } from '../lib/firebase';
import { useTheme } from '../contexts/ThemeContext';
import SEO from '../components/ui/SEO';
import CodingLabEditorHost from '../components/coding-lab/CodingLabEditorHost';
import { CodingLabGamePlayer } from '../components/coding-lab/game/CodingLabGamePlayer';
import { CODING_LAB_CONFIG } from '../config/codingLabConfig';
import type {
  CodingLabAssessmentConfig,
  CodingLabSubmissionRecord,
} from '../types/codingLab';
import type {
  CodingLabEngineVersion,
  CodingLabGameAssessmentConfig,
} from '../../api/_lib/coding-lab-game/types';
import { ALL_BUILTIN_CODING_LAB_LEVELS } from '../../api/_lib/coding-lab-game/curriculum';
import { submitGameAssessmentAttempt } from '../services/codingLab/CodingLabGameService';
import { downloadSubmittedCodingLabSb3 } from '../services/codingLab/CodingLabSubmissionService';
import {
  buildAssessmentProjectId,
  loadAssessmentProjectFromFirestore,
} from '../services/codingLab/CodingLabProjectService';
import { evaluatePortalEntitlementFromFirestore } from '../lib/subscriptionEntitlementFallback';

interface LoadedAssessmentAttempt {
  attemptId: string;
  examId: string;
  ownerUid: string;
  learnerName: string;
  schoolId: string;
  tutorId: string;
  status: string;
  title: string;
  subject: string;
  instructions: string;
  maxScore: number;
  durationMinutes: number | null;
  deadlineAt: string | null;
  attemptNumber?: number;
  maxAttempts?: number;
  releaseGradesPolicy?: string;
  engineVersion: CodingLabEngineVersion;
  codingConfig?: CodingLabAssessmentConfig;
  codingLabGameConfig?: CodingLabGameAssessmentConfig;
  score?: number;
  percentage?: number;
  resultReleased?: boolean;
  submittedAt?: string;
}

/**
 * Dedicated Protected Full-Screen Coding Lab Assessment Workspace (`/coding-lab/assessment/:attemptId`).
 * Supports both `game-v2` (3D Blockly assessments with immutable challengeSnapshot) and legacy `scratch-v1`
 * (allowing already-started Scratch attempts to finish and preserving read-only archive review + .sb3 download).
 */
const CodingLabAssessmentPage: React.FC = () => {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const { isDark } = useTheme();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState<LoadedAssessmentAttempt | null>(null);
  const [submittedRecord, setSubmittedRecord] = useState<CodingLabSubmissionRecord | null>(null);
  const [gameSubmittedSummary, setGameSubmittedSummary] = useState<{
    finalScore: number | null;
    maxScore: number;
    percentage: number | null;
    resultReleased: boolean;
    submittedAt: string;
  } | null>(null);
  const [downloadingSb3, setDownloadingSb3] = useState(false);

  useEffect(() => {
    let active = true;

    const loadAttempt = async (uid: string) => {
      if (!attemptId) {
        if (active) {
          setError('Assessment attempt ID is missing.');
          setLoading(false);
        }
        return;
      }

      try {
        const dbs = getAllClientDatabases();
        let attemptData: Record<string, any> | null = null;
        let matchedDb = db;

        for (const dbInst of dbs) {
          const snap = await getDoc(doc(dbInst, 'jdiExamAttempts', attemptId)).catch(() => null);
          if (snap?.exists()) {
            attemptData = snap.data() as Record<string, any>;
            matchedDb = dbInst;
            break;
          }
        }

        if (!attemptData) {
          if (active) {
            setError('We could not find this Coding Lab assessment attempt.');
            setLoading(false);
          }
          return;
        }

        const attemptOwnerUid = String(attemptData.studentUid || attemptData.userId || '').trim();
        if (attemptOwnerUid && attemptOwnerUid !== uid) {
          if (active) {
            setError('You do not have permission to open another learner’s assessment attempt.');
            setLoading(false);
          }
          return;
        }

        const examId = String(attemptData.examId || '').trim();
        if (!examId) {
          if (active) {
            setError('Assessment reference is missing on this attempt.');
            setLoading(false);
          }
          return;
        }

        let examData: Record<string, any> | null = null;
        const primaryExamSnap = await getDoc(doc(matchedDb, 'jdiExams', examId)).catch(() => null);
        if (primaryExamSnap?.exists()) {
          examData = primaryExamSnap.data() as Record<string, any>;
        } else {
          for (const dbInst of dbs) {
            if (dbInst === matchedDb) continue;
            const snap = await getDoc(doc(dbInst, 'jdiExams', examId)).catch(() => null);
            if (snap?.exists()) {
              examData = snap.data() as Record<string, any>;
              break;
            }
          }
        }

        if (!examData) {
          if (active) {
            setError('The parent assessment for this Coding Lab session could not be loaded.');
            setLoading(false);
          }
          return;
        }

        // If this attempt is NOT a Coding Lab assessment, hand back cleanly to native exam route
        if (String(examData.deliveryMode || 'NATIVE').toUpperCase() !== 'CODING_LAB') {
          if (active) {
            navigate(`/portal/student/exams/${encodeURIComponent(attemptId)}`, { replace: true });
          }
          return;
        }

        // Enforce shared Coding Lab access policy for active (in-progress) student assessment attempts
        const attemptStatusLower = String(attemptData.status || 'in_progress').toLowerCase();
        if (attemptStatusLower === 'in_progress') {
          const portalEntitlement = await evaluatePortalEntitlementFromFirestore('student').catch(
            () => null
          );
          const codingLabDecision = portalEntitlement?.effectiveCapabilities?.codingLabAccess;
          const isExplicitlyBlocked =
            codingLabDecision?.source === 'STUDENT_REVOKE_OVERRIDE' ||
            codingLabDecision?.source === 'ACCOUNT_BLOCKED' ||
            Boolean(portalEntitlement?.hasNonPaymentRestriction || portalEntitlement?.isManuallyLocked);
          const hasActiveOverride =
            codingLabDecision?.allowed === true &&
            (codingLabDecision.source === 'STUDENT_GRANT_OVERRIDE' ||
              codingLabDecision.source === 'SCHOOL_OPEN_OVERRIDE');

          if (
            isExplicitlyBlocked ||
            (!hasActiveOverride &&
              portalEntitlement &&
              (portalEntitlement.isLocked ||
                (portalEntitlement.effectiveCapabilities &&
                  !portalEntitlement.effectiveCapabilities.hasCodingLab &&
                  !portalEntitlement.effectiveCapabilities.hasAssessments)))
          ) {
            if (active) {
              setError(
                codingLabDecision?.reason ||
                  portalEntitlement?.message ||
                  'Coding Lab assessment access is currently restricted for your account.'
              );
              setLoading(false);
            }
            return;
          }
        }

        const isGameV2 =
          examData.engineVersion === 'game-v2' ||
          attemptData.engineVersion === 'game-v2' ||
          Boolean(examData.codingLabGameConfig);

        const hasTimeLimit =
          examData.hasTimeLimit !== false &&
          (examData.hasTimeLimit === true ||
            (examData.durationMinutes != null && Number(examData.durationMinutes) > 0));

        const deadlineAt =
          hasTimeLimit && typeof attemptData.deadlineAt === 'string' && attemptData.deadlineAt
            ? attemptData.deadlineAt
            : null;

        if (active) {
          setLoaded({
            attemptId,
            examId,
            ownerUid: uid,
            learnerName: String(
              attemptData.studentName ||
                sessionStorage.getItem('userName') ||
                auth.currentUser?.displayName ||
                'Student'
            ),
            schoolId: String(attemptData.schoolId || examData.schoolId || ''),
            tutorId: String(examData.tutorId || ''),
            status: String(attemptData.status || 'in_progress').toLowerCase(),
            title: String(examData.title || 'Coding Lab Assessment'),
            subject: String(examData.subject || 'Coding Lab'),
            instructions: String(examData.instructions || ''),
            maxScore: Number(examData.maxScore || attemptData.maxScore || 20),
            durationMinutes:
              examData.durationMinutes != null ? Number(examData.durationMinutes) : null,
            deadlineAt,
            attemptNumber:
              attemptData.attemptNumber != null ? Number(attemptData.attemptNumber) : undefined,
            maxAttempts:
              examData.maxAttempts != null ? Number(examData.maxAttempts) : undefined,
            releaseGradesPolicy: examData.releaseGradesPolicy,
            engineVersion: isGameV2 ? 'game-v2' : 'scratch-v1',
            codingConfig: examData.codingLabConfig as CodingLabAssessmentConfig | undefined,
            codingLabGameConfig: examData.codingLabGameConfig as
              | CodingLabGameAssessmentConfig
              | undefined,
            score: attemptData.score != null ? Number(attemptData.score) : undefined,
            percentage:
              attemptData.percentage != null ? Number(attemptData.percentage) : undefined,
            resultReleased: Boolean(attemptData.resultReleased),
            submittedAt:
              typeof attemptData.submittedAt === 'string' ? attemptData.submittedAt : undefined,
          });
          setLoading(false);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not load Coding Lab assessment. Please try again.'
          );
          setLoading(false);
        }
      }
    };

    const unsub = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      const uid = user?.uid || sessionStorage.getItem('userId') || '';
      if (!uid) {
        navigate('/portal', { replace: true });
        return;
      }
      void loadAttempt(uid);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [attemptId, navigate]);

  const handleDownloadBackup = async () => {
    if (!loaded || downloadingSb3 || loaded.engineVersion !== 'scratch-v1') return;
    setDownloadingSb3(true);
    try {
      const projectId = buildAssessmentProjectId(loaded.examId, loaded.attemptId);
      const projectData = await loadAssessmentProjectFromFirestore(projectId);
      if (projectData?.sb3Buffer) {
        downloadSubmittedCodingLabSb3({
          sb3Buffer: projectData.sb3Buffer,
          learnerName: loaded.learnerName,
          assessmentTitle: loaded.title,
        });
      }
    } catch {
      // Non-fatal
    } finally {
      setDownloadingSb3(false);
    }
  };

  if (!CODING_LAB_CONFIG.enabled) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-6 ${
          isDark ? 'bg-[#070D19] text-slate-100' : 'bg-slate-50 text-slate-900'
        }`}
      >
        <div className="max-w-md text-center space-y-3">
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Coding Lab Unavailable
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            Coding Lab is currently disabled by platform configuration.
          </p>
          <button
            type="button"
            onClick={() => navigate('/portal/student/exams')}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold cursor-pointer"
          >
            Back to Assessments
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div
        className={`h-[100dvh] w-full flex flex-col items-center justify-center gap-3 p-6 ${
          isDark ? 'bg-[#070D19] text-slate-200' : 'bg-[#EEF7FF] text-slate-700'
        }`}
      >
        <div
          className={`w-14 h-14 rounded-3xl border-2 shadow-lg flex items-center justify-center ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
          }`}
        >
          <Loader2 size={28} className="animate-spin text-sky-500" />
        </div>
        <div className={`text-sm font-extrabold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
          Preparing Coding Lab Assessment Workspace...
        </div>
      </div>
    );
  }

  if (error || !loaded) {
    return (
      <div
        className={`h-[100dvh] w-full flex items-center justify-center p-6 ${
          isDark ? 'bg-[#070D19]' : 'bg-[#EEF7FF]'
        }`}
      >
        <div
          className={`max-w-md w-full rounded-3xl border-2 p-7 shadow-2xl space-y-4 text-center ${
            isDark
              ? 'bg-slate-900 border-slate-800 text-slate-100'
              : 'bg-white border-sky-100 text-slate-900'
          }`}
        >
          <div
            className={`mx-auto w-14 h-14 rounded-3xl border text-rose-500 flex items-center justify-center ${
              isDark ? 'bg-rose-950/60 border-rose-800' : 'bg-rose-50 border-rose-200'
            }`}
          >
            <AlertCircle size={26} />
          </div>
          <h1 className={`text-xl font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Unable to Open Assessment
          </h1>
          <p className={`text-sm font-medium leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {error || 'Assessment session not found.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/portal/student/exams')}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-sky-600 text-white text-xs sm:text-sm font-extrabold hover:bg-sky-500 shadow-md shadow-sky-600/20 cursor-pointer"
          >
            <ArrowLeft size={15} />
            Return to Assessments
          </button>
        </div>
      </div>
    );
  }

  const isClosed =
    loaded.status !== 'in_progress' || Boolean(submittedRecord) || Boolean(gameSubmittedSummary);

  if (isClosed) {
    const finalScore =
      gameSubmittedSummary?.finalScore ??
      submittedRecord?.finalScore ??
      submittedRecord?.automaticScore ??
      loaded.score;
    const finalPercentage =
      gameSubmittedSummary?.percentage ?? submittedRecord?.percentage ?? loaded.percentage;
    const isReleased = Boolean(
      gameSubmittedSummary?.resultReleased ?? submittedRecord?.resultReleased ?? loaded.resultReleased
    );

    return (
      <div
        className={`min-h-[100dvh] w-full flex items-center justify-center p-4 sm:p-6 ${
          isDark ? 'bg-[#070D19]' : 'bg-[#EEF7FF]'
        }`}
      >
        <SEO
          title={`${loaded.title} | Coding Lab Assessment`}
          description="Your Coding Lab assessment submission has been saved and locked."
        />
        <div
          className={`max-w-lg w-full rounded-3xl border-2 shadow-2xl overflow-hidden ${
            isDark
              ? 'bg-slate-900 border-slate-800 text-slate-100'
              : 'bg-white border-sky-100 text-slate-900'
          }`}
        >
          <div className="h-3 bg-gradient-to-r from-sky-400 via-emerald-400 to-teal-400" />
          <div className="p-6 sm:p-8 space-y-5">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-12 h-12 rounded-2xl border-2 text-emerald-500 flex items-center justify-center shrink-0 shadow-sm ${
                  isDark ? 'bg-emerald-950/60 border-emerald-800' : 'bg-emerald-50 border-emerald-200'
                }`}
              >
                <CheckCircle2 size={24} />
              </div>
              <div>
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold uppercase tracking-wider ${
                    isDark
                      ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  }`}
                >
                  <Lock size={11} />
                  Submitted &amp; Locked
                </div>
                <h1 className={`text-xl sm:text-2xl font-black mt-1.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {loaded.title}
                </h1>
                <p className={`text-xs font-semibold mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {loaded.subject} •{' '}
                  {loaded.engineVersion === 'game-v2' ? '3D Coding Lab' : 'Legacy Scratch Archive'}
                </p>
              </div>
            </div>

            <p className={`text-xs sm:text-sm font-medium leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              Your Coding Lab assessment submission has been verified and locked securely in the LMS.
            </p>

            {isReleased && finalScore !== undefined && finalScore !== null ? (
              <div
                className={`rounded-2xl border p-4 flex items-center justify-between ${
                  isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-sky-50/80 border-sky-100'
                }`}
              >
                <div>
                  <div className={`text-[11px] font-extrabold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Released Score
                  </div>
                  <div className={`text-2xl font-black tabular-nums mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {finalScore} / {loaded.maxScore}
                  </div>
                </div>
                {finalPercentage !== undefined && finalPercentage !== null && (
                  <div className="text-right">
                    <div className={`text-[11px] font-extrabold uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Percentage
                    </div>
                    <div className="text-2xl font-black text-emerald-500 tabular-nums mt-0.5">
                      {Math.round(finalPercentage)}%
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div
                className={`rounded-2xl border p-4 text-xs sm:text-sm font-semibold ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                    : 'bg-sky-50/80 border-sky-100 text-slate-700'
                }`}
              >
                Your submission is locked and awaiting tutor review / result release.
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => navigate(`/portal/student/exams/${encodeURIComponent(loaded.attemptId)}`)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-extrabold shadow-md shadow-emerald-600/20 cursor-pointer"
              >
                <FileText size={14} />
                View Submission Report
              </button>
              {loaded.engineVersion === 'scratch-v1' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  disabled={downloadingSb3}
                  className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                      : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                  }`}
                >
                  {downloadingSb3 ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  Download Legacy .sb3
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/portal/student/exams')}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border text-xs sm:text-sm font-bold cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                }`}
              >
                <ArrowLeft size={14} />
                Back to Assessments
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // New game-v2 3D Blockly Assessment Engine
  if (loaded.engineVersion === 'game-v2') {
    const challengeSnapshot =
      loaded.codingLabGameConfig?.challengeSnapshot ||
      ALL_BUILTIN_CODING_LAB_LEVELS.find((l) => l.id === loaded.codingLabGameConfig?.challengeId) ||
      ALL_BUILTIN_CODING_LAB_LEVELS[0];

    return (
      <div
        className={`h-[100dvh] w-full flex flex-col overflow-hidden ${
          isDark ? 'bg-[#070D19]' : 'bg-[#EEF7FF]'
        }`}
      >
        <SEO
          title={`${loaded.title} | Coding Lab Assessment`}
          description="Dedicated full-screen 3D Coding Lab assessment workspace."
        />
        <CodingLabGamePlayer
          level={{
            ...challengeSnapshot,
            title: loaded.title || challengeSnapshot.title,
            objective: loaded.instructions || challengeSnapshot.objective,
          }}
          mode="assessment"
          initialHero={loaded.codingLabGameConfig?.heroOverride || challengeSnapshot.defaultHero}
          allowHints={Boolean(loaded.codingLabGameConfig?.allowHints)}
          deadlineAt={loaded.deadlineAt}
          attemptBadge={
            loaded.attemptNumber && loaded.maxAttempts
              ? `Attempt ${loaded.attemptNumber}/${loaded.maxAttempts}`
              : 'Assessment'
          }
          accountOwner={{
            name: loaded.learnerName,
            roleLabel: 'Student · Official Assessment',
            onPortal: () => navigate('/portal/student/exams'),
            portalLabel: 'Back to Assessments',
          }}
          backLabel="Back to Assessments"
          onBack={() => navigate('/portal/student/exams')}
          onSubmitOfficialWork={async ({ workspaceJson, compiledAst, heroStyle, reason }) => {
            const resp = await submitGameAssessmentAttempt({
              examId: loaded.examId,
              attemptId: loaded.attemptId,
              workspaceJson,
              compiledAst,
              heroStyle,
              submissionReason: reason,
            });
            setGameSubmittedSummary({
              finalScore: resp.finalScore ?? resp.automaticScore,
              maxScore: resp.maxScore || loaded.maxScore,
              percentage: resp.percentage,
              resultReleased: resp.resultReleased,
              submittedAt: resp.submittedAt,
            });
          }}
        />
      </div>
    );
  }

  // Legacy scratch-v1: Let already-started in-progress Scratch attempts finish under original rules
  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-slate-100">
      <SEO
        title={`${loaded.title} | Legacy Scratch Coding Lab Assessment`}
        description="Finish your in-progress legacy Scratch Coding Lab assessment."
      />
      <CodingLabEditorHost
        mode="assessment"
        fullViewport
        assessmentContext={{
          assessmentId: loaded.examId,
          attemptId: loaded.attemptId,
          ownerUid: loaded.ownerUid,
          learnerName: loaded.learnerName,
          schoolId: loaded.schoolId,
          tutorId: loaded.tutorId,
          title: loaded.title,
          subject: loaded.subject,
          instructions: loaded.instructions,
          maxScore: loaded.maxScore,
          durationMinutes: loaded.durationMinutes,
          deadlineAt: loaded.deadlineAt,
          attemptNumber: loaded.attemptNumber,
          maxAttempts: loaded.maxAttempts,
          releaseGradesPolicy: loaded.releaseGradesPolicy,
          codingConfig: loaded.codingConfig,
        }}
        exitLabel="Back to Assessments"
        onExit={() => navigate('/portal/student/exams')}
        onSubmitted={(submission) => {
          setSubmittedRecord(submission);
          setLoaded((prev) =>
            prev
              ? {
                  ...prev,
                  status: submission.gradingStatus === 'graded' ? 'graded' : 'submitted',
                  score: (submission.finalScore ?? submission.automaticScore) ?? prev.score,
                  percentage: submission.percentage ?? prev.percentage,
                  resultReleased: submission.resultReleased,
                  submittedAt: submission.submittedAt,
                }
              : prev
          );
        }}
      />
    </div>
  );
};

export default CodingLabAssessmentPage;
