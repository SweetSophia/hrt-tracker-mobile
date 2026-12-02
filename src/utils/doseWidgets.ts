import { v5 as uuidv5 } from 'uuid';
import { Route, type DoseEvent, type HRTMode } from '../domain/types';
import type { PlanItem } from './plan';
import {
    followingPlanDay,
    localPlanDay,
    nextClockSlot,
    planAgenda,
    planClockRule,
    planClockSeries,
    previousPlanDay,
    type PlanClockRule,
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

interface WidgetRecord {
    state: 'pending' | 'logged' | 'skipped' | 'scheduled';
    eventId?: string;
    eventAt?: number;
    undoable?: boolean;
}

interface WidgetRow extends WidgetRecord {
    slot: string;
    ms: number;
    reviewAt: number | null;
    changes?: (WidgetRecord & { at: number })[];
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

function widgetRecord(item: PlanItem, row: PlanOccurrenceRow, events: DoseEvent[], asOf: number): WidgetRecord {
    const event = row.event ?? row.scheduledEvent;
    if (!event) return { state: row.status };
    return {
        state: event.timeH > asOf / 3600000 ? 'scheduled' : row.status,
        eventId: event.id,
        eventAt: Math.round(event.timeH * 3600000),
        undoable: !!widgetUndoIds(item, row, events),
    };
}

function sameWidgetRecord(previous: WidgetRecord, current: WidgetRecord, asOf: number) {
    // The launcher already promotes an otherwise unchanged reservation at its recorded time.
    const state =
        previous.state === 'scheduled' && previous.eventAt !== undefined && previous.eventAt <= asOf
            ? 'logged'
            : previous.state;
    return (
        state === current.state &&
        previous.eventId === current.eventId &&
        previous.eventAt === current.eventAt &&
        previous.undoable === current.undoable
    );
}

/** Project known records on their actual dates. Ordinary dates beyond the preview only need the calendar rules. */
function widgetRows(
    item: PlanItem,
    matching: DoseEvent[],
    allEvents: DoseEvent[],
    days: Set<string>,
    today: string,
    now: number,
) {
    const eventsByDay = new Map<string, DoseEvent[]>();
    for (const event of matching) {
        const day = localPlanDay(Math.round(event.timeH * 3600000));
        if (day >= today) days.add(day);
        const group = eventsByDay.get(day);
        if (group) group.push(event);
        else eventsByDay.set(day, [event]);
    }
    for (const outcome of item.outcomes ?? []) {
        const day = outcome.slot.slice(0, 10);
        if (day >= today) days.add(day);
    }
    const rows = new Map<string, WidgetRow>();
    for (const day of [...days].sort()) {
        const anchor = day === today ? now : new Date(day + 'T00:00:00').getTime();
        const previous = previousPlanDay(day);
        const nearby = [previousPlanDay(previous), previous, day, followingPlanDay(day)].flatMap(
            d => eventsByDay.get(d) ?? [],
        );
        const instants = new Set([anchor]);
        for (const event of eventsByDay.get(day) ?? []) {
            const recorded = Math.round(event.timeH * 3600000);
            const at = event.timeH > recorded / 3600000 ? recorded + 1 : recorded;
            if (at > anchor) instants.add(at);
        }
        for (const asOf of [...instants].sort((a, b) => a - b)) {
            const agenda = planAgenda(item, nearby, asOf)?.today ?? [];
            for (const row of agenda) {
                const record = widgetRecord(item, row, allEvents, asOf);
                const saved = rows.get(row.slot);
                if (!saved) {
                    rows.set(row.slot, { slot: row.slot, ms: row.ms, reviewAt: laterDoseTime(agenda, row), ...record });
                    continue;
                }
                const last = saved.changes ? saved.changes[saved.changes.length - 1] : saved;
                if (!sameWidgetRecord(last, record, asOf)) (saved.changes ??= []).push({ at: asOf, ...record });
            }
            // Once all slots are taken or skipped, later History entries cannot claim any of them.
            if (agenda.every(row => row.status !== 'pending')) break;
        }
    }
    return [...rows.values()];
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
        const rules: PlanClockRule[] = [];
        item.schedule.forEach((revision, index, revisions) => {
            const end = revisions[index + 1]?.effectiveOn;
            // A rule ending today can still have yesterday's final slot carried past midnight.
            if (end && end < today) return;
            for (const series of planClockSeries(revision)) {
                const rule = planClockRule(series, revision.effectiveOn, end);
                if (!rule) continue;
                rules.push(rule);
                if (end === today) continue;
                times.add(series.time);
                // Keep the next long-interval dose available even when it falls beyond this week.
                const next = nextClockSlot(series, revision.effectiveOn > after ? revision.effectiveOn : after);
                if (!end || next.day < end) projectedDays.add(next.day);
            }
        });
        if (!rules.length) return [];
        const matching = recent.filter(event => event.route === item.route && event.ester === item.ester);
        const rows = widgetRows(item, matching, events, projectedDays, today, now);
        for (const row of rows) times.add(row.slot.slice(11));
        if (!times.size) return [];
        // Manual History assignments depend on local dates. After travel the native tile
        // defers those days to the live matcher, while explicit links can still be displayed.
        const linked = new Map(item.outcomes?.map(outcome => [outcome.slot, outcome.eventId]));
        const historyAt = matching.map(event => Math.round(event.timeH * 3600000));
        const linkedRows = rows.map(row =>
            row.eventId && row.eventId === linked.get(row.slot) ? { ...row, linked: true } : row,
        );
        return [
            {
                key: widgetKey(mode, item),
                label: label(item),
                times: [...times].sort(),
                rules,
                rows: linkedRows,
                historyAt,
            },
        ];
    });
}
