import React, { useState, useEffect, useCallback } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  doc,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { normalizeProgramRecord } from '../../lib/programHierarchy';
import { recalculateHierarchyMetadata } from '../../components/admin/programs-preview/hierarchyUtils';
import type {
  PreviewProgramRecord,
  PreviewProposalRecord,
} from '../../components/admin/programs-preview/types';
import { ProgramsCoursesPreviewPage } from './ProgramsCoursesPreviewPage';
import { LearningOperationsWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import { AdminAiKnowledgePanel } from '../../components/admin/AdminAiKnowledgePanel';
import {
  fetchAllProgramInternalStaffMap,
  isCorruptedLegacyProgramSlug,
  PROGRAM_INTERNAL_STAFF_COLLECTION,
  saveProgramInternalStaff,
  slugifyCleanProgramTitle,
  splitPublicProgramPayload,
} from '../../lib/programInternalStaff';

function toPreviewProgramRecord(id: string, raw: Record<string, any>): PreviewProgramRecord {
  const base = normalizeProgramRecord(id, raw);
  const deliveryUpper = (raw.deliveryFormat || base.deliveryMode || 'ONLINE')
    .toString()
    .toUpperCase();
  const deliveryFormat: 'ONLINE' | 'PHYSICAL' | 'HYBRID' = deliveryUpper.includes(
    'PHYSICAL'
  )
    ? 'PHYSICAL'
    : deliveryUpper.includes('HYBRID')
    ? 'HYBRID'
    : 'ONLINE';

  const audienceUpper = (raw.targetAudience || 'B2C').toString().toUpperCase();
  const targetAudience: 'B2C' | 'B2B_SCHOOLS' | 'CORPORATE' =
    audienceUpper === 'B2B_SCHOOLS'
      ? 'B2B_SCHOOLS'
      : audienceUpper === 'CORPORATE'
      ? 'CORPORATE'
      : 'B2C';

  return {
    ...base,
    id,
    deliveryFormat,
    targetAudience,
    featuredImage: raw.featuredImage || base.featuredImage || '',
    archivedAt: raw.archivedAt || null,
    archiveReason: raw.archiveReason || '',
    previousStatusBeforeArchive:
      raw.previousStatusBeforeArchive ||
      (base.status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED'),
    unassignedReasonType: raw.unassignedReasonType,
    unassignedReasonDetail: raw.unassignedReasonDetail,
    suggestedParentId: raw.suggestedParentId || null,
    suggestedParentNote: raw.suggestedParentNote || '',
  };
}

function toPreviewProposalRecord(
  id: string,
  raw: Record<string, any>
): PreviewProposalRecord {
  return {
    id,
    title: raw.title || 'Untitled Proposal',
    slug: raw.slug || id,
    description: raw.description || '',
    categoryId: raw.categoryId || 'DIGITAL_AND_TECHNOLOGY',
    parentProgramId: raw.parentProgramId || '',
    parentProgramTitle: raw.parentProgramTitle || '',
    parentBreadcrumbPath: raw.parentBreadcrumbPath || '',
    rootProgramId: raw.rootProgramId || null,
    ancestorIds: Array.isArray(raw.ancestorIds) ? raw.ancestorIds : [],
    proposedNodeType: raw.proposedNodeType || 'ENROLLABLE',
    canContainChildren: Boolean(raw.canContainChildren),
    isEnrollable: raw.isEnrollable !== false,
    isRequired: Boolean(raw.isRequired),
    curriculum: Array.isArray(raw.curriculum) ? raw.curriculum : [],
    learningObjectives: Array.isArray(raw.learningObjectives)
      ? raw.learningObjectives
      : [],
    prerequisiteProgramIds: Array.isArray(raw.prerequisiteProgramIds)
      ? raw.prerequisiteProgramIds
      : [],
    deliveryFormat: raw.deliveryFormat || 'ONLINE',
    targetAudience: raw.targetAudience || 'B2C',
    deliveryOptions: Array.isArray(raw.deliveryOptions)
      ? raw.deliveryOptions
      : ['PUBLIC_GROUP', 'PRIVATE_MENTORSHIP'],
    duration: raw.duration || '8 Weeks',
    sessionsPerWeek: Number(raw.sessionsPerWeek) || 2,
    sessionDuration: raw.sessionDuration || '60 mins',
    submittedPublicGroupPrice: Number(raw.submittedPublicGroupPrice || raw.price || 35000),
    submittedPrivateMentorshipPrice: Number(
      raw.submittedPrivateMentorshipPrice || 60000
    ),
    proposedByUid: raw.proposedByUid || raw.tutorUid || '',
    proposedByName: raw.proposedByName || raw.tutorName || 'Tutor',
    proposedByEmail: raw.proposedByEmail || raw.tutorEmail || '',
    tutorUid: raw.tutorUid || raw.proposedByUid || '',
    tutorName: raw.tutorName || raw.proposedByName || 'Tutor',
    tutorEmail: raw.tutorEmail || raw.proposedByEmail || '',
    status: raw.status || 'PENDING',
    submittedAt:
      typeof raw.submittedAt === 'string'
        ? raw.submittedAt
        : typeof raw.createdAt === 'string'
        ? raw.createdAt
        : raw.createdAt?.toDate
        ? raw.createdAt.toDate().toISOString()
        : new Date().toISOString(),
    adminReviewNotes: raw.adminReviewNotes || '',
    reviewedByUid: raw.reviewedByUid,
    reviewedByName: raw.reviewedByName,
    reviewedAt: raw.reviewedAt,
    createdProgramId: raw.createdProgramId,
    reviewHistory: Array.isArray(raw.reviewHistory) ? raw.reviewHistory : [],
  };
}

export const AdminPrograms: React.FC = () => {
  const [livePrograms, setLivePrograms] = useState<PreviewProgramRecord[] | null>(null);
  const [liveProposals, setLiveProposals] = useState<PreviewProposalRecord[] | null>(null);
  const [programsLoading, setProgramsLoading] = useState(true);
  const [proposalsLoading, setProposalsLoading] = useState(true);
  const [programsError, setProgramsError] = useState<string | null>(null);
  const [proposalsError, setProposalsError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    setProgramsLoading(true);
    setProposalsLoading(true);
    setProgramsError(null);
    setProposalsError(null);

    const staffMapPromise = fetchAllProgramInternalStaffMap(db);

    const unsubPrograms = onSnapshot(
      query(collection(db, 'programs'), limit(250)),
      async (snap) => {
        const staffMap = await staffMapPromise;
        const docs = snap.docs.map((d) => {
          const raw = d.data() as Record<string, any>;
          const staff = staffMap.get(d.id);
          const mergedRaw = staff
            ? {
                ...raw,
                tutorAssignments: staff.tutorAssignments,
                assignedTutorIds: staff.assignedTutorIds,
              }
            : raw;
          return toPreviewProgramRecord(d.id, mergedRaw);
        });
        setLivePrograms(recalculateHierarchyMetadata(docs));
        setProgramsError(null);
        setProgramsLoading(false);
      },
      (err) => {
        console.error('Failed to load live programmes from Firestore:', err);
        setLivePrograms([]);
        setProgramsError(
          err?.message || 'Unable to load programmes from Firestore. Please retry.'
        );
        setProgramsLoading(false);
      }
    );

    const unsubProposals = onSnapshot(
      query(collection(db, 'programProposals'), limit(200)),
      (snap) => {
        const docs = snap.docs.map((d) =>
          toPreviewProposalRecord(d.id, d.data() as Record<string, any>)
        );
        setLiveProposals(docs);
        setProposalsError(null);
        setProposalsLoading(false);
      },
      (err) => {
        console.error('Failed to load live tutor proposals from Firestore:', err);
        setLiveProposals([]);
        setProposalsError(
          err?.message || 'Unable to load tutor proposals from Firestore. Please retry.'
        );
        setProposalsLoading(false);
      }
    );

    return () => {
      unsubPrograms();
      unsubProposals();
    };
  }, [retryNonce]);

  const handleRetry = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  const handlePersistProgram = useCallback(async (prog: PreviewProgramRecord) => {
    const safeSlug = isCorruptedLegacyProgramSlug(prog.slug)
      ? slugifyCleanProgramTitle(prog.title, prog.id)
      : prog.slug;
    const rawClean = JSON.parse(
      JSON.stringify({
        ...prog,
        slug: safeSlug,
        hasCodingLab: Boolean(prog.hasCodingLab),
        hasEdclub: Boolean(prog.hasEdclub),
        hasEdClub: Boolean(prog.hasEdclub),
      })
    );
    const { publicPayload, tutorAssignments, assignedTutorIds } =
      splitPublicProgramPayload(rawClean);
    await Promise.all([
      setDoc(doc(db, 'programs', prog.id), publicPayload, { merge: true }),
      saveProgramInternalStaff(db, prog.id, tutorAssignments, assignedTutorIds),
    ]);
  }, []);

  const handlePersistProposal = useCallback(async (prop: PreviewProposalRecord) => {
    const cleanPayload = JSON.parse(JSON.stringify(prop));
    await setDoc(doc(db, 'programProposals', prop.id), cleanPayload, {
      merge: true,
    });
  }, []);

  const handlePersistBatchPrograms = useCallback(
    async (progs: PreviewProgramRecord[]) => {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      progs.slice(0, 200).forEach((p) => {
        const safeSlug = isCorruptedLegacyProgramSlug(p.slug)
          ? slugifyCleanProgramTitle(p.title, p.id)
          : p.slug;
        const clean = JSON.parse(
          JSON.stringify({
            ...p,
            slug: safeSlug,
            hasCodingLab: Boolean(p.hasCodingLab),
            hasEdclub: Boolean(p.hasEdclub),
            hasEdClub: Boolean(p.hasEdclub),
          })
        );
        const { publicPayload, tutorAssignments, assignedTutorIds } =
          splitPublicProgramPayload(clean);
        batch.set(doc(db, 'programs', p.id), publicPayload, { merge: true });
        batch.set(
          doc(db, PROGRAM_INTERNAL_STAFF_COLLECTION, p.id),
          {
            programId: p.id,
            tutorAssignments,
            assignedTutorIds,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      });
      await batch.commit();
    },
    []
  );

  return (
    <div className="space-y-4">
      <LearningOperationsWorkspaceNav />
      <AdminAiKnowledgePanel livePrograms={livePrograms} />
      <ProgramsCoursesPreviewPage
        embeddedInAdminLayout={true}
        externalPrograms={livePrograms}
        externalProposals={liveProposals}
        isLoading={programsLoading || proposalsLoading}
        loadError={programsError || proposalsError}
        onRetryLoad={handleRetry}
        onPersistProgram={handlePersistProgram}
        onPersistProposal={handlePersistProposal}
        onPersistBatchPrograms={handlePersistBatchPrograms}
      />
    </div>
  );
};

export default AdminPrograms;
