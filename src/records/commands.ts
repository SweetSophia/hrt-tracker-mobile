import { isPlausibleBirthYear, type DoseEvent, type LabResult } from '../domain/engine';
import { patchEntriesWithReplacements } from '../domain/shared/patch';
import { activeFromSnapshot } from './index';
import { planRecordOperation, type RecordContext, type RecordPlan } from './snapshot';
import {
    buildExportPayloadFromStorage,
    modeKeyFor,
    nsFor,
    readTombstonesFromStorage,
    writeTombstonesToStorage,
    type DoseTemplate,
    type QuickDose,
    type StorageLike,
} from '../utils/backupState';
import { mergeImportedDataToStorage, processImportedDataToStorage } from '../utils/backupImport';
import { createWidgetUndoReceipt } from '../utils/doseWidgets';
import { normalizeSupply, type Supply } from '../utils/regimen';
import { adjustedPlanEvent, canEditPlanDose, planEvent, type PlanDoseAdjustment, type PlanItem } from '../utils/plan';
import { planAgenda } from '../utils/planOccurrences';
import type { RecordKind } from '../utils/syncMerge';

const suffixes = {
    events: 'events',
    labResults: 'lab-results',
    doseTemplates: 'dose-templates',
    quickDoses: 'quick-doses',
    supplies: 'supplies',
    plan: 'plan',
} as const;
type ListKind = keyof typeof suffixes;
type Item = DoseEvent | LabResult | DoseTemplate | QuickDose | Supply | PlanItem;
export type RecordEdit =
    | { kind: ListKind; action: 'add' | 'update' | 'upsert'; records: readonly Item[] }
    | { kind: ListKind; action: 'delete'; ids: readonly string[] }
    | { kind: ListKind; action: 'clear' }
    | {
          kind: 'scalar';
          key: 'weight' | 'birth-year' | 'pk-params' | 'cal-method' | 'cal-history-mode' | 'age-beta';
          value: unknown;
      };

export function readRecordState(context: RecordContext) {
    return planRecordOperation(context, storage => {
        const active = activeFromSnapshot(storage, context);
        const year = Number(storage.getItem(nsFor(context.scope.owner, 'birth-year')));
        return {
            ...active,
            supplies: active.supplies.map(normalizeSupply).filter((s): s is Supply => s !== null),
            birthYear: isPlausibleBirthYear(year) ? year : null,
            ageBeta: storage.getItem(nsFor(context.scope.owner, 'age-beta')) === 'true',
        };
    }).result;
}
function scalar(storage: StorageLike, owner: string, key: string, value: unknown, now: number) {
    if (value === null) storage.removeItem(nsFor(owner, key));
    else storage.setItem(nsFor(owner, key), key === 'pk-params' ? JSON.stringify(value) : String(value));
    const stamp = ['cal-method', 'cal-history-mode', 'age-beta'].includes(key) ? 'model-settings-at' : `${key}-at`;
    storage.setItem(nsFor(owner, stamp), String(now));
}
export function planEdit(context: RecordContext, edit: RecordEdit, now: number) {
    if (!Number.isSafeInteger(now) || now <= 0) throw new Error('Invalid operation clock');
    return planRecordOperation(context, storage => {
        const { owner, mode } = context.scope;
        if (edit.kind === 'scalar') return scalar(storage, owner, edit.key, edit.value, now);
        const active = readRecordState(context);
        const previous: readonly Item[] = active[edit.kind];
        const syncKind = (['events', 'labResults', 'doseTemplates'] as string[]).includes(edit.kind);
        const tombstones = readTombstonesFromStorage(storage, owner, mode);
        const kind = edit.kind as RecordKind;
        let next: readonly Item[];
        if (edit.action === 'delete' || edit.action === 'clear') {
            const ids = new Set(edit.action === 'clear' ? previous.map(record => record.id) : edit.ids);
            next = previous.filter(record => !ids.has(record.id));
            if (syncKind) for (const id of ids) if (id) tombstones[kind][id] = now;
        } else {
            const records = edit.records.map(record => (syncKind ? { ...record, updatedAt: now } : record));
            if (edit.action === 'add') next = [...previous, ...records];
            else {
                const replacements = new Map(records.map(record => [record.id, record]));
                next = previous.map(record => replacements.get(record.id) ?? record);
                if (edit.action === 'upsert') {
                    const existing = new Set(previous.map(record => record.id));
                    next = [...next, ...records.filter(record => !existing.has(record.id))];
                }
            }
            if (syncKind && edit.action !== 'update') for (const record of records) delete tombstones[kind][record.id];
        }
        storage.setItem(modeKeyFor(owner, mode, suffixes[edit.kind]), JSON.stringify(next));
        if (syncKind) writeTombstonesToStorage(storage, owner, mode, tombstones, now);
        if (edit.kind === 'plan') {
            storage.setItem(modeKeyFor(owner, mode, 'plan-at'), String(now));
            if (mode === 'transfem') storage.removeItem(nsFor(owner, 'cpa-plan'));
        }
    });
}

/** Save user edits with the outcome and Undo state confirmed ahead of this write. */
export function planItemSave(context: RecordContext, item: PlanItem, now: number) {
    const current = readRecordState(context).plan.find(candidate => candidate.id === item.id);
    const sameMedication = current?.route === item.route && current.ester === item.ester;
    const command = {
        ...item,
        outcomes: current ? current.outcomes : item.outcomes,
        quickWidgetUndo: sameMedication ? current.quickWidgetUndo : undefined,
    };
    return planEdit(context, { kind: 'plan', action: 'upsert', records: [command] }, now);
}

/** Resolve all replacements against the queued snapshot and commit both sides of each change together. */
export function planPatchReplacement(
    context: RecordContext,
    applications: readonly DoseEvent[],
    removalIds: readonly string[],
    now: number,
) {
    if (removalIds.length !== applications.length) throw new Error('Expected one removal ID per application');
    const existing = readRecordState(context).events;
    const existingIds = new Set(existing.map(event => event.id));
    const pending = applications
        .map((event, i) => ({ event, removalId: removalIds[i] }))
        .filter(({ event }) => !existingIds.has(event.id));
    if (!pending.length) return { ...planRecordOperation(context, () => [] as string[]), records: [] as DoseEvent[] };
    const records = patchEntriesWithReplacements(
        existing,
        pending.map(p => p.event),
        pending.map(p => p.removalId),
    );
    for (const record of records) {
        if (existingIds.has(record.id)) throw new Error('Duplicate patch record ID');
        existingIds.add(record.id);
    }
    const { changes } = planEdit(context, { kind: 'events', action: 'add', records }, now);
    return { changes, result: records.map(record => record.id), records };
}

type TakePlanDose = {
    /** Actual dose time for a widget log. The write and its Undo receipt use the commit clock. */
    widgetTakenAt?: number;
    kind: 'take';
    eventId: string;
    removalId: string;
    adjustment?: PlanDoseAdjustment;
};
export type PlanOccurrenceAction = TakePlanDose | { kind: 'skip' | 'restore' };

export function takePlanDose(
    context: RecordContext,
    item: PlanItem,
    events: DoseEvent[],
    action: TakePlanDose,
    now: number,
) {
    if (events.some(event => event.id === action.eventId)) return null;
    const takenAt = action.widgetTakenAt ?? now;
    const event = action.adjustment
        ? adjustedPlanEvent(item, action.eventId, takenAt, action.adjustment)
        : planEvent(item, action.eventId, takenAt);
    if (!event) return null;
    return item.replacePreviousPatch
        ? planPatchReplacement(context, [event], [action.removalId], now)
        : {
              ...planEdit(context, { kind: 'events', action: 'add', records: [event] }, now),
              result: [event.id],
              records: [event],
          };
}

/** Recheck the queued snapshot before staging a dose or changing the slot outcome. */
export function planOccurrenceEdit(
    context: RecordContext,
    itemId: string,
    slot: string | null,
    action: PlanOccurrenceAction,
    now: number,
) {
    const active = readRecordState(context);
    const item = active.plan.find(candidate => candidate.id === itemId);
    const unchanged = () => planRecordOperation(context, () => null);
    if (!item) return unchanged();
    const placement = action.kind === 'take' ? action.adjustment?.placement : undefined;
    if (placement && (placement.kind === 'slot' ? placement.slot : null) !== slot) return unchanged();

    if (slot === null) {
        if (action.kind !== 'take' || !placement || !canEditPlanDose(item, active.events, now, placement)) {
            return unchanged();
        }
        return takePlanDose(context, item, active.events, action, now) ?? unchanged();
    }

    const row = planAgenda(item, active.events, now)?.today.find(candidate => candidate.slot === slot);
    if (row?.scheduledEvent || row?.status !== (action.kind === 'restore' ? 'skipped' : 'pending')) {
        return unchanged();
    }

    const dose = action.kind === 'take' ? takePlanDose(context, item, active.events, action, now) : null;
    if (action.kind === 'take' && !dose) return unchanged();

    const outcomes = (item.outcomes ?? []).filter(outcome => outcome.slot !== slot);
    if (action.kind !== 'restore') {
        outcomes.push({
            slot,
            eventId: action.kind === 'take' ? action.eventId : null,
            ...(action.kind === 'take' && action.widgetTakenAt !== undefined && dose
                ? {
                      widgetUndo: createWidgetUndoReceipt(now, dose.records),
                  }
                : {}),
        });
    }
    const update = planEdit(context, { kind: 'plan', action: 'upsert', records: [{ ...item, outcomes }] }, now);
    return stagePlanAndEvents(context, [...update.changes, ...(dose?.changes ?? [])], dose?.result ?? []);
}

export function stagePlanAndEvents<T>(context: RecordContext, staged: RecordPlan<unknown>['changes'], result: T) {
    // Plan and event edits touch disjoint keys within the same record namespace.
    return planRecordOperation(context, storage => {
        for (const change of staged) {
            for (const key of change.removes) storage.removeItem(key);
            for (const [key, value] of Object.entries(change.puts)) storage.setItem(key, value);
        }
        return result;
    });
}

/** Copy untrusted input and allocate nondeterministic defaults once, before planning. */
export function prepareLegacyImport(raw: unknown, now: number, newId: () => string): unknown {
    const input = structuredClone(raw);
    const records = (items: unknown, templates = false) =>
        Array.isArray(items)
            ? items.map(item => {
                  if (!item || typeof item !== 'object') return item;
                  return {
                      ...item,
                      id: typeof item.id === 'string' ? item.id : newId(),
                      ...(templates ? { createdAt: Number.isFinite(item.createdAt) ? item.createdAt : now } : {}),
                  };
              })
            : items;
    if (Array.isArray(input)) return records(input);
    if (!input || typeof input !== 'object') return input;
    const block = (value: unknown) => {
        if (!value || typeof value !== 'object') return;
        const obj = value as Record<string, unknown>;
        for (const key of ['events', 'labResults', 'doseTemplates'])
            if (Object.hasOwn(obj, key)) obj[key] = records(obj[key], key === 'doseTemplates');
    };
    block(input);
    const modes = (input as { modes?: Record<string, unknown> }).modes;
    if (modes && typeof modes === 'object') for (const mode of ['transfem', 'transmasc']) block(modes[mode]);
    return input;
}
export function planLegacyImport(
    context: RecordContext,
    prepared: unknown,
    strategy: 'merge' | 'replace',
    now: number,
) {
    return planRecordOperation(context, storage => {
        const active = readRecordState(context);
        const { owner, mode } = context.scope;
        const target = { storage, owner, mode, active };
        const result =
            strategy === 'merge'
                ? mergeImportedDataToStorage(prepared, target, { now })
                : processImportedDataToStorage(prepared, target, { now });
        for (const kind of ['events', 'labResults', 'doseTemplates'] as const) {
            if (result[kind] !== undefined)
                storage.setItem(
                    modeKeyFor(owner, mode, suffixes[kind]),
                    JSON.stringify(strategy === 'merge' ? [...active[kind], ...result[kind]] : result[kind]),
                );
        }
        if (result.weight !== undefined) scalar(storage, owner, 'weight', result.weight, now);
        if (result.birthYear !== undefined) scalar(storage, owner, 'birth-year', result.birthYear, now);
        if ('pkParams' in result && result.pkParams !== undefined)
            scalar(storage, owner, 'pk-params', result.pkParams, now);
        return result;
    });
}

/** Bind consent to both the scope and exact confirmed contents, including preferences. */
export function reviewBinding({ scope, snapshots }: RecordContext): string {
    const contents = Object.keys(snapshots)
        .sort()
        .map(namespace => {
            const { revision, entries } = snapshots[namespace];
            const records = Object.keys(entries)
                .sort()
                .map(key => [key, entries[key]]);
            return [namespace, revision, records];
        });
    return JSON.stringify([scope.backend, scope.owner, scope.mode, contents]);
}
export function assertReview(context: RecordContext, binding: string): void {
    if (reviewBinding(context) !== binding) throw new Error('Records changed; review the import again.');
}

export function exportRecordState(context: RecordContext) {
    return planRecordOperation(context, storage =>
        buildExportPayloadFromStorage(storage, context.scope.owner, context.scope.mode, readRecordState(context)),
    ).result;
}
