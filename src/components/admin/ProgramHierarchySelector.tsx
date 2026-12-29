import React, { useState, useMemo } from 'react';
import {
  Folder,
  FolderOpen,
  BookOpen,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  Layers,
  GitBranch,
  Search,
  Users,
  UserCheck,
  Award,
  AlertCircle,
} from 'lucide-react';
import {
  type ProgramRecord,
  type ProgramTreeNode,
  type ProgramDeliveryOption,
  buildProgramTree,
  getProgramBreadcrumbs,
  resolveProgramContainerRole,
  resolveProgramPathwayScope,
} from '../../lib/programHierarchy';
import { resolveEnrolmentScope } from '../../lib/learningPathwayEngine';

export interface ProgramHierarchySelectorProps {
  programsMap: Map<string, ProgramRecord>;
  selectedProgramIds: string[];
  onChangeSelectedProgramIds: (ids: string[]) => void;
  optionalProgramIds?: string[];
  onChangeOptionalProgramIds?: (ids: string[]) => void;
  priorRecognisedProgramIds?: string[];
  onChangePriorRecognisedProgramIds?: (ids: string[]) => void;
  tutorCompletedProgramIds?: string[];
  completedProgramIds?: string[];
  onChangeCompletedProgramIds?: (ids: string[]) => void;
  completionLabelsByProgramId?: Record<string, string>;
  deliveryType?: ProgramDeliveryOption;
  onChangeDeliveryType?: (delivery: ProgramDeliveryOption, suggestedAmount: number) => void;
  allowPriorLearningToggle?: boolean;
  allowOptionalToggle?: boolean;
  allowCompletedToggle?: boolean;
  compact?: boolean;
  defaultCollapsed?: boolean;
  label?: string;
}

export const ProgramHierarchySelector: React.FC<ProgramHierarchySelectorProps> = ({
  programsMap,
  selectedProgramIds,
  onChangeSelectedProgramIds,
  optionalProgramIds = [],
  onChangeOptionalProgramIds,
  priorRecognisedProgramIds = [],
  onChangePriorRecognisedProgramIds,
  tutorCompletedProgramIds = [],
  completedProgramIds = [],
  onChangeCompletedProgramIds,
  completionLabelsByProgramId = {},
  deliveryType = 'PUBLIC_GROUP',
  onChangeDeliveryType,
  allowPriorLearningToggle = false,
  allowOptionalToggle = false,
  allowCompletedToggle = false,
  compact = false,
  defaultCollapsed = false,
  label = 'Select Programme Pathway (Root, Branch, or Specific Nested Sub-Programmes)',
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    if (defaultCollapsed) return new Set<string>();
    const init = new Set<string>();
    for (const p of programsMap.values()) {
      if (!p.parentProgramId || p.isPrimaryRoot) {
        init.add(p.id);
      }
    }
    return init;
  });

  const treeResult = useMemo(() => {
    return buildProgramTree(Array.from(programsMap.values()).filter((p) => !p.isArchived));
  }, [programsMap]);

  const resolvedScope = useMemo(() => {
    return resolveEnrolmentScope(selectedProgramIds, programsMap, {
      optionalProgramIds,
    });
  }, [selectedProgramIds, optionalProgramIds, programsMap]);

  const selectedSet = useMemo(() => new Set(selectedProgramIds), [selectedProgramIds]);
  const inScopeUnitsSet = useMemo(
    () => new Set(resolvedScope.assignedLearningUnits.map((u) => u.id)),
    [resolvedScope]
  );
  const optionalSet = useMemo(() => new Set(optionalProgramIds), [optionalProgramIds]);
  const priorSet = useMemo(() => new Set(priorRecognisedProgramIds), [priorRecognisedProgramIds]);
  const tutorCompletedSet = useMemo(() => new Set(tutorCompletedProgramIds), [tutorCompletedProgramIds]);
  const adminCompletedSet = useMemo(() => new Set(completedProgramIds), [completedProgramIds]);

  const suggestedTotalAmount = useMemo(() => {
    if (selectedProgramIds.length === 0) return 0;
    let total = 0;
    for (const pid of selectedProgramIds) {
      const prog = programsMap.get(pid);
      if (!prog) continue;
      if (deliveryType === 'PRIVATE_MENTORSHIP') {
        total += prog.privateMentorshipPricing?.amount ?? Math.round((prog.price || 35000) * 1.6);
      } else {
        total += prog.publicGroupPricing?.amount ?? (prog.price || 35000);
      }
    }
    return total;
  }, [selectedProgramIds, deliveryType, programsMap]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectNode = (prog: ProgramRecord) => {
    const next = new Set(selectedProgramIds);
    if (next.has(prog.id)) {
      next.delete(prog.id);
    } else {
      next.add(prog.id);
    }
    const nextArr = Array.from(next);
    onChangeSelectedProgramIds(nextArr);

    if (onChangeDeliveryType) {
      let sum = 0;
      for (const pid of nextArr) {
        const p = programsMap.get(pid);
        if (!p) continue;
        sum +=
          deliveryType === 'PRIVATE_MENTORSHIP'
            ? p.privateMentorshipPricing?.amount ?? Math.round((p.price || 35000) * 1.6)
            : p.publicGroupPricing?.amount ?? (p.price || 35000);
      }
      onChangeDeliveryType(deliveryType, sum);
    }
  };

  const toggleOptionalUnit = (progId: string) => {
    if (!onChangeOptionalProgramIds) return;
    const next = new Set(optionalProgramIds);
    if (next.has(progId)) next.delete(progId);
    else next.add(progId);
    onChangeOptionalProgramIds(Array.from(next));
  };

  const togglePriorLearning = (progId: string) => {
    if (!onChangePriorRecognisedProgramIds) return;
    const next = new Set(priorRecognisedProgramIds);
    if (next.has(progId)) next.delete(progId);
    else next.add(progId);
    onChangePriorRecognisedProgramIds(Array.from(next));
  };

  const toggleAdminCompleted = (progId: string) => {
    if (!onChangeCompletedProgramIds) return;
    const next = new Set(completedProgramIds);
    if (next.has(progId)) next.delete(progId);
    else next.add(progId);
    onChangeCompletedProgramIds(Array.from(next));
  };

  const filterTree = (nodes: ProgramTreeNode[]): ProgramTreeNode[] => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return nodes;
    const filterRec = (list: ProgramTreeNode[]): ProgramTreeNode[] => {
      const out: ProgramTreeNode[] = [];
      for (const n of list) {
        const children = filterRec(n.children);
        const match =
          n.program.title.toLowerCase().includes(q) ||
          n.breadcrumbPath.toLowerCase().includes(q);
        if (match || children.length > 0) {
          out.push({ ...n, children });
        }
      }
      return out;
    };
    return filterRec(nodes);
  };

  const visibleRoots = useMemo(
    () => filterTree([...treeResult.roots, ...treeResult.unassigned]),
    [treeResult.roots, treeResult.unassigned, searchTerm]
  );

  const renderNode = (node: ProgramTreeNode) => {
    const p = node.program;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(p.id) || Boolean(searchTerm.trim());
    const isDirectlySelected = selectedSet.has(p.id);
    const isInheritedInScope = !isDirectlySelected && inScopeUnitsSet.has(p.id);
    const isPriorRecognised = priorSet.has(p.id);
    const isTutorCompleted = tutorCompletedSet.has(p.id);
    const isAdminCompleted = adminCompletedSet.has(p.id);
    const isAnyCompleted = isTutorCompleted || isAdminCompleted || isPriorRecognised;
    const completionLabel = completionLabelsByProgramId[p.id] || (isTutorCompleted ? 'Completed on portal' : isAdminCompleted ? 'Completed' : '');
    const isOptional = !p.isRequired || optionalSet.has(p.id);

    const priceDisplay =
      deliveryType === 'PRIVATE_MENTORSHIP'
        ? p.privateMentorshipPricing?.amount ?? Math.round((p.price || 35000) * 1.6)
        : p.publicGroupPricing?.amount ?? (p.price || 35000);

    const depthIndentClass =
      node.depth <= 0
        ? ''
        : node.depth === 1
        ? 'ml-2 sm:ml-4'
        : node.depth === 2
        ? 'ml-4 sm:ml-8'
        : node.depth === 3
        ? 'ml-6 sm:ml-12'
        : 'ml-7 sm:ml-14';

    return (
      <div key={p.id} className="select-none">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 py-2 px-2.5 sm:px-3 rounded-lg transition-colors ${depthIndentClass} ${
            isDirectlySelected
              ? 'bg-red-50/70 dark:bg-red-950/25 border border-red-200/80 dark:border-red-900/50'
              : isInheritedInScope
              ? 'bg-slate-50 dark:bg-[#18181B]'
              : 'hover:bg-slate-50 dark:hover:bg-[#18181B]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(p.id)}
                className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-500 dark:text-zinc-400 cursor-pointer"
              >
                {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
            ) : (
              <span className="w-4 text-center text-slate-300 dark:text-zinc-700 text-xs">·</span>
            )}

            <input
              type="checkbox"
              checked={isDirectlySelected || isInheritedInScope}
              onChange={() => toggleSelectNode(p)}
              className="h-4 w-4 rounded border-slate-300 dark:border-zinc-700 accent-[#B91C1C] cursor-pointer"
            />

            <div
              onClick={() => toggleSelectNode(p)}
              className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
            >
              {hasChildren || p.nodeType === 'CONTAINER' ? (
                isExpanded ? (
                  <FolderOpen size={15} className="text-[#B91C1C] dark:text-red-400 shrink-0" />
                ) : (
                  <Folder size={15} className="text-[#14284B] dark:text-zinc-300 shrink-0" />
                )
              ) : (
                <BookOpen size={14} className="text-slate-500 dark:text-zinc-400 shrink-0" />
              )}

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="text-xs font-bold text-slate-900 dark:text-white break-words leading-snug">
                    {p.title}
                  </span>
                  {p.nodeType === 'CONTAINER' ? (
                    resolveProgramContainerRole(p, programsMap) === 'series' ? (
                      <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                        · Series ({p.progressionRule === 'flexible' ? 'Flexible' : 'Sequential'})
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                        · Branch
                      </span>
                    )
                  ) : p.nodeType === 'HYBRID' ? (
                    <span className="text-[10px] font-semibold text-[#14284B] dark:text-slate-300">
                      · Hybrid
                    </span>
                  ) : resolveProgramPathwayScope(p.id, programsMap)?.kind === 'standalone' ? (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      · Standalone
                    </span>
                  ) : null}
                  {isInheritedInScope && (
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                      · Included via parent
                    </span>
                  )}
                  {isTutorCompleted && (
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-0.5">
                      · <CheckCircle2 size={10} /> {completionLabel || 'Completed (Tutor)'}
                    </span>
                  )}
                  {!isTutorCompleted && isAdminCompleted && (
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-0.5">
                      · <CheckCircle2 size={10} /> Completed (Excluded from billing)
                    </span>
                  )}
                  {isPriorRecognised && !isTutorCompleted && (
                    <span className="text-[10px] font-bold text-[#14284B] dark:text-zinc-200 inline-flex items-center gap-0.5">
                      · <Award size={10} /> Prior Credit
                    </span>
                  )}
                </div>
                {node.depth > 0 && (
                  <div className="text-[10px] text-slate-400 dark:text-zinc-500 truncate">
                    {node.breadcrumbPath}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {p.isEnrollable && priceDisplay > 0 && (
              <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-300 tabular-nums">
                ₦{priceDisplay.toLocaleString()}
              </span>
            )}

            {allowOptionalToggle &&
              (isDirectlySelected || isInheritedInScope) &&
              p.nodeType !== 'CONTAINER' && (
                <button
                  type="button"
                  onClick={() => toggleOptionalUnit(p.id)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                    isOptional
                      ? 'bg-slate-200 text-slate-800 border-slate-300'
                      : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                  }`}
                  title="Toggle whether this unit is Required or Optional for this student"
                >
                  {isOptional ? 'Optional' : 'Required'}
                </button>
              )}

            {allowCompletedToggle &&
              (isDirectlySelected || isInheritedInScope || isAnyCompleted) &&
              p.nodeType !== 'CONTAINER' && (
                isTutorCompleted ? (
                  <span
                    className="px-2 py-0.5 rounded text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50"
                    title="Already marked completed on the portal by tutor"
                  >
                    ✓ Tutor Completed
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleAdminCompleted(p.id)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                      isAdminCompleted
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700'
                    }`}
                    title="Mark this level as already completed so billing skips it and charges the current/next active level"
                  >
                    {isAdminCompleted ? '✓ Completed' : 'Mark Completed'}
                  </button>
                )
              )}

            {allowPriorLearningToggle &&
              (isDirectlySelected || isInheritedInScope) &&
              p.nodeType !== 'CONTAINER' && (
                <button
                  type="button"
                  onClick={() => togglePriorLearning(p.id)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                    isPriorRecognised
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                  }`}
                  title="Mark this unit as already completed via Prior-Learning Recognition"
                >
                  {isPriorRecognised ? '✓ Prior Credit' : '+ Prior Credit'}
                </button>
              )}
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-0.5 mt-0.5">
            {node.children.map((child) => renderNode(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
          {label}
        </label>

        {onChangeDeliveryType && (
          <div className="inline-flex w-full sm:w-auto flex-wrap rounded-xl p-0.5 bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => onChangeDeliveryType('PUBLIC_GROUP', suggestedTotalAmount)}
              className={`flex-1 sm:flex-initial justify-center min-h-9 sm:min-h-7 px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                deliveryType === 'PUBLIC_GROUP'
                  ? 'bg-white dark:bg-[#09090B] text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 dark:text-zinc-400'
              }`}
            >
              <Users size={12} /> Public Group
            </button>
            <button
              type="button"
              onClick={() => onChangeDeliveryType('PRIVATE_MENTORSHIP', suggestedTotalAmount)}
              className={`flex-1 sm:flex-initial justify-center min-h-9 sm:min-h-7 px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer ${
                deliveryType === 'PRIVATE_MENTORSHIP'
                  ? 'bg-white dark:bg-[#09090B] text-[#B91C1C] dark:text-red-400 shadow-2xs'
                  : 'text-slate-500 dark:text-zinc-400'
              }`}
            >
              <UserCheck size={12} /> Private 1-on-1
            </button>
          </div>
        )}
      </div>

      {/* Selected Summary */}
      {selectedProgramIds.length === 0 ? (
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 text-xs flex items-center gap-2">
          <AlertCircle size={15} className="text-[#B91C1C] shrink-0" />
          <span>No programme selected yet. Select one or more tracks below.</span>
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600 dark:text-zinc-300">
            <span>
              Selected: {selectedProgramIds.length} item{selectedProgramIds.length === 1 ? '' : 's'} ·{' '}
              {resolvedScope.seriesPathways.length} series ·{' '}
              {resolvedScope.standalonePrograms.length} standalone ·{' '}
              {resolvedScope.requiredLearningUnits.length} required unit{resolvedScope.requiredLearningUnits.length === 1 ? '' : 's'}
            </span>
            {suggestedTotalAmount > 0 && (
              <span className="text-slate-900 dark:text-white tabular-nums">
                ₦{suggestedTotalAmount.toLocaleString()}
              </span>
            )}
          </div>
          {(resolvedScope.seriesPathways.length > 0 || resolvedScope.standalonePrograms.length > 0) && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {resolvedScope.seriesPathways.map((sp) => (
                <span
                  key={sp.seriesId}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 text-[10px] font-bold text-blue-700 dark:text-blue-300"
                >
                  <GitBranch size={10} />
                  <span>
                    {sp.seriesProgram.title} ({sp.stages.length} stage{sp.stages.length === 1 ? '' : 's'},{' '}
                    {sp.progressionRule})
                  </span>
                </span>
              ))}
              {resolvedScope.standalonePrograms.map((prog) => (
                <span
                  key={prog.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                >
                  <BookOpen size={10} />
                  <span>{prog.title} (Standalone)</span>
                </span>
              ))}
            </div>
          )}
          <div className="divide-y divide-slate-200/70 dark:divide-zinc-800 text-xs">
            {selectedProgramIds.map((pid) => {
              const crumbs = getProgramBreadcrumbs(pid, programsMap);
              const pathStr = crumbs.map((c) => c.title).join(' › ');
              return (
                <div key={pid} className="flex items-center justify-between py-1.5 gap-2">
                  <span className="font-semibold text-slate-800 dark:text-zinc-200 truncate">
                    {pathStr || pid}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const p = programsMap.get(pid);
                      if (p) toggleSelectNode(p);
                    }}
                    className="text-xs font-bold text-slate-400 hover:text-[#B91C1C] cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search bar inside tree */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search programmes or sub-programmes..."
          className="w-full pl-8 pr-3 py-2 border border-slate-200 dark:border-zinc-800 rounded-xl text-xs bg-white dark:bg-[#09090B] text-slate-900 dark:text-white focus:outline-none focus:border-[#1E293B]"
        />
      </div>

      {/* Tree container */}
      <div
        className={`${
          compact ? 'max-h-44 sm:max-h-56' : 'max-h-72 sm:max-h-80'
        } overflow-y-auto p-1.5 sm:p-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] space-y-0.5`}
      >
        {visibleRoots.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No programmes match your search.
          </div>
        ) : (
          visibleRoots.map((rootNode) => renderNode(rootNode))
        )}
      </div>
    </div>
  );
};

export default ProgramHierarchySelector;
