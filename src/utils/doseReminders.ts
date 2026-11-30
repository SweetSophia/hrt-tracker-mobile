import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { DoseEvent, HRTMode } from '../domain/types';
import type { DoseReminderRule, DoseReminderTarget } from '../platform/contracts/doseReminders';
import type { PlanItem } from './plan';
import { handledPlanSlots, localPlanDay, nextClockSlot, planAgenda, planClockSeries } from './planOccurrences';

const DAY_MS = 86_400_000;
const TIMEZONE_LOOKBACK_DAYS = 2;
const civilDay = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
export const reminderDay = (nowMs: number) => civilDay(localPlanDay(nowMs));
const minuteOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const doseReminderPlanKey = (mode: HRTMode, id: string) =>
    bytesToHex(sha256(utf8ToBytes(JSON.stringify(['reminder', mode, id]))));

/** The native scheduler only needs a civil-date recurrence and exceptions derived from the records. */
export function scheduleDoseReminders(
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    nowMs: number,
): DoseReminderRule[] {
    // Keep two previous civil days in case the device crosses the date line before the app opens again.
    const earliestDay = reminderDay(nowMs) - TIMEZONE_LOOKBACK_DAYS;
    return plan.flatMap(item => {
        if (!item.schedule?.some(revision => revision.clockTimes.length)) return [];
        const key = doseReminderPlanKey(mode, item.id);
        const handled = handledPlanSlots(item, events, nowMs, TIMEZONE_LOOKBACK_DAYS);
        return item.schedule.flatMap((revision, index, schedule) => {
            const next = schedule[index + 1];
            const untilDay = next ? civilDay(next.effectiveOn) : null;
            if (untilDay !== null && untilDay <= earliestDay) return [];
            return planClockSeries(revision).flatMap(series => {
                const firstDay = civilDay(nextClockSlot(series, revision.effectiveOn).day);
                if (untilDay !== null && firstDay >= untilDay) return [];
                const excludedDays = handled
                    .filter(slot => slot.slice(11) === series.time)
                    .map(slot => civilDay(slot.slice(0, 10)))
                    .filter(
                        day =>
                            day >= firstDay &&
                            (untilDay === null || day < untilDay) &&
                            (day - firstDay) % series.intervalDays === 0,
                    );
                return [
                    {
                        planKey: key,
                        firstDay,
                        untilDay,
                        intervalDays: series.intervalDays,
                        minuteOfDay: minuteOfDay(series.time),
                        excludedDays: [...new Set(excludedDays)].sort((a, b) => a - b),
                    },
                ];
            });
        });
    });
}

/** A notification is an invitation to review the current slot, never authority to log it. */
export function resolveReminder(
    target: DoseReminderTarget,
    mode: HRTMode,
    plan: PlanItem[],
    events: DoseEvent[],
    nowMs: number,
) {
    const day = reminderDay(nowMs);
    if (target.day < day - 1 || target.day > day) return undefined;
    const item = plan.find(entry => entry.schedule && doseReminderPlanKey(mode, entry.id) === target.planKey);
    if (!item) return undefined;
    const occurrence = planAgenda(item, events, nowMs)?.today.find(
        row =>
            civilDay(row.day) === target.day &&
            minuteOfDay(row.time) === target.minuteOfDay &&
            row.ms <= nowMs &&
            row.status === 'pending' &&
            !row.scheduledEvent,
    );
    return occurrence ? { item, occurrence } : undefined;
}
