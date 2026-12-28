"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNarrowWorkspace } from "./useNarrowWorkspace";
import ActionNotice from "./ActionNotice";
import ActivityEffortEditor from "./ActivityEffortEditor";
import EffortSummary from "./EffortSummary";
import { effectiveEffort } from "@/lib/effort";
import type { CourseEffortSizeDto } from "@/lib/redesign-contract";
import { redesignApi } from "@/lib/redesign-api-client";
import type { ActivityDto, ActivityVersionDto, ActivityVersionLearningModuleScopeDto, Id, TopicDto, TopicVersionDto } from "@/lib/redesign-contract";
import { buildActivityBoardColumns, buildTopicFlow, groupTopicFlowByTopic, moveActivityBoardCard, moveScopedToCrossCutting, type ActivityBoardColumn } from "@/lib/redesign-workspace";
import { checkTopicFlow, describeTopicFlowFinding } from "@/lib/topic-flow-checks";

const actionLabels = { introduced: "Introduce", practiced: "Practice", assessed: "Assess" };

type Props = {
  courseId: Id;
  effortSettingsRevision?: number;
  /** Activity to open once the board loads, e.g. from a link on a Topic page. */
  initialActivityId?: Id;
  learningModules: Parameters<typeof buildActivityBoardColumns>[0]["learningModules"];
  currentVersionsByLearningModuleId: Parameters<typeof buildActivityBoardColumns>[0]["currentVersionsByLearningModuleId"];
  topics: TopicDto[];
  currentVersionsByTopicId: Map<Id, TopicVersionDto | null>;
  onMove?: (activityVersionId: Id, destination: ActivityBoardColumn["key"], activityIdsByVersionId: Record<Id, Id>) => Promise<void>;
};

export default function ActivityBoard(props: Props) {
  const [retry, setRetry] = useState(0);
  const loadKey = JSON.stringify([props.courseId, props.effortSettingsRevision, retry]);
  const [loadedCourseId, setLoadedCourseId] = useState<Id | null>(null);
  const [failedLoadKey, setFailedLoadKey] = useState<string | null>(null);
  const hasBoard = loadedCourseId === props.courseId;
  const loadFailed = failedLoadKey === loadKey;
  const [topicIdsByVersionId, setTopicIdsByVersionId] = useState<Record<Id, Id>>({});
  const [activityIdsByVersionId, setActivityIdsByVersionId] = useState<Record<Id, Id>>({});
  const [placementTopicId, setPlacementTopicId] = useState<Id | null>(null);
  const [editedTopicId, setEditedTopicId] = useState<Id | null>(null);
  const [effortSizes, setEffortSizes] = useState<CourseEffortSizeDto[]>([]);
  const [activities, setActivities] = useState<ActivityDto[]>([]);
  const [versions, setVersions] = useState(new Map<Id, ActivityVersionDto | null>());
  const [actions, setActions] = useState(new Map<Id, Awaited<ReturnType<typeof redesignApi.listActivityTopicActions>>>());
  const [scopedVersionIds, setScopedVersionIds] = useState(new Set<Id>());
  const [scopesByVersionId, setScopesByVersionId] = useState(new Map<Id, ActivityVersionLearningModuleScopeDto[]>());
  const [columnKey, setColumnKey] = useState<Id | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<Id | null>(null);
  const [draggedVersionId, setDraggedVersionId] = useState<Id | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const scopePickerRef = useRef<HTMLSelectElement>(null);
  const focusScopeOnSelectRef = useRef(false);
  const detailHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusDetailOnSelectRef = useRef(false);
  const moveControlRefs = useRef(new Map<Id, HTMLSelectElement>());
  const moveControlToRestoreRef = useRef<Id | null>(null);
  const cardButtonRefs = useRef(new Map<Id, HTMLButtonElement>());
  const cardToRestoreRef = useRef<Id | null>(null);
  const initialActivityAppliedRef = useRef<Id | null>(null);
  const [topicFilter, setTopicFilter] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const board = await redesignApi.getCourseActivityBoard(props.courseId);
        if (!active) return;
        setEffortSizes(board.effortSizes);
        setActivities(board.activities.map(({ activity }) => activity));
        setVersions(new Map(board.activities.map(({ activity, currentVersion }) => [activity.id, currentVersion])));
        setActions(new Map(board.activities.flatMap(({ currentVersion, topicActions }) =>
          currentVersion ? [[currentVersion.id, topicActions]] : [])));
        setScopesByVersionId(new Map(board.activities.flatMap(({ currentVersion, learningModuleScopes }) =>
          currentVersion ? [[currentVersion.id, learningModuleScopes]] : [])));
        setScopedVersionIds(new Set(board.activities.flatMap(({ currentVersion, learningModuleScopes }) =>
          currentVersion && learningModuleScopes.length > 0 ? [currentVersion.id] : [])));
        setTopicIdsByVersionId(board.topicIdsByVersionId);
        setActivityIdsByVersionId(board.activityIdsByVersionId ?? {});
        const initial = props.initialActivityId && initialActivityAppliedRef.current !== props.initialActivityId
          ? board.activities.find(({ activity }) => activity.id === props.initialActivityId)?.currentVersion
          : null;
        if (initial) {
          initialActivityAppliedRef.current = props.initialActivityId!;
          focusDetailOnSelectRef.current = true;
          setSelectedVersionId(initial.id);
        }
        setLoadedCourseId(props.courseId);
        setFailedLoadKey(null);
      } catch {
        if (active) setFailedLoadKey(loadKey);
      }
    }
    void load();
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey, props.courseId]);

  const columns = useMemo(() => {
    const built = buildActivityBoardColumns({
    learningModules: props.learningModules,
    currentVersionsByLearningModuleId: props.currentVersionsByLearningModuleId,
    activities,
    currentVersionsByActivityId: versions,
    activityIdsByVersionId,
    });
    return moveScopedToCrossCutting(built, scopedVersionIds);
  }, [activities, activityIdsByVersionId, props.currentVersionsByLearningModuleId, props.learningModules, scopedVersionIds, versions]);
  // The optimistic overlay is keyed to the columns snapshot it was applied on:
  // once an authoritative reload rebuilds the columns, stale moves are ignored
  // rather than replayed over fresh server state (which could misorder cards).
  const [pendingMoves, setPendingMoves] = useState<{
    base: ActivityBoardColumn[];
    entries: Array<{ activityVersionId: Id; destination: ActivityBoardColumn["key"] }>;
  } | null>(null);
  const displayColumns = useMemo(() => {
    if (!pendingMoves || pendingMoves.base !== columns) return columns;
    return pendingMoves.entries.reduce(
      (current, movement) => moveActivityBoardCard({ columns: current, activityVersionId: movement.activityVersionId, destinationKey: movement.destination }),
      columns,
    );
  }, [columns, pendingMoves]);
  const narrow = useNarrowWorkspace();
  const selected = [...versions.values()].find((version) => version?.id === selectedVersionId) ?? null;
  const populated = displayColumns.filter(column => column.activityVersionIds.length);
  const currentColumn = populated.find(column => column.key === columnKey)
    ?? populated.find(column => selected && column.activityVersionIds.includes(selected.id))
    ?? populated[0];
  useLayoutEffect(() => {
    const versionId = moveControlToRestoreRef.current;
    if (!versionId) return;
    const control = moveControlRefs.current.get(versionId);
    if (control) {
      control.focus();
      moveControlToRestoreRef.current = null;
    }
  }, [displayColumns, currentColumn]);
  useEffect(() => {
    if (focusDetailOnSelectRef.current && selected) {
      detailHeadingRef.current?.focus();
      focusDetailOnSelectRef.current = false;
    }
    if (focusScopeOnSelectRef.current && selected) {
      scopePickerRef.current?.focus();
      focusScopeOnSelectRef.current = false;
    }
    if (!selected && cardToRestoreRef.current) {
      cardButtonRefs.current.get(cardToRestoreRef.current)?.focus();
      cardToRestoreRef.current = null;
    }
  }, [editedTopicId, selected]);

  // Selecting a card moves focus to the inspector, which also scrolls it into view.
  function selectActivity(version: ActivityVersionDto) {
    setEditedTopicId(null);
    setColumnKey(null);
    if (version.id === selectedVersionId) {
      detailHeadingRef.current?.focus();
      return;
    }
    focusDetailOnSelectRef.current = true;
    setSelectedVersionId(version.id);
  }

  function closeDetail() {
    if (selected) {
      cardToRestoreRef.current = selected.activityId;
      setColumnKey(displayColumns.find(column => column.activityVersionIds.includes(selected.id))?.key ?? null);
    }
    setEditedTopicId(null);
    setSelectedVersionId(null);
  }
  const topicTitle = (topic: TopicDto) => props.currentVersionsByTopicId.get(topic.id)?.title ?? topic.stableCode;
  const flow = buildTopicFlow({ columns: displayColumns, activities, versionsByActivityId: versions, actionsByActivityVersionId: actions });
  const flowByTopic = groupTopicFlowByTopic(flow, (versionId) =>
    topicIdsByVersionId[versionId] ?? props.topics.find((topic) => topic.currentVersionId === versionId)?.id);
  const findingsByTopic = new Map(props.topics.map((topic) => [topic.id, checkTopicFlow(flowByTopic.get(topic.id) ?? [])]));
  const findingCount = [...findingsByTopic.values()].reduce((total, findings) => total + findings.length, 0);
  const editableActivities = [...versions.values()].filter((version): version is ActivityVersionDto => version !== null);
  const filterText = topicFilter.trim().toLowerCase();
  const actionableTopics = props.topics.filter((topic) => topic.currentVersionId);
  const filteredTopics = actionableTopics.filter((topic) => !filterText || [topicTitle(topic), topic.stableCode, props.currentVersionsByTopicId.get(topic.id)?.category ?? ""].some((text) => text.toLowerCase().includes(filterText)));
  const shownTopics = editedTopicId ? props.topics.filter((topic) => topic.id === editedTopicId) : filteredTopics;
  const placementTopic = props.topics.find((topic) => topic.id === placementTopicId);
  const selectedScopes = selected ? scopesByVersionId.get(selected.id) ?? [] : [];
  const [newScopeLearningModuleId, setNewScopeLearningModuleId] = useState("");
  const [newScopeEmphasis, setNewScopeEmphasis] = useState("");
  const [newScopeNotes, setNewScopeNotes] = useState("");
  const availableScopeModules = props.learningModules.filter((module) => !selectedScopes.some((scope) => scope.learningModuleId === module.id));

  async function move(activityVersionId: Id, destination: ActivityBoardColumn["key"], restoreFocus = false) {
    if (destination === "cross-cutting") {
      setColumnKey(null);
      if (selectedVersionId === activityVersionId) scopePickerRef.current?.focus();
      else {
        focusScopeOnSelectRef.current = true;
        setSelectedVersionId(activityVersionId);
      }
      return;
    }
    const next = moveActivityBoardCard({ columns: displayColumns, activityVersionId, destinationKey: destination });
    const destinationLabel = next.find((column) => column.key === destination)?.label ?? "destination";
    try {
      await props.onMove?.(activityVersionId, destination, activityIdsByVersionId);
      if (restoreFocus) moveControlToRestoreRef.current = activityVersionId;
      setPendingMoves((current) =>
        current && current.base === columns
          ? { base: columns, entries: [...current.entries, { activityVersionId, destination }] }
          : { base: columns, entries: [{ activityVersionId, destination }] },
      );
      setColumnKey(destination);
      setAnnouncement(`Moved activity to ${destinationLabel}.`);
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Unable to move activity.");
    }
  }

  async function saveTopicAction(topicVersionId: Id, action: "introduced" | "practiced" | "assessed") {
    if (!selected) return;
    const current = actions.get(selected.id) ?? [];
    const exists = current.some((entry) => entry.topicVersionId === topicVersionId && entry.action === action);
    const replacement = exists
      ? current.filter((entry) => !(entry.topicVersionId === topicVersionId && entry.action === action))
      : [...current, { topicVersionId, action, notes: null }];
    try {
      const saved = await redesignApi.replaceActivityTopicActions(selected.id, replacement.map((entry) => ({ topicVersionId: entry.topicVersionId, action: entry.action, notes: entry.notes })));
      setActions((prior) => new Map(prior).set(selected.id, saved));
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Unable to save Topic action.");
    }
  }

  async function saveScopes(nextScopes: Array<{ learningModuleId: Id; emphasis?: string | null; notes?: string | null }>) {
    if (!selected) return;
    try {
      const saved = await redesignApi.replaceActivityLmScope(selected.id, nextScopes);
      setScopesByVersionId((prior) => new Map(prior).set(selected.id, saved));
      setScopedVersionIds((prior) => {
        const next = new Set(prior);
        if (saved.length) next.add(selected.id); else next.delete(selected.id);
        return next;
      });
      setAnnouncement(saved.length ? "Learning-module scope saved." : "Learning-module scope removed.");
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : "Unable to save learning-module scope.");
    }
  }

  async function addScope() {
    if (!newScopeLearningModuleId) return;
    await saveScopes([...selectedScopes.map((scope) => ({ learningModuleId: scope.learningModuleId, emphasis: scope.emphasis, notes: scope.notes })), { learningModuleId: newScopeLearningModuleId, emphasis: newScopeEmphasis || null, notes: newScopeNotes || null }]);
    setNewScopeLearningModuleId("");
    setNewScopeEmphasis("");
    setNewScopeNotes("");
  }

  return <section id="activity-board" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="activity-board-heading">
    <div className="flex items-center justify-between gap-3"><div><h2 id="activity-board-heading" className="text-lg font-semibold text-slate-900">Activity board</h2><p className="mt-1 text-sm text-slate-600">Place meetings and coursework in modules; projects and exams can remain cross-cutting.</p></div></div>
    {!hasBoard && !loadFailed ? <p role="status" className="mt-3 text-sm text-slate-600">Loading Activity board…</p> : null}
    {loadFailed ? <div className="mt-3">
      <p role="alert" className="text-sm text-rose-800">Unable to load the Activity board.</p>
      <ActionNotice action={{ label: "Retry Activity board", onClick: () => setRetry((value) => value + 1) }} />
    </div> : null}
    {hasBoard ? <>
    <p aria-live="polite" className="sr-only">{announcement}</p>
    {narrow && (currentColumn ? (
      <label className="mt-4 block text-sm font-medium md:hidden">
        Board column
        <select value={currentColumn.key} onChange={event => setColumnKey(event.target.value)}
          className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2">
          {populated.map(column => <option key={column.key} value={column.key}>{column.label}</option>)}
        </select>
      </label>
    ) : <p className="mt-4 text-sm text-slate-600 md:hidden">No Activities yet.</p>)}
    <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
      {(narrow ? populated.filter(column => column === currentColumn) : displayColumns).map((column) => <div key={column.key} role="region" aria-label={column.label} tabIndex={0} className="w-full shrink-0 break-words rounded-xl bg-slate-50 p-3 md:max-h-96 md:w-64 md:overflow-y-auto" onDragOver={(event) => event.preventDefault()} onDrop={() => { if (draggedVersionId) void move(draggedVersionId, column.key); }}>
        <p className="text-sm font-semibold text-slate-800">{column.label}</p>
        <div className="mt-2 space-y-2">{column.activityVersionIds.map((versionId) => {
          const version = [...versions.values()].find((candidate) => candidate?.id === versionId);
          if (!version) return null;
          return <article key={versionId} draggable onDragStart={() => setDraggedVersionId(versionId)} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm focus-within:ring-2 focus-within:ring-sky-500">
            <button type="button" ref={(element) => { if (element) cardButtonRefs.current.set(version.activityId, element); else cardButtonRefs.current.delete(version.activityId); }} onClick={() => selectActivity(version)} className="w-full text-left"><span className="block text-sm font-medium text-slate-900">{version.title}</span><span className="block text-xs text-slate-500">{version.detail.behaviorFamily}</span></button>
            {version.detail.behaviorFamily !== "meeting" ? <EffortSummary range={effectiveEffort(version.detail, null)} sizes={effortSizes} /> : null}
            <label className="mt-2 block text-xs text-slate-600">
              Move to
              <select
                ref={element => {
                  if (element) moveControlRefs.current.set(versionId, element);
                  else moveControlRefs.current.delete(versionId);
                }}
                aria-label={`Move ${version.title} to`}
                className="mt-1 block w-full rounded border border-slate-300 p-1"
                value={column.key}
                onChange={event => void move(versionId, event.target.value, true)}
              >
                {displayColumns.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
            </label>
          </article>;
        })}</div>
      </div>)}
    </div>
    {selected ? <aside className="mt-5 rounded-xl border border-sky-200 bg-sky-50 p-4" aria-label="Activity detail">
      <div className="flex items-start justify-between gap-3"><h3 ref={detailHeadingRef} tabIndex={-1} className="font-semibold text-slate-900">{selected.title}</h3><button type="button" aria-label="Close Activity detail" onClick={closeDetail} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700">Close</button></div><p className="text-sm text-slate-600">Choose where students are introduced to, practice, or are assessed on each Topic.</p>
      <p className="mt-1 text-xs text-slate-600">I = Introduce · P = Practice · A = Assess</p>
      {!editedTopicId ? <div className="mt-2"><label className="block text-sm text-slate-700">Filter Topics<input type="search" role="searchbox" aria-label="Filter Topics" value={topicFilter} onChange={(event) => setTopicFilter(event.target.value)} placeholder="Title, code, or category" className="mt-1 block w-full max-w-sm rounded border border-slate-300 bg-white p-2" /></label>{filterText ? <p role="status" className="mt-1 text-xs text-slate-600">{filteredTopics.length ? `Showing ${filteredTopics.length} of ${actionableTopics.length} Topics` : `No Topic matches “${topicFilter.trim()}”.`}</p> : null}</div> : null}
      <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
        {shownTopics.map(topic => {
          const topicVersionId = topic.currentVersionId;
          if (!topicVersionId) return null;
          const occurrences = actions.get(selected.id)?.filter(entry => entry.topicVersionId === topicVersionId) ?? [];
          return (
            <div key={topic.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-40 text-slate-800">{topicTitle(topic)}</span>
              {(["introduced", "practiced", "assessed"] as const).map(action => {
                const label = `${actionLabels[action]} ${topicTitle(topic)}`;
                return (
                  <button key={action} type="button" aria-label={label} title={label}
                    aria-pressed={occurrences.some(entry => entry.action === action)}
                    onClick={() => void saveTopicAction(topicVersionId, action)}
                    className="rounded border border-slate-300 px-2 py-1 text-xs aria-pressed:bg-slate-900 aria-pressed:text-white">
                    {actionLabels[action]}
                  </button>
                );
              })}
              {occurrences.flatMap(entry => entry.siblings).map(sibling => (
                <button key={`${sibling.activityVersionId}-${sibling.action}`} type="button" onClick={() => {
                  focusDetailOnSelectRef.current = true;
                  setColumnKey(null);
                  setSelectedVersionId(sibling.activityVersionId);
                }} className="text-xs text-amber-700 underline">
                  Also {sibling.action}: {sibling.activityStableCode}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {editedTopicId ? <button className="mt-2 text-sm underline" type="button" onClick={() => setEditedTopicId(null)}>Show all Topic actions</button> : null}
      <ActivityEffortEditor topicActions={actions.get(selected.id) ?? []} learningModuleScopes={scopesByVersionId.get(selected.id) ?? []} effortSettingsRevision={props.effortSettingsRevision} key={selected.id} courseId={props.courseId} version={selected} onSaved={(saved) => { setActivityIdsByVersionId((prior) => ({ ...prior, [saved.id]: saved.activityId })); setVersions((current) => new Map(current).set(saved.activityId, saved)); setActions((prior) => new Map(prior).set(saved.id, prior.get(selected.id) ?? [])); setScopesByVersionId((prior) => new Map(prior).set(saved.id, prior.get(selected.id) ?? [])); setScopedVersionIds((prior) => { const next = new Set(prior); if (selectedScopes.length) next.add(saved.id); return next; }); setSelectedVersionId(saved.id); setAnnouncement("Effort saved in a new Activity version."); }} />
      <section className="mt-5 border-t border-sky-200 pt-4" aria-labelledby="learning-module-scope-heading">
        <h4 id="learning-module-scope-heading" className="font-semibold text-slate-900">Learning-module scope</h4>
        <p className="mt-1 text-sm text-slate-600">Scopes make an activity cross-cutting across learning modules.</p>
        {selectedScopes.length ? <ul className="mt-2 space-y-2">{selectedScopes.map((scope) => { const learningModule = props.learningModules.find((candidate) => candidate.id === scope.learningModuleId); const title = props.currentVersionsByLearningModuleId.get(scope.learningModuleId)?.title ?? learningModule?.stableCode ?? scope.learningModuleId; return <li key={scope.id} className="flex items-start justify-between gap-2 rounded border border-sky-200 bg-white p-2 text-sm"><span><span className="font-medium text-slate-800">{title}</span>{scope.emphasis ? <span className="block text-slate-600">Emphasis: {scope.emphasis}</span> : null}{scope.notes ? <span className="block text-slate-600">Notes: {scope.notes}</span> : null}</span><button type="button" aria-label={`Remove ${title} learning-module scope`} onClick={() => void saveScopes(selectedScopes.filter((entry) => entry.id !== scope.id).map((entry) => ({ learningModuleId: entry.learningModuleId, emphasis: entry.emphasis, notes: entry.notes })))} className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700">Remove</button></li>; })}</ul> : <p className="mt-2 text-sm text-slate-600">No learning-module scopes yet.</p>}
        <div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="text-sm text-slate-700">Learning module<select ref={scopePickerRef} aria-label="Add learning-module scope" value={newScopeLearningModuleId} onChange={(event) => setNewScopeLearningModuleId(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 bg-white p-2"><option value="">Choose a module</option>{availableScopeModules.map((module) => <option key={module.id} value={module.id}>{props.currentVersionsByLearningModuleId.get(module.id)?.title ?? module.stableCode}</option>)}</select></label><label className="text-sm text-slate-700">Emphasis<input aria-label="Scope emphasis" value={newScopeEmphasis} onChange={(event) => setNewScopeEmphasis(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" /></label><label className="text-sm text-slate-700 sm:col-span-2">Notes<textarea aria-label="Scope notes" value={newScopeNotes} onChange={(event) => setNewScopeNotes(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2" rows={2} /></label></div>
        <button type="button" disabled={!newScopeLearningModuleId} onClick={() => void addScope()} className="mt-2 rounded bg-sky-700 px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-slate-300">Add scope</button>
      </section>
    </aside> : null}
    <div className="mt-5 border-t border-slate-200 pt-4">
      <h3 className="font-semibold text-slate-900">Topic flow</h3>
      <p className="mt-1 text-xs text-slate-600">Ordered by Learning Module sequence, then Activity sequence. Findings are advisory and never block edits.</p>
      <p role="status" className="mt-1 text-sm text-slate-700">{findingCount === 0 ? "No flow findings." : `${findingCount} flow ${findingCount === 1 ? "finding" : "findings"}`}</p>
      <ul className="mt-2 grid gap-x-6 gap-y-1 xl:grid-cols-2">
        {props.topics.map((topic) => {
          const occurrences = flowByTopic.get(topic.id) ?? [];
          const title = topicTitle(topic);
          return <li key={topic.id} aria-label={title} className="min-w-0 border-b border-slate-100 py-2 text-sm sm:grid sm:grid-cols-[minmax(8rem,1fr)_2fr] sm:gap-3">
            <span className="block font-medium text-slate-800">{title}</span>
            {occurrences.length ? <div className="text-slate-700">
              <ol className="flex flex-wrap gap-x-1">{occurrences.map((item) =>
                <li key={`${item.columnKey}-${item.activityVersionId}-${item.action}`} className="[&:not(:first-child)]:before:mr-1 [&:not(:first-child)]:before:content-['→']">{`${item.columnLabel}: ${item.activityTitle} (${item.action[0]!.toUpperCase()})`}</li>)}</ol>
              {findingsByTopic.get(topic.id)?.map((finding) => <p key={finding.kind} className="mt-1 text-amber-800">{describeTopicFlowFinding(finding, title)}</p>)}
            </div> :
              editableActivities.length && topic.currentVersionId ? <ActionNotice action={{
                label: "No activity placement",
                expanded: placementTopicId === topic.id,
                onClick: () => setPlacementTopicId(placementTopicId === topic.id ? null : topic.id),
              }} /> : <ActionNotice title="No activity placement" reason={topic.currentVersionId
                ? "This Course has no Activities to place this Topic in."
                : "This Topic needs a saved version before an Activity can use it."} />}
            {placementTopic?.id === topic.id ? <label className="mt-2 block sm:col-span-2">
              <span className="block font-medium">Activity for {title}</span>
              <select ref={focusOnMount} className="mt-1 w-full rounded border border-slate-300 bg-white p-2" value="" onChange={(event) => {
                if (!event.target.value) return;
                focusDetailOnSelectRef.current = true;
                setColumnKey(null);
                setEditedTopicId(topic.id);
                setSelectedVersionId(event.target.value);
                setPlacementTopicId(null);
              }}>
                <option value="">Choose an Activity</option>
                {editableActivities.map((version) => <option key={version.id} value={version.id}>{version.title}</option>)}
              </select>
            </label> : null}
          </li>;
        })}
      </ul>
    </div>
    </> : null}
  </section>;
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
