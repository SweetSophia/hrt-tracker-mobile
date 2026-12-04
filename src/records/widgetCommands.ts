import { localPlanDay } from '../utils/planOccurrences';
import {
    resolveWidgetSlot,
    widgetRemovalId,
    widgetUndoIds,
    type WidgetMutation,
    type WidgetResult,
} from '../utils/doseWidgets';
import { planEdit, planOccurrenceEdit, readRecordState, stagePlanAndEvents } from './commands';
import { planRecordOperation, type RecordContext, type RecordPlan } from './snapshot';

/** Re-run against the controller's queued snapshot, including after a concurrent Overview edit or backup restore. */
export function planWidgetMutation(
    context: RecordContext,
    action: WidgetMutation,
    eventId: string,
    now: number,
): RecordPlan<WidgetResult> {
    const unchanged = (result: WidgetResult) => planRecordOperation(context, () => result);
    if (context.scope.backend !== 'offline') return unchanged('stale');
    const { plan, events } = readRecordState(context);
    const match = resolveWidgetSlot(context.scope.mode, plan, events, now, action);
    if (!match) return unchanged('stale');
    const { item, row, reviewAt } = match;

    if (action.kind === 'undo') {
        if (!action.eventId || row.event?.id !== action.eventId) return unchanged('stale');
        const ids = widgetUndoIds(item, row, events);
        if (!ids) return unchanged('stale');
        const outcomes = item.outcomes?.filter(o => o.slot !== row.slot);
        const unlinked = planEdit(context, { kind: 'plan', action: 'upsert', records: [{ ...item, outcomes }] }, now);
        const deleted = planEdit(context, { kind: 'events', action: 'delete', ids }, now);
        return stagePlanAndEvents(context, [...unlinked.changes, ...deleted.changes], 'saved');
    }
    if (row.status !== 'pending' || row.scheduledEvent) return unchanged('stale');
    const today = localPlanDay(now);
    // A nominal slot carried across midnight by a clock change still waits until it is due.
    if (row.ms > now && (row.day !== today || localPlanDay(row.ms) !== today)) return unchanged('stale');
    const needsReview = reviewAt !== null && reviewAt <= now;
    switch (action.kind) {
        case 'log':
            if (needsReview) return unchanged('review');
            break;
        case 'skip':
            if (!needsReview) return unchanged('stale');
            break;
        case 'record-earlier': {
            const actual = action.takenAt;
            if (
                !needsReview ||
                actual === undefined ||
                !Number.isSafeInteger(actual) ||
                actual > now ||
                localPlanDay(actual) !== localPlanDay(row.ms)
            )
                return unchanged('stale');
            break;
        }
        default:
            return unchanged('stale');
    }
    const edit = planOccurrenceEdit(
        context,
        item.id,
        row.slot,
        action.kind === 'skip'
            ? { kind: 'skip' }
            : {
                  kind: 'take',
                  eventId,
                  removalId: widgetRemovalId(eventId),
                  widgetTakenAt: action.kind === 'record-earlier' ? action.takenAt : now,
              },
        now,
    );
    return { changes: edit.changes, result: edit.result === null ? 'stale' : 'saved' };
}
