import { isPlanClockTime, localPlanDay, type PlanOccurrenceRow } from '../utils/planOccurrences';

/**
 * An actual local time on the slot's civil day, not later than now.
 * Mirrors the record-earlier check in planWidgetMutation.
 */
export function widgetTakenAt(day: string, time: string, now: number): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isPlanClockTime(time) || !Number.isSafeInteger(now)) return null;
    const takenAt = new Date(`${day}T${time}:00`).getTime();
    if (!Number.isSafeInteger(takenAt) || takenAt > now || localPlanDay(takenAt) !== day) return null;
    const local = new Date(takenAt);
    const clock = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
    return clock === time ? takenAt : null;
}

/** The earlier unlogged slot whose next dose time has already arrived. */
export function slotNeedsReview(
    match: { row: PlanOccurrenceRow; reviewAt: number | null } | undefined,
    now: number,
): boolean {
    return (
        !!match &&
        match.row.status === 'pending' &&
        !match.row.scheduledEvent &&
        match.row.ms <= now &&
        match.reviewAt !== null &&
        match.reviewAt <= now
    );
}
