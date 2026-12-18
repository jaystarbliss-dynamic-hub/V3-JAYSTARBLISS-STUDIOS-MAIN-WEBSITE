import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Unlink,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import {
  auditAndRepairFamilyLinks,
  cleanupStaleParentArrayRefs,
  fetchLinkableLearnersForAdmin,
  fetchParentsDirectoryForAdmin,
  isLearnerLinkedToParent,
  linkLearnerToParentAccount,
  mergeDuplicateParentDocs,
  resolveFamilyLearnerScope,
  unlinkLearnerFromParentAccount,
  type FamilyLinkRepairReport,
  type FamilyLinkableLearnerWithMeta,
  type FamilyParentOptionWithMeta,
  type FamilyLinkableLearner,
  type FamilyParentOption,
} from '../../lib/familyLinkingService';

type LearnerFilterMode = 'all' | 'unlinked_private' | 'linked_private' | 'school';

export interface AdminFamilyLinkingPanelProps {
  onLinkedChanged?: () => void;
}

/**
 * Full Admin Family Account Linking workspace (embedded inside /admin/parents).
 * Allows admins to connect existing private learners OR school learners to an existing
 * parent account so the parent can monitor activity (including Coding Lab) and manage billing.
 */
export const AdminFamilyLinkingPanel: React.FC<AdminFamilyLinkingPanelProps> = ({
  onLinkedChanged,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [parents, setParents] = useState<FamilyParentOptionWithMeta[]>([]);
  const [learners, setLearners] = useState<FamilyLinkableLearnerWithMeta[]>([]);
  const [selectedParentUid, setSelectedParentUid] = useState<string>('');
  const [parentSearch, setParentSearch] = useState('');
  const [learnerSearch, setLearnerSearch] = useState('');
  const [learnerFilter, setLearnerFilter] = useState<LearnerFilterMode>('unlinked_private');
  const [busyKey, setBusyKey] = useState<string>('');
  const [repairReport, setRepairReport] = useState<FamilyLinkRepairReport | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const [parentList, learnerList] = await Promise.all([
        fetchParentsDirectoryForAdmin(),
        fetchLinkableLearnersForAdmin(),
      ]);
      setParents(parentList);
      setLearners(learnerList);
      setSelectedParentUid((prev) => {
        if (prev && parentList.some((p) => p.uid === prev)) return prev;
        return parentList[0]?.uid || '';
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load family directory.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const selectedParent = useMemo(
    () => parents.find((p) => p.uid === selectedParentUid) || null,
    [parents, selectedParentUid]
  );

  const filteredParents = useMemo(() => {
    const q = parentSearch.trim().toLowerCase();
    if (!q) return parents;
    return parents.filter(
      (p) =>
        String(p.fullName ?? '').toLowerCase().includes(q) ||
        String(p.email ?? '').toLowerCase().includes(q) ||
        String(p.phone ?? '').toLowerCase().includes(q)
    );
  }, [parents, parentSearch]);

  const linkedCountByParentUid = useMemo(() => {
    const map = new Map<string, number>();
    learners.forEach((l) => {
      const pUid = String(l.parentUid || l.parentId || '').trim();
      if (pUid) {
        map.set(pUid, (map.get(pUid) || 0) + 1);
      }
    });
    return map;
  }, [learners]);

  const selectedParentChildren = useMemo(() => {
    if (!selectedParent) return [];
    const targetEmail = selectedParent.email.trim().toLowerCase();
    return learners.filter((l) => {
      const pUid = String(l.parentUid || l.parentId || '').trim();
      const pEmail = String(l.parentEmail || '').trim().toLowerCase();
      return pUid === selectedParent.uid || (Boolean(targetEmail) && pEmail === targetEmail);
    });
  }, [learners, selectedParent]);

  const filteredLearners = useMemo(() => {
    const q = learnerSearch.trim().toLowerCase();
    return learners.filter((l) => {
      const scope = resolveFamilyLearnerScope(l);
      const linked = isLearnerLinkedToParent(l);
      if (learnerFilter === 'unlinked_private' && !(scope === 'PRIVATE' && !linked)) return false;
      if (learnerFilter === 'linked_private' && !(scope === 'PRIVATE' && linked)) return false;
      if (learnerFilter === 'school' && scope !== 'SCHOOL') return false;

      if (!q) return true;
      return (
        String(l.fullName ?? '').toLowerCase().includes(q) ||
        String(l.email ?? '').toLowerCase().includes(q) ||
        String(l.username ?? '').toLowerCase().includes(q) ||
        String(l.schoolName ?? '').toLowerCase().includes(q) ||
        String(l.parentName ?? '').toLowerCase().includes(q)
      );
    });
  }, [learners, learnerFilter, learnerSearch]);

  const counts = useMemo(() => {
    let unlinkedPrivate = 0;
    let linkedPrivate = 0;
    let school = 0;
    learners.forEach((l) => {
      const scope = resolveFamilyLearnerScope(l);
      const linked = isLearnerLinkedToParent(l);
      if (scope === 'SCHOOL') school += 1;
      else if (linked) linkedPrivate += 1;
      else unlinkedPrivate += 1;
    });
    return { all: learners.length, unlinkedPrivate, linkedPrivate, school };
  }, [learners]);

  const handleLink = async (learner: FamilyLinkableLearner) => {
    if (!selectedParent) {
      toast.error('Select a parent account on the left first.');
      return;
    }
    const key = `link:${learner.id}`;
    setBusyKey(key);
    try {
      const res = await linkLearnerToParentAccount({
        learner,
        parent: selectedParent,
        actorUid: auth.currentUser?.uid,
        actorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator',
      });
      toast.success(
        res.learnerScope === 'PRIVATE'
          ? `${learner.fullName} is now linked under ${selectedParent.fullName}. Student billing has been transferred to the parent account.`
          : `${learner.fullName} (School Learner) is now linked to ${selectedParent.fullName} for parent monitoring and programme payments.`
      );
      await loadDirectory();
      onLinkedChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to link learner to parent account.');
    } finally {
      setBusyKey('');
    }
  };

  const handleUnlink = async (learner: FamilyLinkableLearner) => {
    const key = `unlink:${learner.id}`;
    setBusyKey(key);
    try {
      const res = await unlinkLearnerFromParentAccount({
        learner,
        actorUid: auth.currentUser?.uid,
      });
      toast.success(
        res.learnerScope === 'PRIVATE'
          ? `${learner.fullName} has been unlinked and restored to independent private billing.`
          : `${learner.fullName} has been unlinked from the parent account while keeping school enrolment intact.`
      );
      await loadDirectory();
      onLinkedChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unlink learner from parent account.');
    } finally {
      setBusyKey('');
    }
  };

  const handleScanRepair = async (dryRun: boolean) => {
    setBusyKey(dryRun ? 'scan_repair' : 'apply_repair');
    try {
      const report = await auditAndRepairFamilyLinks({
        dryRun,
        actorUid: auth.currentUser?.uid,
        actorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator',
      });
      setRepairReport(report);
      if (dryRun) {
        const totalFindings =
          report.issuesFound +
          report.staleArrayRefs.length +
          report.autoRepairedLinks.length +
          report.duplicateParents.length;
        if (totalFindings === 0) {
          toast.success('All parent-student relationships are clean and verified.');
        } else {
          toast.info(`Audit complete: ${report.staleArrayRefs.length} stale array ref(s), ${report.autoRepairedLinks.length} previously auto-repaired link(s), ${report.duplicateParents.length} duplicate parent group(s), ${report.issuesFound} incomplete direct link(s).`);
        }
      } else {
        toast.success(`Safely synced ${report.repairedCount} incomplete direct link(s). No unlinked students were added.`);
        await loadDirectory();
        onLinkedChanged?.();
      }
    } catch (err: any) {
      toast.error(err?.message || 'Unable to scan or repair family links.');
    } finally {
      setBusyKey('');
    }
  };

  const handleCleanupStaleRefs = async () => {
    if (!repairReport || repairReport.staleArrayRefs.length === 0) return;
    setBusyKey('clean_stale');
    try {
      const removed = await cleanupStaleParentArrayRefs(repairReport.staleArrayRefs);
      toast.success(`Removed ${removed} stale/wrong student reference(s) from parent arrays without modifying any student records.`);
      await loadDirectory();
      const fresh = await auditAndRepairFamilyLinks({ dryRun: true });
      setRepairReport(fresh);
      onLinkedChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to clean stale parent array references.');
    } finally {
      setBusyKey('');
    }
  };

  const handleMergeDuplicates = async () => {
    if (!repairReport || repairReport.duplicateParents.length === 0) return;
    setBusyKey('merge_dups');
    try {
      const count = await mergeDuplicateParentDocs(repairReport.duplicateParents);
      toast.success(`Consolidated ${count} duplicate parent document(s) under their canonical Auth UID.`);
      await loadDirectory();
      const fresh = await auditAndRepairFamilyLinks({ dryRun: true });
      setRepairReport(fresh);
      onLinkedChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to merge duplicate parent documents.');
    } finally {
      setBusyKey('');
    }
  };

  const handleRestoreChildLink = async (child: FamilyLinkableLearnerWithMeta) => {
    if (!selectedParent) return;
    const key = `restore:${child.id}`;
    setBusyKey(key);
    try {
      await linkLearnerToParentAccount({
        learner: child,
        parent: selectedParent,
        actorUid: auth.currentUser?.uid,
        actorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator',
      });
      toast.success(`Restored active link for ${child.fullName} under ${selectedParent.fullName}.`);
      await loadDirectory();
      onLinkedChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to restore student link.');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <section className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900 space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link2 size={18} className="text-[#B91C1C]" />
            <h2 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
              Family Account Linking &amp; Billing Transfer
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
            Connect existing private learners into a parent&apos;s family account (removing the student&apos;s own billing tab so the parent pays), or link school learners to a parent for live Coding Lab monitoring and outside programme billing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <button
            type="button"
            disabled={loading || Boolean(busyKey)}
            onClick={() => void handleScanRepair(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'scan_repair' ? (
              <Loader2 size={13} className="animate-spin text-[#B91C1C]" />
            ) : (
              <Wrench size={13} className="text-[#B91C1C]" />
            )}
            <span>Scan Links</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDirectory()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>Refresh Directory</span>
          </button>
        </div>
      </div>

      {repairReport && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-4 space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="font-bold text-slate-900 dark:text-white">
                Link Integrity Audit ({repairReport.scannedParents} parents · {repairReport.scannedLearners} learners scanned)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Read-only safe scan: never auto-links unlinked students or trusts parent arrays alone.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRepairReport(null)}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer self-start sm:self-auto"
            >
              Dismiss
            </button>
          </div>

          {/* 1. Stale/Wrong IDs in Parent Arrays */}
          {repairReport.staleArrayRefs.length > 0 && (
            <div className="rounded-xl border border-red-200/80 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20 p-3 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="font-bold text-red-800 dark:text-red-300">
                  {repairReport.staleArrayRefs.length} wrong/stale student ID(s) inside parent account arrays
                </p>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleCleanupStaleRefs()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {busyKey === 'clean_stale' ? <Loader2 size={12} className="animate-spin" /> : <Wrench size={12} />}
                  <span>Clean Stale IDs ({repairReport.staleArrayRefs.length})</span>
                </button>
              </div>
              <div className="max-h-40 overflow-y-auto space-y-1 text-[11px]">
                {repairReport.staleArrayRefs.map((ref, idx) => (
                  <div key={`${ref.parentUid}-${ref.studentId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 bg-white/80 dark:bg-slate-900/60 rounded-lg px-2.5 py-1.5">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {ref.parentName} <span className="text-slate-400">→</span> {ref.studentName}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">{ref.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Previously Auto-Repaired Links for Manual Review */}
          {repairReport.autoRepairedLinks.length > 0 && (
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-2">
              <p className="font-bold text-amber-900 dark:text-amber-300">
                {repairReport.autoRepairedLinks.length} link(s) touched by the previous &quot;Family Link Repair&quot; run — review &amp; unlink any wrong child:
              </p>
              <div className="max-h-52 overflow-y-auto space-y-1.5 text-[11px]">
                {repairReport.autoRepairedLinks.map((entry) => {
                  const key = `unlink:${entry.learner.id}`;
                  return (
                    <div key={`${entry.parentUid}-${entry.learner.id}`} className="flex items-center justify-between gap-3 bg-white/90 dark:bg-slate-900/70 rounded-lg px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">
                          {entry.learner.fullName} <span className="font-normal text-slate-400">linked to</span> {entry.parentName}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {[entry.learner.className, entry.learner.schoolName || 'Private Learner', entry.parentEmail].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={async () => {
                          await handleUnlink(entry.learner);
                          const fresh = await auditAndRepairFamilyLinks({ dryRun: true });
                          setRepairReport(fresh);
                        }}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-950 px-2.5 py-1 text-[10px] font-bold text-[#B91C1C] hover:bg-red-50 cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === key ? <Loader2 size={11} className="animate-spin" /> : <Unlink size={11} />}
                        <span>Unlink</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Duplicate Parent Docs */}
          {repairReport.duplicateParents.length > 0 && (
            <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/50 bg-indigo-50/60 dark:bg-indigo-950/20 p-3 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="font-bold text-indigo-900 dark:text-indigo-200">
                  {repairReport.duplicateParents.length} parent email(s) have duplicate Firestore documents
                </p>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleMergeDuplicates()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {busyKey === 'merge_dups' ? <Loader2 size={12} className="animate-spin" /> : <Users size={12} />}
                  <span>Hide &amp; Clean Duplicates</span>
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1 text-[11px]">
                {repairReport.duplicateParents.map((g) => (
                  <div key={g.canonicalUid} className="bg-white/80 dark:bg-slate-900/60 rounded-lg px-2.5 py-1.5 flex flex-wrap justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {g.canonicalName} ({g.email || g.canonicalUid})
                    </span>
                    <span className="text-slate-500">
                      {g.duplicateParentDocIds.length} dup parent doc(s), {g.duplicateUserDocIds.length} dup user doc(s)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Incomplete Direct Links (ONLY explicit parentId/parentUid on student doc) */}
          {repairReport.issuesFound > 0 && repairReport.dryRun && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-slate-900 dark:text-white">
                  {repairReport.issuesFound} incomplete direct link(s) (explicit parent UID already set on student record)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {repairReport.issues.slice(0, 4).map((i) => i.learnerName).join(', ')}
                  {repairReport.issues.length > 4 ? ` +${repairReport.issues.length - 4} more` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void handleScanRepair(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50 shrink-0"
              >
                {busyKey === 'apply_repair' ? <Loader2 size={12} className="animate-spin" /> : <Wrench size={12} />}
                <span>Sync Direct Links ({repairReport.issuesFound})</span>
              </button>
            </div>
          )}

          {repairReport.staleArrayRefs.length === 0 &&
            repairReport.autoRepairedLinks.length === 0 &&
            repairReport.duplicateParents.length === 0 &&
            repairReport.issuesFound === 0 && (
              <p className="text-emerald-700 dark:text-emerald-400 font-semibold">
                No stale array references, duplicate parent documents, or broken direct links detected.
              </p>
            )}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-slate-500 gap-2 text-xs font-semibold">
          <Loader2 size={16} className="animate-spin text-[#B91C1C]" />
          <span>Loading parent accounts and learner directory...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Parent Accounts & Current Family Roster */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  1. Select Parent Account
                </span>
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                  {filteredParents.length} accounts
                </span>
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={parentSearch}
                  onChange={(e) => setParentSearch(e.target.value)}
                  placeholder="Search parent by name, email, phone..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#B91C1C] focus:outline-none"
                />
              </div>

              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900">
                {filteredParents.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    No parent accounts match your search.
                  </div>
                ) : (
                  filteredParents.map((p) => {
                    const isSelected = p.uid === selectedParentUid;
                    const linkedCount = linkedCountByParentUid.get(p.uid) || 0;
                    const dupCount = (p.duplicateParentDocIds?.length || 0) + (p.duplicateUserDocIds?.length || 0);
                    return (
                      <button
                        key={p.uid}
                        type="button"
                        onClick={() => setSelectedParentUid(p.uid)}
                        className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-red-50/80 dark:bg-red-950/30 text-slate-900 dark:text-white'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate flex items-center gap-1.5">
                            {isSelected && <CheckCircle2 size={13} className="text-[#B91C1C] shrink-0" />}
                            <span className="truncate">{p.fullName}</span>
                            {dupCount > 0 && (
                              <span className="text-[9px] font-bold uppercase text-indigo-600 dark:text-indigo-300 shrink-0">
                                {dupCount} dup
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {p.email || p.phone || p.uid}
                          </p>
                        </div>
                        <span className="shrink-0 text-[11px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                          {linkedCount} {linkedCount === 1 ? 'child' : 'children'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Active Family Roster for Selected Parent */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {selectedParent ? `${selectedParent.fullName}'s Family Account` : 'No Parent Selected'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {selectedParent ? selectedParent.email : 'Choose a parent account above'}
                  </p>
                </div>
                <span className="text-xs font-black tabular-nums text-[#B91C1C] shrink-0">
                  {selectedParentChildren.length} linked
                </span>
              </div>

              {selectedParentChildren.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500">
                  No learners are currently linked to this parent account. Use the learner directory on the right to connect private or school learners.
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {selectedParentChildren.map((child) => {
                    const scope = resolveFamilyLearnerScope(child);
                    const isUnlinking = busyKey === `unlink:${child.id}`;
                    const isRestoring = busyKey === `restore:${child.id}`;
                    const hasStaleUnlink =
                      child.unlinkedFromParent === true ||
                      String(child.rawStatus || '').trim().toLowerCase() === 'unlinked';
                    return (
                      <div
                        key={child.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/70 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                            <span className="truncate">{child.fullName}</span>
                            {hasStaleUnlink && (
                              <span className="text-[9px] font-bold uppercase text-amber-600 dark:text-amber-400 shrink-0">
                                Hidden (stale unlink)
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {scope === 'SCHOOL'
                              ? `School Learner · ${child.schoolName || 'Partner School'}`
                              : 'Private Learner · Parent-Funded'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {hasStaleUnlink && (
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleRestoreChildLink(child)}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 px-2.5 py-1 text-[11px] font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {isRestoring ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
                              <span>Restore</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUnlink(child)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-red-300 hover:text-[#B91C1C] transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isUnlinking ? <Loader2 size={11} className="animate-spin" /> : <Unlink size={11} />}
                            <span>Unlink</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Learner Picker & One-Click Connect */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 p-4 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                2. Link Private or School Learners
              </span>

              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
                {(
                  [
                    { id: 'unlinked_private', label: `Unlinked Private (${counts.unlinkedPrivate})` },
                    { id: 'school', label: `School (${counts.school})` },
                    { id: 'linked_private', label: `Linked Private (${counts.linkedPrivate})` },
                    { id: 'all', label: `All (${counts.all})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLearnerFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold tabular-nums transition-colors cursor-pointer ${
                      learnerFilter === tab.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={learnerSearch}
                onChange={(e) => setLearnerSearch(e.target.value)}
                placeholder="Search learner by name, email, username, school, or linked parent..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#B91C1C] focus:outline-none"
              />
            </div>

            <div className="flex-1 max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
              {filteredLearners.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No learners found for the active filter.
                </div>
              ) : (
                filteredLearners.map((learner) => {
                  const scope = resolveFamilyLearnerScope(learner);
                  const linked = isLearnerLinkedToParent(learner);
                  const alreadyUnderSelected =
                    Boolean(selectedParent) &&
                    (String(learner.parentUid || learner.parentId || '').trim() === selectedParent?.uid ||
                      (Boolean(selectedParent?.email) &&
                        String(learner.parentEmail || '').trim().toLowerCase() ===
                          selectedParent?.email.trim().toLowerCase()));
                  const isBusy = busyKey === `link:${learner.id}`;

                  return (
                    <div
                      key={learner.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {learner.fullName}
                          </p>
                          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            {scope === 'SCHOOL' ? 'School Learner' : 'Private Learner'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {[
                            learner.email || (learner.username ? `@${learner.username}` : ''),
                            scope === 'SCHOOL' ? learner.schoolName || 'Partner School' : learner.programName || '',
                            learner.className || '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'No additional profile metadata'}
                        </p>
                        {linked && (
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                            Linked Parent: {learner.parentName || learner.parentEmail || learner.parentId}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {alreadyUnderSelected ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 size={13} />
                            <span>In Selected Family</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!selectedParent || Boolean(busyKey)}
                            onClick={() => void handleLink(learner)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] hover:bg-[#B91C1C] dark:bg-slate-800 dark:hover:bg-[#B91C1C] px-3 py-1.5 text-[11px] font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
                            <span>{linked ? 'Move to Selected Parent' : 'Connect to Parent'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <CreditCard size={12} className="text-[#B91C1C]" />
                <span>Private learner link transfers billing to the parent and removes student self-billing.</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Building2 size={12} className="text-slate-600 dark:text-slate-300" />
                <span>School learner link preserves school membership while enabling parent monitoring &amp; payments.</span>
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export interface AdminStudentFamilyLinkCardProps {
  student: FamilyLinkableLearner;
  onLinkUpdated?: (nextParent: FamilyParentOption | null) => void;
}

/**
 * Compact single-student Family & Parent Linking panel for AdminStudents manage modal.
 */
export const AdminStudentFamilyLinkCard: React.FC<AdminStudentFamilyLinkCardProps> = ({
  student,
  onLinkUpdated,
}) => {
  const { toast } = useToast();
  const [parents, setParents] = useState<FamilyParentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedParentUid, setSelectedParentUid] = useState(
    String(student.parentUid || student.parentId || '').trim()
  );
  const [saving, setSaving] = useState(false);

  const scope = resolveFamilyLearnerScope(student);
  const isLinked = isLearnerLinkedToParent(student);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchParentsDirectoryForAdmin()
      .then((list) => {
        if (!active) return;
        setParents(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredParents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return parents;
    return parents.filter(
      (p) =>
        String(p.fullName ?? '').toLowerCase().includes(q) ||
        String(p.email ?? '').toLowerCase().includes(q) ||
        String(p.phone ?? '').toLowerCase().includes(q)
    );
  }, [parents, search]);

  const selectedParent = useMemo(
    () => parents.find((p) => p.uid === selectedParentUid) || null,
    [parents, selectedParentUid]
  );

  const handleConnect = async () => {
    if (!selectedParent) {
      toast.error('Please select a parent account to connect.');
      return;
    }
    setSaving(true);
    try {
      await linkLearnerToParentAccount({
        learner: student,
        parent: selectedParent,
        actorUid: auth.currentUser?.uid,
        actorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator',
      });
      toast.success(
        scope === 'PRIVATE'
          ? `Connected ${student.fullName} to ${selectedParent.fullName}. Student self-billing has been moved to the parent.`
          : `Connected ${student.fullName} to ${selectedParent.fullName}. Parent can now monitor progress and pay for programmes.`
      );
      onLinkUpdated?.(selectedParent);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to connect student to parent account.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlink = async () => {
    setSaving(true);
    try {
      await unlinkLearnerFromParentAccount({
        learner: student,
        actorUid: auth.currentUser?.uid,
      });
      setSelectedParentUid('');
      toast.success(`Unlinked ${student.fullName} from parent account.`);
      onLinkUpdated?.(null);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to unlink student from parent account.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Current Status Summary */}
      <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/50 p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Users size={14} className="text-[#B91C1C]" />
              <span>Family Account Status</span>
            </p>
            <p className="text-xs text-slate-600 dark:text-zinc-300">
              {isLinked ? (
                <>
                  Linked under <strong className="text-slate-900 dark:text-white">{student.parentName || 'Parent Account'}</strong>
                  {student.parentEmail ? ` (${student.parentEmail})` : ''}.
                </>
              ) : (
                <>Not currently connected to a parent account.</>
              )}
            </p>
          </div>

          {isLinked && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleUnlink()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/50 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-bold text-[#B91C1C] hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Unlink size={12} />}
              <span>Unlink Parent</span>
            </button>
          )}
        </div>

        <div className="rounded-lg border border-slate-200/70 dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-3 py-2 text-[11px] text-slate-600 dark:text-zinc-400 flex items-start gap-2">
          <ShieldCheck size={14} className="text-slate-500 shrink-0 mt-0.5" />
          <span>
            {scope === 'PRIVATE'
              ? 'Linking this private learner to a parent account removes the student’s independent Billing Center and transfers programme billing, performance reports, and Coding Lab monitoring to the parent.'
              : `This learner stays enrolled under ${student.schoolName || 'their partner school'}. Linking a parent gives the parent live Coding Lab & academic visibility plus the option to pay for extra or school programmes.`}
          </span>
        </div>
      </div>

      {/* Parent Account Selector */}
      <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-slate-900 dark:text-white">
            {isLinked ? 'Switch Linked Parent Account' : 'Connect to Existing Parent Account'}
          </h4>
          <span className="text-[11px] text-slate-500 tabular-nums">{parents.length} parents</span>
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter parent accounts by name or email..."
            className="w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:border-[#B91C1C] focus:outline-none"
          />
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 size={14} className="animate-spin text-[#B91C1C]" />
            <span>Loading parent accounts...</span>
          </div>
        ) : (
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 rounded-xl border border-slate-200/80 dark:border-zinc-800">
            {filteredParents.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">No matching parent accounts.</div>
            ) : (
              filteredParents.map((p) => {
                const chosen = p.uid === selectedParentUid;
                return (
                  <button
                    key={p.uid}
                    type="button"
                    onClick={() => setSelectedParentUid(p.uid)}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      chosen
                        ? 'bg-red-50/70 dark:bg-red-950/30 text-slate-900 dark:text-white'
                        : 'hover:bg-slate-50 dark:hover:bg-zinc-800/50 text-slate-700 dark:text-zinc-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-7 w-7 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 flex items-center justify-center shrink-0">
                        <User size={13} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{p.fullName}</p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {p.email || p.phone || p.uid}
                        </p>
                      </div>
                    </div>
                    {chosen && <CheckCircle2 size={15} className="text-[#B91C1C] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={!selectedParent || saving}
            onClick={() => void handleConnect()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] px-4 py-2 text-xs font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />}
            <span>
              {saving
                ? 'Saving Family Link...'
                : isLinked
                ? 'Update Linked Parent'
                : 'Connect to Parent Account'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
