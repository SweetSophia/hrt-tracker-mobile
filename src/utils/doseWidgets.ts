import { v5 as uuidv5 } from 'uuid';
import { Route, type DoseEvent, type HRTMode } from '../domain/types';
import type { PlanItem } from './plan';
import {
    followingPlanDay,
    localPlanDay,
    nextClockSlot,
    planAgenda,
    planClockSeries,
    type PlanOccurrenceRow,
} from './planOccurrences';

export interface DoseWidgetAction {
    token: string;
    key: string;
    slot: string;
    kind: 'log' | 'review' | 'undo' | 'edit';
    eventId?: string;
}

export interface WidgetMutation {
    key: string;
    slot: string;
    kind: 'log' | 'undo' | 'skip' | 'record-earlier';
    eventId?: string;
    takenAt?: number;
}

export type WidgetResult = 'saved' | 'review' | 'stale' | 'failed';

interface WidgetRow {
    slot: string;
    ms: number;
    reviewAt: number | null;
    state: 'pending' | 'logged' | 'skipped' | 'scheduled';
    eventId?: string;
    eventAt?: number;
    undoable?: boolean;
}

const WIDGET_NAMESPACE = 'd3d74574-f139-4ffb-94bc-87b4bebcee09';

export const widgetKey = (mode: HRTMode, item: PlanItem) =>
    uuidv5(JSON.stringify([mode, item.id, item.route, item.ester]), WIDGET_NAMESPACE);
export const widgetRemovalId = (eventId: string) => uuidv5(JSON.stringify(['removal', eventId]), WIDGET_NAMESPACE);

/** Undo is available only for the exact, still-unedited records created together by this widget save. */
export function widgetUndoIds(item: PlanItem, row: PlanOccurrenceRow, events: DoseEvent[]): string[] | undefined {
    const event = row.event;
    if (!event) return;
    const receipt = item.outcomes?.find(o => o.slot === row.slot && o.eventId === event.id)?.widgetUndo;
    if (!receipt || event.updatedAt !== receipt.savedAt) return;
    // Records-only imports can contain duplicate IDs. A bulk delete with that ID would remove both.
    if (events.filter(candidate => candidate.id === event.id).length !== 1) return;
    if (!receipt.pairedRemoval) return [event.id];
    const id = widgetRemovalId(event.id);
    const matches = events.filter(candidate => candidate.id === id);
    if (matches.length !== 1) return;
    const removal = matches[0];
    if (
        event.route !== Route.patchApply ||
        removal?.route !== Route.patchRemove ||
        removal.ester !== event.ester ||
        removal.timeH !== event.timeH ||
        removal.updatedAt !== receipt.savedAt ||
        !removal.patchApplicationId
    )
        return;
    return [event.id, removal.id];
}

function laterDoseTime(rows: PlanOccurrenceRow[], row: PlanOccurrenceRow): number | null {
    return rows.reduce<number | null>(
        (next, other) => (other.ms > row.ms && (next === null || other.ms < next) ? other.ms : next),
        null,
    );
}

/** Resolve from the live mode and today's agenda. Earlier tiles never borrow a later slot. */
export function resolveWidgetSlot(
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    now: number,
    target: Pick<DoseWidgetAction, 'key' | 'slot'>,
) {
    const item = plan.find(candidate => widgetKey(mode, candidate) === target.key);
    if (!item) return;
    const rows = planAgenda(item, events, now)?.today ?? [];
    const row = rows.find(candidate => candidate.slot === target.slot);
    if (row) return { item, row, reviewAt: laterDoseTime(rows, row) };
}

export function widgetItems(
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    now: number,
    label: (item: PlanItem) => string,
) {
    const today = localPlanDay(now);
    // Calendar matching can carry a slot over a clock gap. Older history cannot be assigned to these rows.
    const earliest = new Date(today + 'T00:00:00');
    earliest.setDate(earliest.getDate() - 2);
    const recent = events.filter(event => event.timeH >= earliest.getTime() / 3600000);
    const days: string[] = [];
    let after = today;
    for (let n = 0; n < 8; n++) {
        days.push(after);
        after = followingPlanDay(after);
    }
    return plan.flatMap(item => {
        if (!item.schedule) return [];
        const times = new Set<string>();
        const projectedDays = new Set(days);
        item.schedule.forEach((revision, index, revisions) => {
            const end = revisions[index + 1]?.effectiveOn;
            if (end && end <= today) return;
            for (const series of planClockSeries(revision)) {
                times.add(series.time);
                // Keep the next long-interval dose available even when it falls beyond this week.
                const next = nextClockSlot(series, revision.effectiveOn > after ? revision.effectiveOn : after);
                if (!end || next.day < end) projectedDays.add(next.day);
            }
        });
        if (!times.size) return [];
        const matching = recent.filter(event => event.route === item.route && event.ester === item.ester);
        const rows: WidgetRow[] = [];
        const seen = new Set<string>();
        for (const day of [...projectedDays].sort()) {
            const anchor = day === today ? now : new Date(day + 'T00:00:00').getTime();
            const agenda = planAgenda(item, matching, anchor)?.today ?? [];
            for (const row of agenda) {
                if (seen.has(row.slot)) continue;
                seen.add(row.slot);
                const event = row.event ?? row.scheduledEvent;
                rows.push({
                    slot: row.slot,
                    ms: row.ms,
                    reviewAt: laterDoseTime(agenda, row),
                    state: event && event.timeH > now / 3600000 ? 'scheduled' : row.status,
                    ...(event
                        ? {
                              eventId: event.id,
                              eventAt: Math.round(event.timeH * 3600000),
                              undoable: !!widgetUndoIds(item, row, events),
                          }
                        : {}),
                });
            }
        }
        return [{ key: widgetKey(mode, item), label: label(item), times: [...times].sort(), rows }];
    });
}
