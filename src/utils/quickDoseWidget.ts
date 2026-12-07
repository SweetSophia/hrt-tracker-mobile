import { Route, type DoseEvent } from '../domain/types';
import { untimedPlanProgress, type PlanItem } from './plan';
import { followingPlanDay, localPlanDay, planOccurrencesOn, planScheduleOn, previousPlanDay } from './planOccurrences';

// Bump with QuickDoseWidgetAgenda.PROJECTION_VERSION when cached frames change meaning.
const QUICK_LOG_PROJECTION_VERSION = 1;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const midnight = (day: string) => new Date(`${day}T00:00:00`).getTime();

export function quickLogSlot(now: number, revision: number): string {
    const day = Date.parse(`${localPlanDay(now)}T00:00:00Z`) / DAY_MS;
    return `quick:${day}:${revision}`;
}

type QuickLogState = 'ready' | 'taken' | 'rest' | 'reserved' | 'unavailable';

const matchesMedication = (item: PlanItem, event: DoseEvent) =>
    item.route === event.route && item.ester === event.ester;

function isUntimed(item: PlanItem, day: string) {
    if (item.route === Route.patchRemove) return false;
    if (!item.schedule) return true;
    const active = planScheduleOn(item.schedule, day);
    return (
        !!active &&
        !active.clockTimes.length &&
        !planOccurrencesOn(item, previousPlanDay(day)).some(slot => localPlanDay(slot.ms) === day)
    );
}

export function quickLogProgress(
    item: PlanItem,
    events: DoseEvent[],
    now: number,
): { state: QuickLogState; nextAt?: number } {
    const day = localPlanDay(now);
    if (!isUntimed(item, day)) return { state: 'unavailable' };
    const nowH = now / HOUR_MS;
    const { status } = untimedPlanProgress(item, events, nowH, null);
    if (status.kind === 'rest') return { state: 'rest', nextAt: Math.round(status.nextH * HOUR_MS) };
    if (status.kind === 'taken') return { state: 'taken' };
    const tomorrow = midnight(followingPlanDay(day)) / HOUR_MS;
    const reserved = events.filter(
        event => matchesMedication(item, event) && event.timeH > nowH && event.timeH < tomorrow,
    );
    return { state: status.done + reserved.length >= status.total ? 'reserved' : 'ready' };
}

/** Project only real changes. A ready tile stays ready until a record or plan revision changes it. */
export function quickLogProjection(item: PlanItem, events: DoseEvent[], now: number, revision: number) {
    const today = localPlanDay(now);
    const active = planScheduleOn(item.schedule, today);
    if (
        item.route === Route.patchRemove ||
        (item.schedule &&
            !item.schedule.some(rev => !rev.clockTimes.length && (rev === active || rev.effectiveOn >= today)))
    ) {
        return;
    }

    const start = midnight(today);
    const boundaries = new Set([start]);
    for (const rev of item.schedule ?? []) {
        if (rev.effectiveOn >= today) {
            boundaries.add(midnight(rev.effectiveOn));
            boundaries.add(midnight(followingPlanDay(rev.effectiveOn)));
        }
    }

    const matching = events.filter(event => matchesMedication(item, event)).sort((a, b) => a.timeH - b.timeH);
    const byDay = new Map<string, DoseEvent[]>();
    for (const event of matching) {
        const time = event.timeH * HOUR_MS;
        if (time < start || !Number.isFinite(new Date(time).getTime())) continue;
        const day = localPlanDay(time);
        const group = byDay.get(day);
        if (group) group.push(event);
        else byDay.set(day, [event]);
        boundaries.add(midnight(day));
        boundaries.add(midnight(followingPlanDay(day)));
        // The widget must refresh when a reserved record's timestamp arrives.
        const rounded = Math.round(time);
        boundaries.add(event.timeH > rounded / HOUR_MS ? rounded + 1 : rounded);
    }

    const times = [...boundaries].sort((a, b) => a - b);
    const states: { at: number; state: QuickLogState }[] = [];
    let eventIndex = 0;
    let boundaryIndex = 0;
    let nextDue = Infinity;
    while (boundaryIndex < times.length || Number.isFinite(nextDue)) {
        const at = Math.min(times[boundaryIndex] ?? Infinity, nextDue);
        if (at === times[boundaryIndex]) boundaryIndex++;
        const day = localPlanDay(at);
        const startH = midnight(day) / HOUR_MS;
        while (eventIndex < matching.length && matching[eventIndex].timeH < startH) eventIndex++;
        const todayEvents = byDay.get(day) ?? [];
        // Half-day rhythms need the last two logs to continue alternating dose days.
        const relevant = [...matching.slice(Math.max(0, eventIndex - 2), eventIndex), ...todayEvents];
        const { state, nextAt } = quickLogProgress(item, relevant, at);
        if (states.at(-1)?.state !== state) states.push({ at, state });
        nextDue = nextAt !== undefined && nextAt > at ? nextAt : Infinity;
    }
    return {
        version: QUICK_LOG_PROJECTION_VERSION,
        revision,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        states,
    };
}
