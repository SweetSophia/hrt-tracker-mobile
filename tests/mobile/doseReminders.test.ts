import { describe, expect, it } from 'vitest';
import { Ester, Route } from '../../logic';
import { reminderDay, resolveReminder, scheduleDoseReminders } from '../../src/utils/doseReminders';
import { widgetItems } from '../../src/utils/doseWidgets';
import { draftToItem, freshDraft, itemToDraft, planEvent } from '../../src/utils/plan';
import { planToCalendar } from '../../src/utils/planCalendar';

const at = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();
const today = '2026-03-03';
const now = at(today, '15:00');
const draft = { ...freshDraft(Route.oral, Ester.E2), freq: 'd2' as const, clockTimes: ['08:00', '19:30'] };
const plan = () => draftToItem(draft, 'imported name with private details', undefined, at(today, '07:00'))!;

describe('Android reminder schedules', () => {
    it.each([
        { route: Route.oral, ester: Ester.E2, days: 4 },
        { route: Route.injection, ester: Ester.EV, days: 7 },
    ])('shares the $days-day $route interval across reminders, widgets, and calendar', ({ route, ester, days }) => {
        const beforeDose = at(today, '07:00');
        const input = { ...freshDraft(route, ester), freq: `e${days}` };
        const item = draftToItem({ ...input, clockTimes: ['08:00'] }, 'plan', undefined, beforeDose)!;
        const rule = { firstDay: reminderDay(beforeDose), untilDay: null, intervalDays: days, minuteOfDay: 480 };

        expect(scheduleDoseReminders('transfem', [item], [], beforeDose)).toMatchObject([rule]);
        expect(widgetItems('transfem', [item], [], beforeDose, () => 'Example', 1)).toMatchObject([
            { rules: [rule], times: ['08:00'] },
        ]);
        const calendar = planToCalendar([item], [], { title: () => 'Example', note: '' }, beforeDose);
        expect(calendar).toContain('DTSTART:20260303T080000');
        expect(calendar).toContain(`RRULE:FREQ=DAILY;INTERVAL=${days}`);

        const untimed = draftToItem(input, 'untimed', undefined, beforeDose)!;
        expect(scheduleDoseReminders('transfem', [untimed], [], beforeDose)).toEqual([]);
    });

    it('exports only opaque plan keys, local recurrence and covered days', () => {
        const item = plan();
        item.outcomes = [{ slot: `${today}T08:00`, eventId: null }];
        const future = planEvent(item, 'private record', at('2026-03-04', '20:00'));
        const rules = scheduleDoseReminders('transfem', [item], [future], now);
        expect(rules).toEqual([
            {
                planKey: expect.stringMatching(/^[0-9a-f]{64}$/),
                firstDay: reminderDay(now),
                untilDay: null,
                intervalDays: 1,
                minuteOfDay: 480,
                excludedDays: [reminderDay(now)],
            },
            {
                planKey: rules[0].planKey,
                firstDay: reminderDay(now),
                untilDay: null,
                intervalDays: 1,
                minuteOfDay: 1170,
                excludedDays: [reminderDay(now) + 1],
            },
        ]);
        expect(scheduleDoseReminders('transmasc', [item], [future], now)[0].planKey).not.toBe(rules[0].planKey);
    });

    it('retains the current revision through midnight and excludes untimed plans', () => {
        const original = plan();
        const revised = draftToItem(
            { ...itemToDraft(original), clockTimes: ['07:30', '21:00'] },
            original.id,
            original,
            now,
        )!;
        const untimed = draftToItem(freshDraft(Route.injection, Ester.EV), 'untimed')!;
        const tomorrow = reminderDay(now) + 1;
        const rules = scheduleDoseReminders('transfem', [revised, untimed], [], now);
        expect(rules.map(({ firstDay, untilDay, minuteOfDay }) => [firstDay, untilDay, minuteOfDay])).toEqual([
            [tomorrow - 1, tomorrow, 480],
            [tomorrow - 1, tomorrow, 1170],
            [tomorrow, null, 450],
            [tomorrow, null, 1260],
        ]);
    });

    it('omits older revisions while keeping two civil days for changes in timezone', () => {
        const original = plan();
        const current = original.schedule![0];
        const item = {
            ...original,
            schedule: [
                { ...current, effectiveOn: '2026-02-26', firstDay: '2026-02-26', clockTimes: ['06:00', '18:00'] },
                { ...current, effectiveOn: '2026-03-01', firstDay: '2026-03-01', clockTimes: ['07:00', '19:00'] },
                current,
            ],
        };
        const rules = scheduleDoseReminders('transfem', [item], [], now);
        expect(rules.map(rule => [rule.untilDay, rule.minuteOfDay])).toEqual([
            [reminderDay(now), 420],
            [reminderDay(now), 1140],
            [null, 480],
            [null, 1170],
        ]);
    });

    it('keeps recent skips and recorded slots when another timezone can return to their civil day', () => {
        const original = plan();
        const item = {
            ...original,
            schedule: [{ ...original.schedule![0], effectiveOn: '2026-02-27', firstDay: '2026-02-27' }],
            outcomes: [
                { slot: '2026-02-28T08:00', eventId: null },
                { slot: '2026-03-02T08:00', eventId: null },
            ],
        };
        const logged = planEvent(item, 'recorded-yesterday', at('2026-03-02', '19:32'));
        const yesterday = reminderDay(now) - 1;

        expect(scheduleDoseReminders('transfem', [item], [logged], now).map(rule => rule.excludedDays)).toEqual([
            [yesterday],
            [yesterday],
        ]);
    });

    it('expands a 3.5-day rotation into the same two weekly series as the plan', () => {
        const item = draftToItem(
            { ...freshDraft(Route.patchApply, Ester.E2), freq: 'e3.5', clockTimes: ['20:00'], firstDay: today },
            'patch',
            undefined,
            now,
        )!;
        const rules = scheduleDoseReminders('transfem', [item], [], now);
        expect(rules.map(({ firstDay, intervalDays, minuteOfDay }) => [firstDay, intervalDays, minuteOfDay])).toEqual([
            [reminderDay(now), 7, 1200],
            [reminderDay(now) + 4, 7, 480],
        ]);
    });

    it('opens only a currently due, pending slot in the active plan', () => {
        const item = plan();
        const rule = scheduleDoseReminders('transfem', [item], [], now)[1];
        const target = { planKey: rule.planKey, day: reminderDay(now), minuteOfDay: 1170 };
        const due = at(today, '19:31');
        expect(resolveReminder(target, 'transfem', [item], [], due)?.occurrence.slot).toEqual(`${today}T19:30`);
        expect(resolveReminder(target, 'transfem', [item], [], now)).toBeUndefined();
        expect(resolveReminder(target, 'transmasc', [item], [], due)).toBeUndefined();
        expect(resolveReminder(target, 'transfem', [item], [], at('2026-03-04', '06:00'))).toBeUndefined();
        expect(resolveReminder(target, 'transfem', [], [], due)).toBeUndefined();
        const skipped = { ...item, outcomes: [{ slot: `${today}T19:30`, eventId: null }] };
        expect(resolveReminder(target, 'transfem', [skipped], [], due)).toBeUndefined();
        const planned = planEvent(item, 'already scheduled', at(today, '20:00'));
        expect(resolveReminder(target, 'transfem', [item], [planned], due)).toBeUndefined();
    });

    it('keeps a due reminder when a reconstructed record links to its slot', () => {
        const item = plan();
        const slot = `${today}T08:00`;
        const reconstructed = {
            ...planEvent(item, 'reconstructed', at(today, '08:00')),
            reconstructedBatchId: 'batch',
        };
        item.outcomes = [{ slot, eventId: reconstructed.id }];
        const planned = planEvent(item, 'planned', at(today, '19:30'));
        const events = [reconstructed, planned];

        const [morning, evening] = scheduleDoseReminders('transfem', [item], events, now);
        expect(morning.excludedDays).toEqual([]);
        expect(evening.excludedDays).toEqual([reminderDay(now)]);
        const target = { planKey: morning.planKey, day: reminderDay(now), minuteOfDay: morning.minuteOfDay };
        expect(resolveReminder(target, 'transfem', [item], events, now)?.occurrence.slot).toBe(slot);
    });
});
