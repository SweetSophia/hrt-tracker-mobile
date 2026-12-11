import { DOSE_MG_MAX, EVENT_TIME_H_MAX, EVENT_TIME_H_MIN } from '../domain/constants';
import { comparePatchApplicationsByContent, patchRemovalPairs } from '../domain/shared/patch';
import { Ester, ExtraKey, Route, type DoseEvent } from '../domain/types';
import {
    followingPlanDay,
    localPlanDay,
    nextClockSlot,
    planClockSeries,
    readPlanSchedule,
    validFirstPlanDay,
    wallTime,
    type PlanScheduleRevision,
} from './planOccurrences';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
export const HISTORICAL_DOSE_LIMIT = 5000;
export const firstHistoricalDoseDay = () => localPlanDay(EVENT_TIME_H_MIN * HOUR_MS);
const isHistoricalEventTime = (timeMs: number) =>
    timeMs >= EVENT_TIME_H_MIN * HOUR_MS && timeMs <= EVENT_TIME_H_MAX * HOUR_MS;

export type HistoricalDose = Pick<DoseEvent, 'route' | 'ester' | 'doseMG' | 'extras'>;

export interface HistoricalDosePeriod {
    id: string;
    startsOn: string;
    throughOn: string;
    everyDays: number;
    clockTimes: string[];
    dose: HistoricalDose;
}

export interface HistoricalDoseChoices {
    omitted?: ReadonlySet<string>;
    allowConflicts?: ReadonlySet<string>;
    removals?: ReadonlyMap<string, number>;
}

export interface HistoricalDoseRow {
    key: string;
    slot: string;
    timeMs: number;
    dose: HistoricalDose;
    status: 'ready' | 'duplicate' | 'conflict' | 'omitted' | 'future';
    adjusted: boolean;
    existing?: DoseEvent;
    removalTimeMs?: number;
}

export const needsHistoricalPatchEnd = (row: HistoricalDoseRow): boolean =>
    row.status === 'ready' &&
    row.dose.route === Route.patchApply &&
    row.removalTimeMs === undefined &&
    !((row.dose.extras[ExtraKey.patchWearH] ?? 0) > 0);

type PreviewError =
    'dates' | 'schedule' | 'dose' | 'limit' | 'removal' | 'removal_conflict' | 'history_limit' | 'undo_limit';
export type HistoricalDosePreview =
    | { ok: true; rows: HistoricalDoseRow[]; reassignsPatchRemoval?: boolean }
    | { ok: false; reason: PreviewError; periodId?: string };

function validDose({ route, ester, doseMG, extras }: HistoricalDose): boolean {
    const rate = extras[ExtraKey.releaseRateUGPerDay] ?? 0;
    const usesRate = route === Route.patchApply || route === Route.pellet;
    return (
        route !== Route.patchRemove &&
        Object.values(Route).includes(route) &&
        Object.values(Ester).includes(ester) &&
        doseMG >= 0 &&
        doseMG <= DOSE_MG_MAX &&
        (doseMG > 0 || (usesRate && rate > 0)) &&
        Object.values(extras).every(value => Number.isFinite(value))
    );
}

function scheduleFor(period: HistoricalDosePeriod): PlanScheduleRevision | undefined {
    if (!period.clockTimes.length) return undefined;
    const rhythm = { everyDays: period.everyDays, timesPerDay: period.clockTimes.length };
    return readPlanSchedule(
        [{ ...rhythm, firstDay: period.startsOn, effectiveOn: period.startsOn, clockTimes: period.clockTimes }],
        rhythm,
    )?.[0];
}

const doseIdentity = (dose: HistoricalDose) => `${dose.route}:${dose.ester}`;
const amountIdentity = (dose: HistoricalDose) =>
    JSON.stringify([dose.doseMG, Object.entries(dose.extras ?? {}).sort(([a], [b]) => a.localeCompare(b))]);
const minuteKey = (dose: HistoricalDose, timeMs: number) => `${doseIdentity(dose)}:${Math.floor(timeMs / MINUTE_MS)}`;
const dayKey = (dose: HistoricalDose, timeMs: number) => `${doseIdentity(dose)}:${localPlanDay(timeMs)}`;
const eventTimeMs = (event: DoseEvent) => Math.round(event.timeH * HOUR_MS);

function groupBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
    }
    return groups;
}

function matchExisting(rows: HistoricalDoseRow[], events: readonly DoseEvent[]) {
    const byMinute = groupBy(events, event => minuteKey(event, eventTimeMs(event)));
    const matched = new Set<string>();
    // Reserve exact records first so a different clock slot cannot consume them.
    for (const row of rows) {
        if (row.status !== 'ready') continue;
        const amount = amountIdentity(row.dose);
        const match = byMinute
            .get(minuteKey(row.dose, row.timeMs))
            ?.find(event => !matched.has(event.id) && amountIdentity(event) === amount);
        if (!match) continue;
        matched.add(match.id);
        row.existing = match;
        row.status = 'duplicate';
    }

    // A matched dose still conflicts with a different proposal for the same minute.
    for (const row of rows) {
        if (row.status !== 'ready') continue;
        const candidates = byMinute.get(minuteKey(row.dose, row.timeMs));
        if (!candidates?.length) continue;
        const match = candidates.find(event => !matched.has(event.id)) ?? candidates[0];
        matched.add(match.id);
        row.existing = match;
        row.status = 'conflict';
    }

    const open = groupBy(
        rows.filter(row => row.status === 'ready'),
        row => dayKey(row.dose, row.timeMs),
    );
    for (const event of events) {
        if (matched.has(event.id)) continue;
        const at = eventTimeMs(event);
        const candidates = open.get(dayKey(event, at));
        let closest: HistoricalDoseRow | undefined;
        for (const row of candidates ?? []) {
            if (row.status !== 'ready') continue;
            if (!closest || Math.abs(row.timeMs - at) < Math.abs(closest.timeMs - at)) closest = row;
        }
        if (!closest) continue;
        matched.add(event.id);
        closest.status = 'conflict';
        closest.existing = event;
    }
}

function collapseDraftDuplicates(rows: readonly HistoricalDoseRow[]): HistoricalDoseRow[] {
    const proposals = new Set<string>();
    const distinct: HistoricalDoseRow[] = [];
    for (const row of rows) {
        if (row.status !== 'ready') continue;
        // A spring-forward gap can map two distinct requested clocks to one minute.
        const key = `${doseIdentity(row.dose)}:${row.slot}:${amountIdentity(row.dose)}`;
        if (proposals.has(key)) {
            row.status = 'duplicate';
            continue;
        }
        proposals.add(key);
        distinct.push(row);
    }
    return distinct;
}

function matchDraft(rows: readonly HistoricalDoseRow[]) {
    const minutes = new Set<string>();
    for (const row of rows) {
        const key = minuteKey(row.dose, row.timeMs);
        if (minutes.has(key) && row.status === 'ready') row.status = 'conflict';
        minutes.add(key);
    }
}

export function recordsFromHistoricalRows(rows: readonly HistoricalDoseRow[], newId: () => string): DoseEvent[] {
    const records: DoseEvent[] = [];
    for (const row of rows) {
        if (row.status !== 'ready') continue;
        const dose: DoseEvent = {
            ...row.dose,
            extras: { ...row.dose.extras },
            id: newId(),
            timeH: row.timeMs / HOUR_MS,
        };
        records.push(dose);
        if (row.removalTimeMs === undefined) continue;
        records.push({
            id: newId(),
            route: Route.patchRemove,
            ester: dose.ester,
            doseMG: 0,
            timeH: row.removalTimeMs / HOUR_MS,
            extras: {},
            patchApplicationId: dose.id,
        });
    }
    return records;
}

function hasAmbiguousHistoricalPatchPair(
    events: readonly DoseEvent[],
    added: readonly DoseEvent[],
    pairs: ReadonlyMap<DoseEvent, DoseEvent>,
): boolean {
    const proposals = added.filter(event => event.route === Route.patchApply);
    const proposed = new Set(proposals);
    const proposalsByTime = groupBy(proposals, event => event.timeH);
    const applicationsByTime = groupBy(
        events.filter(event => event.route === Route.patchApply && proposalsByTime.has(event.timeH)),
        event => event.timeH,
    );
    const closed = new Set<DoseEvent>();
    for (const [removal, application] of pairs) {
        closed.add(application);
        if (removal.patchApplicationId !== undefined) continue;
        // An open application with equal priority could win this removal under a different saved ID.
        const candidates = proposed.has(application) ? applicationsByTime : proposalsByTime;
        if (
            candidates
                .get(application.timeH)
                ?.some(other => !closed.has(other) && comparePatchApplicationsByContent(application, other) === 0)
        )
            return true;
    }
    return false;
}

/** Check the proposed and existing removal links with the same pairing the model uses. */
export function historicalPatchConflict(
    existing: readonly DoseEvent[],
    added: readonly DoseEvent[],
): 'removal_conflict' | 'patch_reassignment' | undefined {
    if (!added.some(event => event.route === Route.patchApply || event.route === Route.patchRemove)) return;
    const removals = added.filter(event => event.route === Route.patchRemove);
    if (!removals.length && !existing.some(event => event.route === Route.patchRemove)) return;
    const events = [...existing, ...added];
    const pairs = patchRemovalPairs(events);
    if (hasAmbiguousHistoricalPatchPair(events, added, pairs)) return 'patch_reassignment';
    if (removals.some(removal => pairs.get(removal)?.id !== removal.patchApplicationId)) return 'removal_conflict';
    for (const [removal, application] of patchRemovalPairs([...existing])) {
        if (pairs.get(removal) !== application) return 'patch_reassignment';
    }
}

function patchPreviewRecords(rows: HistoricalDoseRow[], existing: readonly DoseEvent[]): DoseEvent[] {
    const usedIds = new Set(existing.map(event => event.id));
    let next = 0;
    return recordsFromHistoricalRows(
        rows.filter(row => row.dose.route === Route.patchApply),
        () => {
            let id: string;
            do id = `historical-preview-${next++}`;
            while (usedIds.has(id));
            return id;
        },
    );
}

/** Project historical periods into reviewed instants in the device's current time zone. */
export function buildHistoricalDosePreview(
    periods: readonly HistoricalDosePeriod[],
    existing: readonly DoseEvent[],
    reviewedAtMs: number,
    choices: HistoricalDoseChoices = {},
): HistoricalDosePreview {
    const today = localPlanDay(reviewedAtMs);
    const firstDay = firstHistoricalDoseDay();
    if (!validFirstPlanDay(today, firstDay)) return { ok: false, reason: 'dates' };
    const rows: HistoricalDoseRow[] = [];
    const ids = new Set<string>();
    for (const period of periods) {
        const periodId = period.id;
        if (
            !validFirstPlanDay(period.startsOn, firstDay) ||
            !validFirstPlanDay(period.throughOn, period.startsOn) ||
            period.throughOn > today
        )
            return { ok: false, reason: 'dates', periodId };
        const schedule = scheduleFor(period);
        if (!schedule || !periodId || ids.has(periodId)) return { ok: false, reason: 'schedule', periodId };
        ids.add(periodId);
        if (!validDose(period.dose)) return { ok: false, reason: 'dose', periodId };

        for (const series of planClockSeries(schedule)) {
            let { day, time } = nextClockSlot(series, period.startsOn);
            while (day <= period.throughOn) {
                if (rows.length === HISTORICAL_DOSE_LIMIT) return { ok: false, reason: 'limit', periodId };
                const slot = `${day}T${time}`;
                const key = `${periodId}:${slot}`;
                const timeMs = wallTime(day, time);
                if (!isHistoricalEventTime(timeMs)) return { ok: false, reason: 'dates', periodId };
                const actual = new Date(timeMs);
                const actualClock = [actual.getHours(), actual.getMinutes()]
                    .map(value => String(value).padStart(2, '0'))
                    .join(':');
                rows.push({
                    key,
                    slot,
                    timeMs,
                    dose: period.dose,
                    status: timeMs > reviewedAtMs ? 'future' : choices.omitted?.has(key) ? 'omitted' : 'ready',
                    adjusted: localPlanDay(timeMs) !== day || actualClock !== time,
                });
                ({ day, time } = nextClockSlot(series, followingPlanDay(day)));
            }
        }
    }

    rows.sort((a, b) => a.timeMs - b.timeMs || a.slot.localeCompare(b.slot));
    const distinct = collapseDraftDuplicates(rows);
    matchExisting(
        distinct,
        existing.filter(event => eventTimeMs(event) <= reviewedAtMs),
    );
    matchDraft(distinct);
    let removals = 0;
    for (const row of rows) {
        if (row.status === 'conflict' && choices.allowConflicts?.has(row.key)) row.status = 'ready';
        const removal = choices.removals?.get(row.key);
        if (removal === undefined || row.status !== 'ready') continue;
        if (
            row.dose.route !== Route.patchApply ||
            !Number.isSafeInteger(removal) ||
            !isHistoricalEventTime(removal) ||
            removal <= row.timeMs ||
            removal > reviewedAtMs
        )
            return { ok: false, reason: 'removal' };
        row.removalTimeMs = removal;
        removals++;
    }
    if (rows.length + removals > HISTORICAL_DOSE_LIMIT) return { ok: false, reason: 'limit' };
    const conflict = rows.some(row => row.status === 'ready' && row.dose.route === Route.patchApply)
        ? historicalPatchConflict(existing, patchPreviewRecords(rows, existing))
        : undefined;
    if (conflict === 'removal_conflict') return { ok: false, reason: conflict };
    return { ok: true, rows, ...(conflict === 'patch_reassignment' && { reassignsPatchRemoval: true }) };
}
