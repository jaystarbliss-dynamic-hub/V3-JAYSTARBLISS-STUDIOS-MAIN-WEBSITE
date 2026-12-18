import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Info,
  Search,
  X,
} from 'lucide-react';
import {
  buildCanonicalStructureValues,
  deriveProgrammeBehaviourFromRecord,
  getAllDescendants,
  getAvailableSeriesContainers,
  getExistingPrimaryParentPrograms,
  getProgramBreadcrumbs,
  getSelectableChildParents,
  resolveParentPlacementContext,
  resolveProgramContainerRole,
  type ProgramContainerRole,
  type ProgramNodeType,
  type ProgramProgressionRule,
  type ProgramRecord,
  type ProgrammeBehaviourOption,
} from '../../lib/programHierarchy';

export interface ProgrammeStructureState {
  parentProgramId: string;
  sortOrder: number;
  nodeType: ProgramNodeType;
  containerRole: ProgramContainerRole;
  canContainChildren: boolean;
  isEnrollable: boolean;
  isRequired: boolean;
  showAsStandalone: boolean;
  progressionRule: ProgramProgressionRule;
  prerequisiteProgramIds: string[];
}

interface ProgrammeStructureSectionProps<T extends ProgramRecord = ProgramRecord> {
  value: ProgrammeStructureState;
  onChange: (patch: Partial<ProgrammeStructureState>) => void;
  programsMap: Map<string, T>;
  editingProgram?: T | null;
  programmeTitlePreview?: string;
  /** Initial parent ID when editing an existing programme (used to detect moving out of a series safely). */
  initialEditingParentId?: string | null;
}

export function ProgrammeStructureSection<T extends ProgramRecord = ProgramRecord>({
  value,
  onChange,
  programsMap,
  editingProgram = null,
  programmeTitlePreview = '',
  initialEditingParentId = null,
}: ProgrammeStructureSectionProps<T>) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [seriesMembershipOverride, setSeriesMembershipOverride] = useState<boolean>(false);
  const [prereqSearch, setPrereqSearch] = useState('');

  const isEditingPrimaryRoot = Boolean(
    editingProgram && editingProgram.isPrimaryRoot && !editingProgram.parentProgramId
  );

  // Exclude self + all descendants when editing so circular hierarchies cannot be selected
  const excludedIds = useMemo(() => {
    const set = new Set<string>();
    if (editingProgram?.id) {
      set.add(editingProgram.id);
      const descendants = getAllDescendants(editingProgram.id, programsMap.values());
      descendants.forEach((d) => set.add(d.id));
    }
    return set;
  }, [editingProgram, programsMap]);

  // First-level list: ONLY the four existing primary parent records present in Firestore
  const primaryParents = useMemo(
    () =>
      getExistingPrimaryParentPrograms(programsMap).filter((root) => !excludedIds.has(root.id)),
    [programsMap, excludedIds]
  );

  const placement = useMemo(
    () => resolveParentPlacementContext(value.parentProgramId, programsMap),
    [value.parentProgramId, programsMap]
  );

  const initialPlacement = useMemo(
    () =>
      editingProgram && initialEditingParentId
        ? resolveParentPlacementContext(initialEditingParentId, programsMap)
        : null,
    [editingProgram, initialEditingParentId, programsMap]
  );

  // Auto-expand ancestor chain whenever editing or parent changes to a nested location
  useEffect(() => {
    if (placement.expandedAncestorIds.length > 0) {
      setExpandedIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const aid of placement.expandedAncestorIds) {
          if (!next.has(aid)) {
            next.add(aid);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [placement.expandedAncestorIds]);

  // Keep series membership UI in sync if parentProgramId points to a Learning Series
  useEffect(() => {
    if (value.nodeType === 'ENROLLABLE') {
      if (placement.governingSeries) {
        setSeriesMembershipOverride(true);
      }
    } else {
      setSeriesMembershipOverride(false);
    }
  }, [value.nodeType, placement.governingSeries]);

  const availableSeries = useMemo(
    () => getAvailableSeriesContainers(programsMap, { excludedIds }),
    [programsMap, excludedIds]
  );

  const groupedSeriesOptions = useMemo(() => {
    const activePrimaryId = placement.primaryParent?.id || null;
    if (!activePrimaryId) {
      return { inPrimary: availableSeries, other: [] as typeof availableSeries };
    }
    const inPrimary = availableSeries.filter((s) => s.primaryParentId === activePrimaryId);
    const other = availableSeries.filter((s) => s.primaryParentId !== activePrimaryId);
    return { inPrimary, other };
  }, [availableSeries, placement.primaryParent]);

  const eligiblePrerequisites = useMemo(() => {
    const q = prereqSearch.trim().toLowerCase();
    const list: Array<{ program: T; path: string }> = [];
    for (const prog of programsMap.values()) {
      if (excludedIds.has(prog.id)) continue;
      if (prog.isArchived) continue;
      if (prog.nodeType === 'CONTAINER') continue;
      const crumbs = getProgramBreadcrumbs(prog.id, programsMap);
      const pathStr = crumbs.map((c) => c.title).join(' → ');
      if (
        q &&
        !prog.title.toLowerCase().includes(q) &&
        !pathStr.toLowerCase().includes(q) &&
        !prog.id.toLowerCase().includes(q)
      ) {
        continue;
      }
      list.push({ program: prog, path: pathStr });
    }
    return list.sort((a, b) => a.path.localeCompare(b.path));
  }, [excludedIds, programsMap, prereqSearch]);

  const currentBehaviour: ProgrammeBehaviourOption = deriveProgrammeBehaviourFromRecord(
    value.nodeType
  );
  const isContainerOrHybrid =
    currentBehaviour === 'ORGANISATIONAL_GROUP' || currentBehaviour === 'HYBRID';
  const isClassifiedAsSeriesContainer = isContainerOrHybrid && value.containerRole === 'series';

  const isInSeriesMembershipMode =
    currentBehaviour === 'STANDARD_ENROLLABLE' &&
    (Boolean(placement.governingSeries) || seriesMembershipOverride);

  const wasRemovedFromPreviousSeries = Boolean(
    editingProgram &&
      initialPlacement?.governingSeries &&
      (!placement.governingSeries ||
        placement.governingSeries.id !== initialPlacement.governingSeries.id)
  );

  const toggleExpand = (nodeId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const handleSelectParent = (nextParentId: string) => {
    const nextPlacement = resolveParentPlacementContext(nextParentId, programsMap);
    if (currentBehaviour === 'STANDARD_ENROLLABLE') {
      setSeriesMembershipOverride(Boolean(nextPlacement.governingSeries));
    }
    onChange({ parentProgramId: nextParentId });
  };

  const handleSelectBehaviour = (behaviour: ProgrammeBehaviourOption) => {
    // Switching to Standard Enrollable defaults to not being a series container;
    // Ordinary Programme Group and Hybrid Programme both default to ordinary branch grouping (not series by default).
    const canonical = buildCanonicalStructureValues({
      behaviour,
      isLearningSeriesContainer: false,
      progressionRule: value.progressionRule,
    });
    if (behaviour !== 'STANDARD_ENROLLABLE') {
      setSeriesMembershipOverride(false);
    }
    onChange({
      nodeType: canonical.nodeType,
      containerRole: canonical.containerRole,
      isEnrollable: canonical.isEnrollable,
      canContainChildren: canonical.canContainChildren,
      progressionRule: canonical.progressionRule,
    });
  };

  const handleContainerPurposeChange = (isSeries: boolean) => {
    const canonical = buildCanonicalStructureValues({
      behaviour: currentBehaviour,
      isLearningSeriesContainer: isSeries,
      progressionRule: value.progressionRule,
    });
    onChange({
      nodeType: canonical.nodeType,
      containerRole: canonical.containerRole,
      isEnrollable: canonical.isEnrollable,
      canContainChildren: canonical.canContainChildren,
    });
  };

  const handleSelectSeriesMembership = (belongsToSeries: boolean) => {
    setSeriesMembershipOverride(belongsToSeries);
    if (!belongsToSeries) {
      // If currently placed inside a series container, move up to the nearest ordinary branch/primary parent
      if (placement.governingSeries && placement.nearestNonSeriesParent) {
        onChange({ parentProgramId: placement.nearestNonSeriesParent.id });
      }
      return;
    }

    // If user opts into an existing series and isn't inside one yet, wait for dropdown choice
    // (or keep current series if already placed under one).
    if (!placement.governingSeries && groupedSeriesOptions.inPrimary.length === 1) {
      onChange({ parentProgramId: groupedSeriesOptions.inPrimary[0].program.id });
    }
  };

  const togglePrerequisite = (programId: string) => {
    const exists = value.prerequisiteProgramIds.includes(programId);
    onChange({
      prerequisiteProgramIds: exists
        ? value.prerequisiteProgramIds.filter((id) => id !== programId)
        : [...value.prerequisiteProgramIds, programId],
    });
  };

  const renderChildNodes = (parentId: string, depth: number): React.ReactNode => {
    const children = getSelectableChildParents(parentId, programsMap, excludedIds);
    if (children.length === 0) return null;

    return (
      <div className="ml-5 pl-3 border-l border-slate-200 dark:border-slate-700/80 space-y-1 my-1">
        {children.map((child) => {
          const grandChildren = getSelectableChildParents(child.id, programsMap, excludedIds);
          const hasExpandable = grandChildren.length > 0;
          const isExpanded = expandedIds.has(child.id);
          const isSelected = value.parentProgramId === child.id;
          const childRole = resolveProgramContainerRole(child, programsMap);
          const roleDescriptor =
            child.nodeType === 'HYBRID'
              ? childRole === 'series'
                ? 'Hybrid · Learning Series'
                : 'Hybrid Programme'
              : childRole === 'series'
              ? `Learning Series · ${child.progressionRule === 'flexible' ? 'Flexible' : 'Sequential'}`
              : 'Programme Group';

          return (
            <div key={child.id}>
              <div
                className={`flex items-center justify-between gap-2 rounded-lg transition-colors ${
                  isSelected
                    ? 'bg-red-50/70 dark:bg-red-950/30 text-slate-950 dark:text-white'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectParent(child.id)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C] rounded-lg"
                >
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                    }`}
                  >
                    {isSelected && <Check size={10} strokeWidth={3} />}
                  </span>
                  {isExpanded ? (
                    <FolderOpen size={14} className="text-slate-400 shrink-0" />
                  ) : (
                    <Folder size={14} className="text-slate-400 shrink-0" />
                  )}
                  <span className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span
                      className={`text-xs sm:text-sm truncate ${
                        isSelected ? 'font-bold text-slate-950 dark:text-white' : 'font-medium'
                      }`}
                    >
                      {child.title}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {roleDescriptor}
                    </span>
                  </span>
                </button>

                {hasExpandable && (
                  <button
                    type="button"
                    onClick={() => toggleExpand(child.id)}
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} children of ${child.title}`}
                    className="p-2 mr-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
                  >
                    {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>
                )}
              </div>

              {hasExpandable && isExpanded && depth < 8 && renderChildNodes(child.id, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-7 max-w-4xl">
      {/* =================================================================== */}
      {/* A. PROGRAMME PLACEMENT                                              */}
      {/* =================================================================== */}
      <section className="space-y-4">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
            A. Programme Placement
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Select one of the primary parent programmes to place this programme directly underneath it, or expand a parent using its arrow to choose a nested folder or learning series.
          </p>
        </div>

        {isEditingPrimaryRoot ? (
          <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2.5">
            <Info size={15} className="text-slate-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block text-slate-900 dark:text-white">
                Primary Parent Programme Root
              </span>
              <span>
                This record is one of the top-level primary parent programmes and stays at root level.
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-2">
                Select Primary Parent Programme <span className="text-[#B91C1C]">*</span>
              </label>

              {primaryParents.length === 0 ? (
                <div className="px-4 py-3 rounded-xl border border-amber-200 bg-amber-50/70 text-xs text-amber-900 flex items-start gap-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>
                    No primary parent programmes were found in Firestore yet. Create or restore the primary parent records before placing child programmes.
                  </span>
                </div>
              ) : (
                <div
                  role="tree"
                  aria-label="Primary parent programme hierarchy"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden"
                >
                  {primaryParents.map((root) => {
                    const directChildParents = getSelectableChildParents(
                      root.id,
                      programsMap,
                      excludedIds
                    );
                    const hasChildren = directChildParents.length > 0;
                    const isExpanded = expandedIds.has(root.id);
                    const isSelectedDirect = value.parentProgramId === root.id;
                    const isSelectedPrimaryAncestor =
                      placement.primaryParent?.id === root.id && !isSelectedDirect;

                    return (
                      <div key={root.id} className="py-1 px-1.5">
                        <div
                          className={`flex items-center justify-between gap-2 rounded-lg transition-colors ${
                            isSelectedDirect
                              ? 'bg-red-50/75 dark:bg-red-950/30'
                              : isSelectedPrimaryAncestor
                              ? 'bg-slate-50/80 dark:bg-slate-800/40'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectParent(root.id)}
                            className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C] rounded-lg"
                          >
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                isSelectedDirect
                                  ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                                  : isSelectedPrimaryAncestor
                                  ? 'border-[#B91C1C] bg-white dark:bg-slate-900'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            >
                              {isSelectedDirect && <Check size={10} strokeWidth={3} />}
                              {isSelectedPrimaryAncestor && (
                                <span className="w-2 h-2 rounded-full bg-[#B91C1C]" />
                              )}
                            </span>

                            <div className="min-w-0 flex-1">
                              <span
                                className={`text-xs sm:text-sm block truncate ${
                                  isSelectedDirect || isSelectedPrimaryAncestor
                                    ? 'font-bold text-slate-950 dark:text-white'
                                    : 'font-semibold text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {root.title}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                                {isSelectedDirect
                                  ? 'Selected · Placed directly under this primary parent'
                                  : isSelectedPrimaryAncestor
                                  ? `Selected nested location inside ${root.title}`
                                  : hasChildren
                                  ? `${directChildParents.length} sub-${
                                      directChildParents.length === 1 ? 'group' : 'groups'
                                    } available · click name to place directly, or arrow to browse`
                                  : 'Click to place directly under this primary parent'}
                              </span>
                            </div>
                          </button>

                          {hasChildren && (
                            <button
                              type="button"
                              onClick={() => toggleExpand(root.id)}
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} child programmes under ${root.title}`}
                              title={`${isExpanded ? 'Collapse' : 'Expand'} nested folders under ${root.title}`}
                              className="p-2.5 mr-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
                            >
                              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                          )}
                        </div>

                        {hasChildren && isExpanded && renderChildNodes(root.id, 1)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Placement Breadcrumb Summary */}
            <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/90 dark:border-slate-700/80 text-xs">
              {placement.selectedParent ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                      Placement Summary
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 text-slate-800 dark:text-slate-100 font-semibold">
                      {placement.breadcrumbTitles.map((crumb, idx) => (
                        <React.Fragment key={`${crumb}-${idx}`}>
                          {idx > 0 && (
                            <span className="text-slate-400" aria-hidden="true">
                              →
                            </span>
                          )}
                          <span>{crumb}</span>
                        </React.Fragment>
                      ))}
                      {programmeTitlePreview.trim() && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">
                            →
                          </span>
                          <span className="text-[#B91C1C] font-bold">
                            {programmeTitlePreview.trim()}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {!placement.isDirectPrimaryChild && placement.primaryParent && (
                    <button
                      type="button"
                      onClick={() => handleSelectParent(placement.primaryParent!.id)}
                      className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#B91C1C] underline underline-offset-2 cursor-pointer shrink-0"
                    >
                      Place directly under {placement.primaryParent.title}
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  No parent programme selected yet. Choose one of the primary parent programmes above.
                </span>
              )}
            </div>
          </div>
        )}

        {/* Sibling Sort Order */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start pt-1">
          <div className="sm:col-span-4">
            <label
              htmlFor="programme-sibling-sort-order"
              className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1"
            >
              Sibling Sort Order
            </label>
            <input
              id="programme-sibling-sort-order"
              type="number"
              min={1}
              value={value.sortOrder}
              onChange={(e) =>
                onChange({ sortOrder: Math.max(1, Number(e.target.value) || 1) })
              }
              className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
            />
          </div>
          <div className="sm:col-span-8 sm:pt-6">
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {placement.governingSeries
                ? `Stage position within "${placement.governingSeries.title}". When sequential progression is enabled on that series, this order determines when stages unlock.`
                : placement.selectedParent
                ? `Display order among sibling programmes directly under "${placement.selectedParent.title}". Does not turn this programme into a learning sequence.`
                : 'Controls display order among sibling programmes under the selected parent.'}
            </p>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* B. PROGRAMME BEHAVIOUR                                              */}
      {/* =================================================================== */}
      <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
            B. Programme Behaviour
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Choose what kind of record this is. Most courses are a Standard Enrollable Programme.
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Programme behaviour"
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden"
        >
          {[
            {
              key: 'STANDARD_ENROLLABLE' as const,
              title: 'Standard Enrollable Programme',
              note: 'Default',
              description:
                'Students enrol directly with its own curriculum, delivery schedule, and pricing. Independent by default — does not contain children or force a learning sequence.',
            },
            {
              key: 'ORGANISATIONAL_GROUP' as const,
              title: 'Ordinary Programme Group',
              note: 'Container',
              description:
                'Folder or branch that organises child programmes. Not directly enrolable and does not impose sequential progression unless explicitly marked as a Learning Series below.',
            },
            {
              key: 'HYBRID' as const,
              title: 'Hybrid Programme',
              note: 'Package + Children',
              description:
                'Directly enrolable as a complete package while also containing nested child programmes. Not a learning series by default.',
            },
          ].map((option) => {
            const selected = currentBehaviour === option.key;
            return (
              <label
                key={option.key}
                className={`flex items-start gap-3 px-4 py-3 cursor-pointer transition-colors ${
                  selected
                    ? 'bg-red-50/55 dark:bg-red-950/25'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <input
                  type="radio"
                  name="programme-behaviour"
                  checked={selected}
                  onChange={() => handleSelectBehaviour(option.key)}
                  className="mt-0.5 h-4 w-4 text-[#B91C1C] border-slate-300 focus:ring-[#B91C1C] cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      {option.title}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      · {option.note}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {option.description}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>

      {/* =================================================================== */}
      {/* C. LEARNING SERIES                                                  */}
      {/* =================================================================== */}
      <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
            C. Learning Series
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {currentBehaviour === 'STANDARD_ENROLLABLE'
              ? 'Series membership is optional. Leave as "Not part of a series" for standalone programmes.'
              : 'Decide whether this container merely organises programmes or defines an explicit Learning Series.'}
          </p>
        </div>

        {currentBehaviour === 'STANDARD_ENROLLABLE' ? (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Learning Series Membership
              </span>
              <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
                <button
                  type="button"
                  onClick={() => handleSelectSeriesMembership(false)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    !isInSeriesMembershipMode
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Not part of a series
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSeriesMembership(true)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    isInSeriesMembershipMode
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Belongs to an existing series
                </button>
              </div>
            </div>

            {!isInSeriesMembershipMode ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                This programme remains independent of any series progression. Placing it under a primary parent or ordinary programme group will not turn it into a sequential stage.
              </p>
            ) : (
              <div className="space-y-2 max-w-xl">
                <label
                  htmlFor="programme-existing-series-select"
                  className="block text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  Select Existing Learning Series
                </label>
                {availableSeries.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
                    No Learning Series containers exist in Firestore yet. Create an Ordinary Programme Group and classify it as a Learning Series first, or keep this programme outside a series.
                  </p>
                ) : (
                  <>
                    <select
                      id="programme-existing-series-select"
                      value={placement.governingSeries?.id || ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          handleSelectParent(e.target.value);
                        }
                      }}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
                    >
                      <option value="">Choose a Learning Series...</option>
                      {groupedSeriesOptions.inPrimary.length > 0 && (
                        <optgroup
                          label={
                            placement.primaryParent
                              ? `Under ${placement.primaryParent.title}`
                              : 'Available Learning Series'
                          }
                        >
                          {groupedSeriesOptions.inPrimary.map((item) => (
                            <option key={item.program.id} value={item.program.id}>
                              {item.breadcrumbPath} (
                              {item.program.progressionRule === 'flexible'
                                ? 'Flexible'
                                : 'Sequential'}
                              )
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {groupedSeriesOptions.other.length > 0 && (
                        <optgroup label="Other Primary Parents">
                          {groupedSeriesOptions.other.map((item) => (
                            <option key={item.program.id} value={item.program.id}>
                              {item.breadcrumbPath} (
                              {item.program.progressionRule === 'flexible'
                                ? 'Flexible'
                                : 'Sequential'}
                              )
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Choosing a series places this programme inside that series so its sibling sort order controls stage progression.
                    </p>
                  </>
                )}
              </div>
            )}

            {wasRemovedFromPreviousSeries && initialPlacement?.governingSeries && (
              <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2">
                <Info size={14} className="text-slate-500 shrink-0 mt-0.5" />
                <span>
                  Removing this programme from{' '}
                  <strong>{initialPlacement.governingSeries.title}</strong> stops treating it as a
                  stage in that series. Existing student enrolments and completed progress history
                  remain fully preserved.
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Container Purpose
              </span>
              <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
                <button
                  type="button"
                  onClick={() => handleContainerPurposeChange(false)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    !isClassifiedAsSeriesContainer
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Ordinary Programme Group
                </button>
                <button
                  type="button"
                  onClick={() => handleContainerPurposeChange(true)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    isClassifiedAsSeriesContainer
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Learning Series
                </button>
              </div>
            </div>

            {!isClassifiedAsSeriesContainer ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Organises child programmes, sub-groups, or separate learning series without imposing a shared sequence across them.
              </p>
            ) : (
              <div className="space-y-2.5 pl-3 border-l-2 border-slate-300 dark:border-slate-600">
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                  Series Progression Mode
                </label>
                <div className="space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="series-progression-rule"
                      checked={value.progressionRule === 'sequential'}
                      onChange={() => onChange({ progressionRule: 'sequential' })}
                      className="mt-0.5 h-4 w-4 text-[#B91C1C] border-slate-300 focus:ring-[#B91C1C]"
                    />
                    <span className="text-xs">
                      <span className="font-bold text-slate-900 dark:text-white block">
                        Sequential progression
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Required stages unlock in sibling sort order. Earlier required stages must be completed or prior-learning-approved first.
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="radio"
                      name="series-progression-rule"
                      checked={value.progressionRule === 'flexible'}
                      onChange={() => onChange({ progressionRule: 'flexible' })}
                      className="mt-0.5 h-4 w-4 text-[#B91C1C] border-slate-300 focus:ring-[#B91C1C]"
                    />
                    <span className="text-xs">
                      <span className="font-bold text-slate-900 dark:text-white block">
                        Flexible progression
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Stages can be taken in any order unless explicit prerequisites are configured on specific stages.
                      </span>
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* =================================================================== */}
      {/* D. ADDITIONAL PROGRAMME SETTINGS                                    */}
      {/* =================================================================== */}
      <section className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
            D. Additional Programme Settings
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Fine-tune hierarchy visibility, pathway requirements, and optional explicit prerequisites.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
          {/* Can contain child programmes */}
          <div className="py-3 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <span className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                Can contain child programmes
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                {isContainerOrHybrid
                  ? 'Enabled automatically by the selected Programme Behaviour.'
                  : 'Off for Standard Enrollable Programmes. Choose Ordinary Programme Group or Hybrid Programme above to nest children.'}
              </span>
            </div>
            <input
              type="checkbox"
              checked={isContainerOrHybrid}
              disabled
              aria-label="Can contain child programmes"
              className="h-4 w-4 rounded border-slate-300 text-[#B91C1C] disabled:opacity-50 shrink-0"
            />
          </div>

          {/* Directly enrolable */}
          <div className="py-3 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <span className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                Directly enrolable
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                {currentBehaviour === 'ORGANISATIONAL_GROUP'
                  ? 'Disabled for containers — learners enrol in child programmes instead.'
                  : 'Allows students, parents, or schools to enrol directly in this programme.'}
              </span>
            </div>
            <input
              type="checkbox"
              checked={currentBehaviour === 'ORGANISATIONAL_GROUP' ? false : value.isEnrollable}
              disabled={currentBehaviour === 'ORGANISATIONAL_GROUP'}
              onChange={(e) => onChange({ isEnrollable: e.target.checked })}
              aria-label="Directly enrolable"
              className="h-4 w-4 rounded border-slate-300 text-[#B91C1C] disabled:opacity-50 shrink-0 cursor-pointer"
            />
          </div>

          {/* Required in parent pathway (only relevant for enrolable/hybrid programmes) */}
          {currentBehaviour !== 'ORGANISATIONAL_GROUP' && (
            <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
              <div className="min-w-0">
                <span className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                  Required in parent pathway
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Uncheck if this programme is an optional elective that should not block mandatory completion.
                </span>
              </div>
              <input
                type="checkbox"
                checked={value.isRequired}
                onChange={(e) => onChange({ isRequired: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-[#B91C1C] shrink-0 cursor-pointer"
              />
            </label>
          )}

          {/* Top-level catalogue visibility (only when nested under a parent) */}
          {Boolean(value.parentProgramId) && (
            <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
              <div className="min-w-0">
                <span className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                  Also display independently in public catalogue
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Controls public catalogue visibility only — does not change parent placement or series membership.
                </span>
              </div>
              <input
                type="checkbox"
                checked={value.showAsStandalone}
                onChange={(e) => onChange({ showAsStandalone: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-[#B91C1C] shrink-0 cursor-pointer"
              />
            </label>
          )}
        </div>

        {/* Explicit Prerequisites (separate from series membership) */}
        {currentBehaviour !== 'ORGANISATIONAL_GROUP' && (
          <div className="space-y-2.5 pt-1">
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                Explicit Prerequisites ({value.prerequisiteProgramIds.length} selected)
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Optional courses a learner must complete or have prior-learning-approved before starting this programme. Setting a prerequisite does not attach this programme to a series.
              </p>
            </div>

            {value.prerequisiteProgramIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {value.prerequisiteProgramIds.map((pid) => {
                  const p = programsMap.get(pid);
                  return (
                    <span
                      key={pid}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold"
                    >
                      <span>{p?.title || pid}</span>
                      <button
                        type="button"
                        onClick={() => togglePrerequisite(pid)}
                        aria-label={`Remove prerequisite ${p?.title || pid}`}
                        className="text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="relative max-w-md">
              <Search
                size={13}
                className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              />
              <input
                type="text"
                value={prereqSearch}
                onChange={(e) => setPrereqSearch(e.target.value)}
                placeholder="Search programmes to add as prerequisites..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
              />
            </div>

            <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              {eligiblePrerequisites.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-slate-400 text-center">
                  No matching enrolable programmes found.
                </div>
              ) : (
                eligiblePrerequisites.slice(0, 40).map((opt) => {
                  const checked = value.prerequisiteProgramIds.includes(opt.program.id);
                  return (
                    <label
                      key={opt.program.id}
                      className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        checked ? 'bg-red-50/40 dark:bg-red-950/20' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-white block truncate">
                          {opt.program.title}
                        </span>
                        <span className="text-[11px] text-slate-400 block truncate">
                          {opt.path}
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePrerequisite(opt.program.id)}
                        className="h-4 w-4 rounded border-slate-300 text-[#B91C1C] shrink-0 cursor-pointer"
                      />
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default ProgrammeStructureSection;
