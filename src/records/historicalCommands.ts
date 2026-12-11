import { patchRemovalPairs } from '../domain/shared/patch';
import { Route, type DoseEvent } from '../domain/types';
import { MAX_IMPORT_ENTRIES, readTombstonesFromStorage } from '../utils/backupState';
import {
    buildHistoricalDosePreview,
    historicalPatchConflict,
    needsHistoricalPatchEnd,
    recordsFromHistoricalRows,
    type HistoricalDoseChoices,
    type HistoricalDosePeriod,
    type HistoricalDosePreview,
} from '../utils/historicalDoses';
import { pruneTombstoneMap } from '../utils/sync/tombstones';
import { TOMBSTONE_MAX_PER_KIND } from '../utils/sync/types';
import { planEdit, readRecordState, reviewBinding } from './commands';
import { recordNamespace } from './scope';
import { planRecordOperation, RecordOperationDeclined, type RecordContext } from './snapshot';

const HOUR_MS = 3_600_000;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const historyScope = ({ scope }: RecordContext) => `${recordNamespace(scope)}:${scope.mode}`;

interface PriorRemoval {
    readonly event: DoseEvent;
    readonly application?: DoseEvent;
}

export interface HistoricalDoseReview {
    readonly scope: string;
    readonly binding: string;
    readonly zone: string;
    readonly preview: HistoricalDosePreview;
    readonly priorRemovals: ReadonlyMap<string, PriorRemoval>;
}

export interface HistoricalDoseBatch extends Omit<HistoricalDoseReview, 'preview'> {
    readonly id: string;
    readonly savedAt: number;
    readonly records: readonly DoseEvent[];
}

export class HistoricalReviewChanged extends RecordOperationDeclined {
    constructor() {
        super('History changed; review the past doses again.');
    }
}

function canKeepUndoTombstones(context: RecordContext, additions: number, now: number): boolean {
    const { owner, mode } = context.scope;
    const existing = planRecordOperation(
        context,
        storage => readTombstonesFromStorage(storage, owner, mode).events,
    ).result;
    return Object.keys(pruneTombstoneMap(existing, now)).length + additions <= TOMBSTONE_MAX_PER_KIND;
}

function priorRemovals(
    events: DoseEvent[],
    periods: readonly HistoricalDosePeriod[],
): ReadonlyMap<string, PriorRemoval> {
    const previous = new Map<string, PriorRemoval>();
    if (!periods.some(period => period.dose.route === Route.patchApply)) return previous;
    const pairs = patchRemovalPairs(events);
    for (const event of events) {
        if (event.route === Route.patchRemove) previous.set(event.id, { event, application: pairs.get(event) });
    }
    return previous;
}

export function reviewHistoricalDoses(
    context: RecordContext,
    periods: readonly HistoricalDosePeriod[],
    choices: HistoricalDoseChoices,
    reviewedAtMs: number,
): HistoricalDoseReview {
    const { events } = readRecordState(context);
    let preview = buildHistoricalDosePreview(periods, events, reviewedAtMs, choices);
    if (preview.ok) {
        const additions = preview.rows.reduce(
            (total, row) => total + (row.status === 'ready' ? (row.removalTimeMs === undefined ? 1 : 2) : 0),
            0,
        );
        if (additions && events.length + additions > MAX_IMPORT_ENTRIES)
            preview = { ok: false, reason: 'history_limit' };
        else if (additions && !canKeepUndoTombstones(context, additions, reviewedAtMs))
            preview = { ok: false, reason: 'undo_limit' };
    }
    return {
        scope: historyScope(context),
        binding: reviewBinding(context),
        zone: timeZone(),
        preview,
        priorRemovals: preview.ok ? priorRemovals(events, periods) : new Map(),
    };
}

/** Allocate a batch and its record IDs once, so an uncertain save can be retried safely. */
export function prepareHistoricalBatch(
    review: HistoricalDoseReview,
    newId: () => string,
    savedAt: number,
): HistoricalDoseBatch {
    if (!review.preview.ok) throw new Error('Review the historical period before saving.');
    if (review.preview.reassignsPatchRemoval) throw new Error('An existing patch removal would be reassigned.');
    if (review.preview.rows.some(needsHistoricalPatchEnd))
        throw new Error('Every reconstructed patch needs a wear duration or removal time.');
    const id = newId();
    const records = recordsFromHistoricalRows(review.preview.rows, newId).map(event => ({
        ...event,
        reconstructedBatchId: id,
        updatedAt: savedAt,
    }));
    if (!records.length || new Set(records.map(record => record.id)).size !== records.length)
        throw new Error('Invalid historical dose batch.');
    const { scope, binding, zone, priorRemovals } = review;
    return { scope, binding, zone, priorRemovals, id, savedAt, records };
}

function sameSavedDose(saved: DoseEvent | undefined, reviewed: DoseEvent): boolean {
    return (
        !!saved &&
        saved.id === reviewed.id &&
        saved.reconstructedBatchId === reviewed.reconstructedBatchId &&
        saved.updatedAt === reviewed.updatedAt &&
        saved.timeH === reviewed.timeH &&
        saved.route === reviewed.route &&
        saved.ester === reviewed.ester &&
        saved.doseMG === reviewed.doseMG &&
        saved.patchApplicationId === reviewed.patchApplicationId &&
        Object.keys(saved.extras ?? {}).length === Object.keys(reviewed.extras ?? {}).length &&
        Object.entries(saved.extras ?? {}).every(
            ([key, value]) => reviewed.extras?.[key as keyof DoseEvent['extras']] === value,
        )
    );
}

function findBatchRecords(events: DoseEvent[], ids: ReadonlySet<string>): Map<string, DoseEvent> {
    const records = new Map<string, DoseEvent>();
    for (const event of events) {
        if (!ids.has(event.id)) continue;
        if (records.has(event.id)) throw new HistoricalReviewChanged();
        records.set(event.id, event);
    }
    return records;
}

export function planHistoricalBatch(context: RecordContext, batch: HistoricalDoseBatch, now: number) {
    if (historyScope(context) !== batch.scope) throw new HistoricalReviewChanged();
    const { events } = readRecordState(context);
    const ids = new Set(batch.records.map(record => record.id));
    const present = findBatchRecords(events, ids);
    if (batch.records.every(record => sameSavedDose(present.get(record.id), record)))
        return planRecordOperation(context, () => undefined);
    if (
        batch.zone !== timeZone() ||
        reviewBinding(context) !== batch.binding ||
        present.size > 0 ||
        batch.records.some(record => Math.round(record.timeH * HOUR_MS) > now) ||
        events.length + batch.records.length > MAX_IMPORT_ENTRIES ||
        !canKeepUndoTombstones(context, batch.records.length, now) ||
        historicalPatchConflict(events, batch.records)
    )
        throw new HistoricalReviewChanged();
    return planEdit(context, { kind: 'events', action: 'add', records: batch.records }, batch.savedAt);
}

function keptPatchRemovalsStayValid(
    events: DoseEvent[],
    ids: ReadonlySet<string>,
    previous: HistoricalDoseBatch['priorRemovals'],
): boolean {
    const remaining = events.filter(event => !ids.has(event.id));
    const before = patchRemovalPairs(events);
    const after = patchRemovalPairs(remaining);
    // Removing an application can shift the matches of later removals too.
    // Every surviving removal must keep its match or recover its original one.
    return remaining.every(removal => {
        if (removal.route !== Route.patchRemove) return true;
        if (removal.patchApplicationId && ids.has(removal.patchApplicationId)) return false;
        const application = after.get(removal);
        if (before.get(removal) === application) return true;
        const prior = previous.get(removal.id);
        return (
            !!prior &&
            sameSavedDose(prior.event, removal) &&
            (application ? sameSavedDose(prior.application, application) : prior.application === undefined)
        );
    });
}

export function planUndoHistoricalBatch(context: RecordContext, batch: HistoricalDoseBatch, now: number) {
    if (historyScope(context) !== batch.scope) throw new HistoricalReviewChanged();
    const events = readRecordState(context).events;
    const ids = new Set(batch.records.map(record => record.id));
    const present = findBatchRecords(events, ids);
    if (!present.size) return planRecordOperation(context, () => undefined);
    if (
        batch.records.some(record => !sameSavedDose(present.get(record.id), record)) ||
        !canKeepUndoTombstones(context, batch.records.length, now) ||
        (batch.records.some(record => record.route === Route.patchApply) &&
            !keptPatchRemovalsStayValid(events, ids, batch.priorRemovals))
    )
        throw new HistoricalReviewChanged();
    return planEdit(context, { kind: 'events', action: 'delete', ids: [...ids] }, now);
}
