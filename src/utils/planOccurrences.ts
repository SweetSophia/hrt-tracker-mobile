import type { DoseEvent } from '../domain/types';
import { isIndividuallyLoggedDose } from './doseEventSelectors';
import type { PlanItem } from './plan';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HALF_DAY_PAIR_TOLERANCE_MS = 4 * HOUR_MS;
const doseTimeMs = (event: DoseEvent): number => Math.round(event.timeH * HOUR_MS);
const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar dates are compared on a civil-day axis, independent of DST. */
export function localPlanDay(ms: number): string {
    const local = new Date(ms);
    return `${String(local.getFullYear()).padStart(4, '0')}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
const dayString = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
export const shiftPlanDay = (day: string, days: number): string => dayString(dayNumber(day) + days);
export const followingPlanDay = (day: string): string => shiftPlanDay(day, 1);
export const previousPlanDay = (day: string): string => shiftPlanDay(day, -1);

/** Advance a day-based plan in local time. Two compatible logs anchor an alternating half-day rhythm. */
export function nextUntimedPlanDoseH(everyDays: number, lastH: number, priorH?: number): number {
    const pairDays = everyDays * 2;
    if (!Number.isInteger(pairDays)) return lastH + everyDays * 24;
    const wholeDays = Math.floor(everyDays);
    const halfDay = !Number.isInteger(everyDays);
    const last = new Date(Math.round(lastH * HOUR_MS));
    let paired: Date | null = null;
    if (halfDay && priorH !== undefined) {
        const prior = new Date(Math.round(priorH * HOUR_MS));
        const daysApart = dayNumber(localPlanDay(last.getTime())) - dayNumber(localPlanDay(prior.getTime()));
        const longLeg = wholeDays + 1;
        // Check the dates as well as the wall-clock gap so the next phase stays on a later day.
        const offsetChange = (prior.getTimezoneOffset() - last.getTimezoneOffset()) * 60_000;
        const gapMs = last.getTime() - prior.getTime() + offsetChange;
        if (
            (daysApart === wholeDays || daysApart === longLeg) &&
            gapMs >= wholeDays * DAY_MS - HALF_DAY_PAIR_TOLERANCE_MS &&
            gapMs <= longLeg * DAY_MS + HALF_DAY_PAIR_TOLERANCE_MS
        ) {
            paired = prior;
        }
    }
    const anchor = paired ?? last;
    return (
        new Date(
            anchor.getFullYear(),
            anchor.getMonth(),
            anchor.getDate() + (paired ? pairDays : wholeDays),
            anchor.getHours() + (halfDay && !paired ? 12 : 0),
            anchor.getMinutes(),
            anchor.getSeconds(),
            anchor.getMilliseconds(),
        ).getTime() / HOUR_MS
    );
}

const isPlanDay = (value: unknown): value is string => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const day = dayNumber(value);
    return Number.isFinite(day) && dayString(day) === value;
};
export const validFirstPlanDay = (value: string, minimum: string): boolean => isPlanDay(value) && value >= minimum;
export const isPlanClockTime = (value: unknown): value is string =>
    typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const minuteClock = (minute: number): string => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
export const wallTime = (day: string, time: string): number => new Date(`${day}T${time}:00`).getTime();

type Rhythm = Pick<PlanItem, 'everyDays' | 'timesPerDay'>;
type ScheduledItem = Pick<PlanItem, 'id' | 'schedule'>;
type AgendaItem = ScheduledItem & Pick<PlanItem, 'route' | 'ester' | 'outcomes'>;

export interface PlanScheduleRevision extends Rhythm {
    /** Inclusive local date when this revision takes effect. */
    effectiveOn: string;
    /** The civil date of the first rotation in this rhythm. */
    firstDay: string;
    /** Empty uses the day-based plan. Half-day rotations derive the second clock time. */
    clockTimes: string[];
}

export interface PlanOccurrenceOutcome {
    /** Local appointment key. The linked dose keeps its actual timestamp. */
    slot: string;
    /** Null is a skip. A recorded dose is identified by its existing event ID. */
    eventId: string | null;
    /** Exact write receipt for the tile's Undo action, retained through process restarts. */
    widgetUndo?: WidgetUndoReceipt;
}

export interface WidgetUndoReceipt {
    savedAt: number;
    pairedRemoval: boolean;
    /** Legacy receipts are still readable, but cannot prove the dose contents are unchanged. */
    contentHash?: string;
}

export function readWidgetUndoReceipt(value: unknown): WidgetUndoReceipt | undefined {
    if (!isObject(value)) return;
    const { savedAt, pairedRemoval, contentHash } = value;
    if (
        typeof savedAt !== 'number' ||
        !Number.isSafeInteger(savedAt) ||
        savedAt <= 0 ||
        typeof pairedRemoval !== 'boolean'
    )
        return;
    if (contentHash === undefined) return { savedAt, pairedRemoval };
    if (typeof contentHash === 'string' && /^[0-9a-f]{64}$/.test(contentHash))
        return { savedAt, pairedRemoval, contentHash };
}

export interface PlanOccurrence {
    id: string;
    slot: string;
    day: string;
    time: string;
    ms: number;
}

export interface PlanOccurrenceRow extends PlanOccurrence {
    status: 'pending' | 'logged' | 'skipped';
    event?: DoseEvent;
    scheduledEvent?: DoseEvent;
}

export const planClockCount = (rhythm: Rhythm): number =>
    Number.isInteger(rhythm.everyDays * 2) ? (rhythm.everyDays === 1 ? rhythm.timesPerDay : 1) : 0;

const validTimes = (rhythm: Rhythm, times: unknown[]): times is string[] =>
    times.length === planClockCount(rhythm) && times.every(isPlanClockTime) && new Set(times).size === times.length;

const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** Read the optional plan fields at the storage and complete-backup boundaries. */
export function readPlanSchedule(value: unknown, expected: Rhythm): PlanScheduleRevision[] | undefined {
    if (!Array.isArray(value) || !value.length) return undefined;
    const list: PlanScheduleRevision[] = [];
    for (const raw of value as unknown[]) {
        if (!isObject(raw)) return undefined;
        const { effectiveOn, firstDay, everyDays, timesPerDay, clockTimes } = raw;
        if (!isPlanDay(effectiveOn) || !isPlanDay(firstDay)) return undefined;
        if (list.length && list[list.length - 1].effectiveOn >= effectiveOn) return undefined;
        if (typeof everyDays !== 'number' || !Number.isFinite(everyDays) || everyDays < 1 || everyDays > 3650)
            return undefined;
        if (typeof timesPerDay !== 'number' || !Number.isInteger(timesPerDay) || timesPerDay < 1 || timesPerDay > 24)
            return undefined;
        if (everyDays > 1 && timesPerDay !== 1) return undefined;
        const rhythm = { everyDays, timesPerDay };
        if (!Array.isArray(clockTimes) || (clockTimes.length > 0 && !validTimes(rhythm, clockTimes))) return undefined;
        list.push({ effectiveOn, firstDay, ...rhythm, clockTimes: [...clockTimes].sort() });
    }
    const latest = list[list.length - 1];
    return latest.everyDays === expected.everyDays && latest.timesPerDay === expected.timesPerDay ? list : undefined;
}

export function readPlanOutcomes(value: unknown): PlanOccurrenceOutcome[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const outcomes = new Map<string, PlanOccurrenceOutcome>();
    const linkedEvents = new Set<string>();
    for (const raw of value as unknown[]) {
        if (!isObject(raw)) return undefined;
        const { slot, eventId } = raw;
        if (
            typeof slot !== 'string' ||
            slot.length !== 16 ||
            slot[10] !== 'T' ||
            !isPlanDay(slot.slice(0, 10)) ||
            !isPlanClockTime(slot.slice(11)) ||
            outcomes.has(slot)
        )
            return undefined;
        const linked = typeof eventId === 'string' && eventId ? eventId : null;
        if (eventId !== null && (!linked || linkedEvents.has(linked))) return undefined;
        if (linked) linkedEvents.add(linked);
        const receipt = linked ? readWidgetUndoReceipt(raw.widgetUndo) : undefined;
        const outcome: PlanOccurrenceOutcome = { slot, eventId: linked };
        if (receipt) outcome.widgetUndo = receipt;
        outcomes.set(slot, outcome);
    }
    return [...outcomes.values()];
}

export function canChooseFirstPlanDay(
    rhythm: Rhythm,
    schedule: PlanScheduleRevision[] | undefined,
    today: string,
): boolean {
    if (rhythm.everyDays <= 1) return false;
    const latest = schedule?.[schedule.length - 1];
    if (!latest?.clockTimes.length || latest.everyDays !== rhythm.everyDays) return true;
    if (latest.effectiveOn <= today) return false;
    const active = planScheduleOn(schedule, today);
    return !active?.clockTimes.length || active.everyDays !== latest.everyDays;
}

/** Undefined is an untimed legacy plan. Null tells the editor to keep the draft open. */
export function revisePlanSchedule(
    rhythm: Rhythm,
    clockTimes: string[] | undefined,
    firstDay: string | undefined,
    previous: PlanScheduleRevision[] | undefined,
    nowMs: number,
): PlanScheduleRevision[] | undefined | null {
    const last = previous?.[previous.length - 1];
    if (clockTimes !== undefined && (!clockTimes.length || !validTimes(rhythm, clockTimes))) return null;
    if (!last && !clockTimes) return undefined;

    const times = clockTimes ? [...clockTimes].sort() : [];
    const sameRhythm = last?.everyDays === rhythm.everyDays && last.timesPerDay === rhythm.timesPerDay;
    const today = localPlanDay(nowMs);
    const effectiveOn = last ? followingPlanDay(today) : today;
    const starting = times.length > 0 && canChooseFirstPlanDay(rhythm, previous, today) ? firstDay : undefined;
    if (starting !== undefined && !validFirstPlanDay(starting, effectiveOn)) return null;
    if (
        sameRhythm &&
        times.join(',') === last.clockTimes.join(',') &&
        (starting === undefined || starting === last.firstDay)
    )
        return previous;
    const anchor = starting ?? (sameRhythm && last.clockTimes.length ? last.firstDay : effectiveOn);
    const retained = previous?.filter(revision => revision.effectiveOn < effectiveOn) ?? [];
    return [...retained, { ...rhythm, effectiveOn, firstDay: anchor, clockTimes: times }];
}

export function planScheduleOn(
    schedule: PlanScheduleRevision[] | undefined,
    day: string,
): PlanScheduleRevision | undefined {
    if (!schedule) return undefined;
    for (let index = schedule.length - 1; index >= 0; index--) {
        if (schedule[index].effectiveOn <= day) return schedule[index];
    }
    return undefined;
}

export interface PlanClockSeries {
    firstDay: number;
    intervalDays: number;
    time: string;
}

export function planClockSeries(revision: PlanScheduleRevision): PlanClockSeries[] {
    const firstDay = dayNumber(revision.firstDay);
    const halfDayRotation = !Number.isInteger(revision.everyDays);
    const series = revision.clockTimes.map(time => ({
        firstDay,
        intervalDays: halfDayRotation ? revision.everyDays * 2 : revision.everyDays,
        time,
    }));
    if (!halfDayRotation || !series.length) return series;
    const alternate = minutesOf(series[0].time) + 720;
    return [
        ...series,
        {
            firstDay: firstDay + Math.floor(revision.everyDays) + Math.floor(alternate / 1440),
            intervalDays: revision.everyDays * 2,
            time: minuteClock(alternate % 1440),
        },
    ];
}

export function nextClockSlot(series: PlanClockSeries, fromDay: string): { day: string; time: string } {
    const elapsed = dayNumber(fromDay) - series.firstDay;
    const cycles = Math.max(0, Math.ceil(elapsed / series.intervalDays));
    return { day: dayString(series.firstDay + cycles * series.intervalDays), time: series.time };
}

/** A native recurrence starts on a real occurrence and stops before the next plan revision. */
export interface PlanClockRule {
    firstDay: number;
    untilDay: number | null;
    intervalDays: number;
    minuteOfDay: number;
}

export function planClockRule(series: PlanClockSeries, effectiveOn: string, end?: string): PlanClockRule | undefined {
    const firstDay = dayNumber(nextClockSlot(series, effectiveOn).day);
    const untilDay = end ? dayNumber(end) : null;
    if (untilDay !== null && firstDay >= untilDay) return;
    return { firstDay, untilDay, intervalDays: series.intervalDays, minuteOfDay: minutesOf(series.time) };
}

function occurrence(itemId: string, day: string, time: string): PlanOccurrence {
    const slot = `${day}T${time}`;
    // Date chooses the earlier copy of a repeated wall time and advances a missing time by the gap.
    return { id: JSON.stringify([itemId, slot]), slot, day, time, ms: wallTime(day, time) };
}

export function planOccurrencesOn(item: ScheduledItem, day: string): PlanOccurrence[] {
    const revision = planScheduleOn(item.schedule, day);
    if (!revision?.clockTimes.length) return [];
    return planClockSeries(revision).flatMap(series =>
        nextClockSlot(series, day).day === day ? [occurrence(item.id, day, series.time)] : [],
    );
}

/** Keep the day's appointments and include any previous slot shifted into today by a clock gap. */
function agendaOccurrencesOn(item: ScheduledItem, day: string): PlanOccurrence[] {
    const previousDay = previousPlanDay(day);
    const shifted = planOccurrencesOn(item, previousDay).filter(slot => localPlanDay(slot.ms) === day);
    return [...shifted, ...planOccurrencesOn(item, day)];
}

export function nextPlanOccurrence(item: ScheduledItem, day: string): PlanOccurrence | undefined {
    let next: PlanOccurrence | undefined;
    item.schedule?.forEach((revision, index, schedule) => {
        const end = schedule[index + 1]?.effectiveOn;
        const from = revision.effectiveOn > day ? revision.effectiveOn : day;
        if (end && from >= end) return;
        for (const series of planClockSeries(revision)) {
            const slot = nextClockSlot(series, from);
            if (end && slot.day >= end) continue;
            const candidate = occurrence(item.id, slot.day, slot.time);
            if (!next || candidate.slot < next.slot) next = candidate;
        }
    });
    return next;
}

/** Enumerate only the requested window, including edits whose effective date falls inside it. */
export function planClockSlotsBetween(
    schedule: PlanScheduleRevision[],
    fromMs: number,
    untilMs: number,
): { slot: string; ms: number }[] {
    const fromDay = dayNumber(localPlanDay(fromMs));
    const lastDay = dayNumber(localPlanDay(untilMs));
    const slots: { slot: string; ms: number }[] = [];
    schedule.forEach((revision, index) => {
        const start = Math.max(fromDay, dayNumber(revision.effectiveOn));
        const next = schedule[index + 1];
        const end = next ? Math.min(lastDay, dayNumber(next.effectiveOn) - 1) : lastDay;
        if (start > end) return;
        for (const series of planClockSeries(revision)) {
            const first = dayNumber(nextClockSlot(series, dayString(start)).day);
            for (let ordinal = first; ordinal <= end; ordinal += series.intervalDays) {
                const day = dayString(ordinal);
                const ms = wallTime(day, series.time);
                if (ms >= fromMs && ms <= untilMs) slots.push({ slot: `${day}T${series.time}`, ms });
            }
        }
    });
    return slots.sort((a, b) => a.ms - b.ms || a.slot.localeCompare(b.slot));
}

/** A plan item counts individually logged doses of the same drug and route at any amount. */
export const matchesItem = (item: Pick<PlanItem, 'route' | 'ester'>, event: DoseEvent) =>
    isIndividuallyLoggedDose(event) && event.route === item.route && event.ester === item.ester;

/** Match today's slots and distinguish taken doses from doses already entered for later. */
export function planAgenda(
    item: AgendaItem,
    events: DoseEvent[],
    nowMs: number,
): { today: PlanOccurrenceRow[]; next?: PlanOccurrence; offDayDose?: DoseEvent } | null {
    if (!item.schedule) return null;
    const day = localPlanDay(nowMs);
    const active = planScheduleOn(item.schedule, day);
    const slots = agendaOccurrencesOn(item, day);
    if (active && !active.clockTimes.length && !slots.length) return null;
    const tomorrow = followingPlanDay(day);
    const nowH = nowMs / HOUR_MS;
    const matching = events.filter(event => matchesItem(item, event));
    const dosesOn = (date: string) => matching.filter(event => localPlanDay(doseTimeMs(event)) === date);
    if (!slots.length) {
        const next = nextPlanOccurrence(item, active ? tomorrow : day);
        if (!active && !next) return null;
        let taken: DoseEvent | undefined;
        let planned: DoseEvent | undefined;
        for (const dose of dosesOn(day)) {
            if (dose.timeH <= nowH) {
                if (!taken || dose.timeH > taken.timeH) taken = dose;
            } else if (!planned || dose.timeH < planned.timeH) {
                planned = dose;
            }
        }
        return { today: [], next, offDayDose: taken ?? planned };
    }
    const allById = new Map(matching.map(event => [event.id, event]));
    const matchDay = createPlanDayMatcher(item, dosesOn, allById, nowH);
    const rows = matchDay(day, slots);
    // The resolved day's match carries over assignments already made on the nominal day.
    // Use that match for slots shifted into tomorrow so future entries reserve the same slot in both agendas.
    const tomorrowRows = rows.some(row => row.status === 'pending' && localPlanDay(row.ms) === tomorrow)
        ? matchDay(tomorrow)
        : [];
    const today = rows.map<PlanOccurrenceRow>(row => {
        const assigned = tomorrowRows.find(candidate => candidate.slot === row.slot) ?? row;
        const { event, ...pending } = assigned;
        if (!event || event.timeH <= nowH) return assigned;
        return { ...pending, status: 'pending', scheduledEvent: event };
    });
    return { today };
}

function outcomeLinks(outcomes: PlanOccurrenceOutcome[] | undefined) {
    const bySlot = new Map(outcomes?.map(outcome => [outcome.slot, outcome.eventId]));
    return { bySlot, eventIds: new Set(bySlot.values()) };
}

function linkedAcrossClockGap(slot: PlanOccurrence, event: DoseEvent | undefined): DoseEvent | undefined {
    if (!event) return undefined;
    const actualDay = localPlanDay(slot.ms);
    if (slot.day === actualDay) return undefined;
    const recordedDay = localPlanDay(doseTimeMs(event));
    return recordedDay === slot.day || recordedDay === actualDay ? event : undefined;
}

function createPlanDayMatcher(
    item: AgendaItem,
    dosesOn: (day: string) => DoseEvent[],
    allById: ReadonlyMap<string, DoseEvent>,
    nowH: number,
) {
    const links = outcomeLinks(item.outcomes);
    return function matchDay(day: string, slots = agendaOccurrencesOn(item, day)): PlanOccurrenceRow[] {
        // Match the nominal day's full agenda before carrying any of its assigned slots across midnight.
        const nominalDay = slots.find(slot => slot.day < day)?.day;
        const earlier = nominalDay ? matchDay(nominalDay) : undefined;
        // On an untimed day, its doses are available to the carried slots only through exact links.
        // The carried slots also keep any doses already matched on the nominal day.
        const doses = planScheduleOn(item.schedule, day)?.clockTimes.length === 0 ? [] : dosesOn(day);
        return matchPlanRows(slots, doses, links, nowH, allById, earlier);
    };
}

function matchPlanRows(
    slots: PlanOccurrence[],
    doses: DoseEvent[],
    links: ReturnType<typeof outcomeLinks>,
    nowH: number,
    allById: ReadonlyMap<string, DoseEvent>,
    earlier?: PlanOccurrenceRow[],
): PlanOccurrenceRow[] {
    const byId = new Map(doses.map(event => [event.id, event]));
    const earlierBySlot = earlier && new Map(earlier.map(row => [row.slot, row.event]));
    const today = slots.map<PlanOccurrenceRow>(slot => {
        const id = links.bySlot.get(slot.slot);
        if (id === null) return { ...slot, status: 'skipped' };
        const exact = id ? (byId.get(id) ?? linkedAcrossClockGap(slot, allById.get(id))) : undefined;
        const event = exact ?? earlierBySlot?.get(slot.slot);
        return event ? { ...slot, status: 'logged', event } : { ...slot, status: 'pending' };
    });
    // A dose moved to a new day in History is available to that day's agenda.
    const claimed = new Set(today.flatMap(row => (row.event ? [row.event.id] : [])));
    const unassigned = doses.filter(event => !claimed.has(event.id));
    for (const event of unassigned.sort((a, b) => a.timeH - b.timeH)) {
        const ms = doseTimeMs(event);
        const inferFutureMatch = event.timeH > nowH && !links.eventIds.has(event.id);
        let closest: PlanOccurrenceRow | undefined;
        let closestOffset = Infinity;
        for (const row of today) {
            if (row.status !== 'pending') continue;
            const offset = Math.abs(row.ms - ms);
            if (offset >= closestOffset) continue;
            // Limit inferred matches for future entries, even beside a skipped or occupied slot.
            if (
                inferFutureMatch &&
                (offset > 2 * HOUR_MS ||
                    today.some(neighbor => neighbor !== row && offset > Math.abs(neighbor.ms - row.ms) / 2))
            )
                continue;
            closest = row;
            closestOffset = offset;
        }
        if (!closest) continue;
        closest.status = 'logged';
        closest.event = event;
    }
    return today;
}

/** Match records to the same local-day slots used by Overview. */
export function matchPlanDoses(
    item: AgendaItem,
    events: DoseEvent[],
    nowH: number,
): { slot: string; ms: number; event: DoseEvent }[] {
    const byDay = new Map<string, DoseEvent[]>();
    const allById = new Map<string, DoseEvent>();
    for (const event of events) {
        if (!matchesItem(item, event)) continue;
        allById.set(event.id, event);
        const day = localPlanDay(doseTimeMs(event));
        const doses = byDay.get(day) ?? [];
        doses.push(event);
        byDay.set(day, doses);
    }
    const matchDay = createPlanDayMatcher(item, day => byDay.get(day) ?? [], allById, nowH);
    const matched = new Map<string, { slot: string; ms: number; event: DoseEvent }>();
    for (const day of byDay.keys()) {
        for (const row of matchDay(day)) {
            if (row.event && !matched.has(row.slot))
                matched.set(row.slot, { slot: row.slot, ms: row.ms, event: row.event });
        }
    }
    return [...matched.values()];
}

/** Forecasts and exported reminders both account for any dose already in the log. */
export function handledPlanSlots(item: AgendaItem, events: DoseEvent[], nowMs: number, lookbackDays = 0): string[] {
    const firstDay = dayString(dayNumber(localPlanDay(nowMs)) - lookbackDays);
    const firstDayStart = wallTime(firstDay, '00:00') / HOUR_MS;
    const skipped =
        item.outcomes
            ?.filter(outcome => outcome.eventId === null && outcome.slot.slice(0, 10) >= firstDay)
            .map(outcome => outcome.slot) ?? [];
    const logged = matchPlanDoses(
        item,
        events.filter(dose => dose.timeH >= firstDayStart),
        nowMs / HOUR_MS,
    );
    return [...skipped, ...logged.map(row => row.slot)];
}
