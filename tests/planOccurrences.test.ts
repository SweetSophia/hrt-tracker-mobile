import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Ester, Route } from '../logic';
import { reminderDay, resolveReminder, scheduleDoseReminders } from '../src/utils/doseReminders';
import {
    draftToItem,
    freshDraft,
    itemToDraft,
    planEvent,
    planStatus,
    regimensFromPlan,
    untimedPlanProgress,
    type PlanItem,
} from '../src/utils/plan';
import {
    handledPlanSlots,
    localPlanDay,
    matchPlanDoses,
    nextUntimedPlanDoseH,
    planAgenda,
    planOccurrencesOn,
} from '../src/utils/planOccurrences';
import { planToCalendar } from '../src/utils/planCalendar';
import { quickLogProgress } from '../src/utils/quickDoseWidget';
import { adherenceOf, dosesAhead } from '../src/utils/regimen';

const initialTimezone = process.env.TZ;
afterEach(() => {
    if (initialTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = initialTimezone;
});

const at = (day: string, time: string) => new Date(`${day}T${time}:00`).getTime();
const clock = (day: string, time: string) => at(day, time) / 3600000;
const oral = freshDraft(Route.oral, Ester.E2);
const timed = (day = '2026-03-03') =>
    draftToItem({ ...oral, freq: 'd2', clockTimes: ['19:30', '07:15'] }, 'p1', undefined, at(day, '06:30'))!;
const afterDisablingTimes = () => {
    const original = timed('2026-03-01');
    return draftToItem(
        { ...itemToDraft(original), clockTimes: undefined },
        original.id,
        original,
        at('2026-03-01', '08:00'),
    )!;
};

describe('timed medication plan', () => {
    it('keeps the day-based rules for plans saved without times', () => {
        const item = draftToItem({ ...oral, freq: 'd2' }, 'older')!;
        const now = at('2026-03-03', '17:00');
        expect(item.schedule).toBeUndefined();
        expect(planAgenda(item, [], now)).toBeNull();
        const event = planEvent(item, 'manual', at('2026-03-03', '10:00'));
        expect(planStatus(item, [event], now / 3600000)).toEqual({ kind: 'due', done: 1, total: 2 });
    });

    it('keeps twice-daily slot identities distinct and the actual timestamp of a late dose', () => {
        const item = timed();
        const now = at('2026-03-03', '14:40');
        const two = planOccurrencesOn(item, '2026-03-03');
        expect(two.map(o => o.slot)).toEqual(['2026-03-03T07:15', '2026-03-03T19:30']);
        expect(two[0].id).not.toBe(two[1].id);
        const dose = planEvent(item, 'record-1', now);
        const resolved: PlanItem = { ...item, outcomes: [{ slot: two[0].slot, eventId: dose.id }] };
        const agenda = planAgenda(resolved, [dose], now)!;
        expect(agenda.today.map(o => o.status)).toEqual(['logged', 'pending']);
        expect(agenda.today[0].event?.timeH).toBe(clock('2026-03-03', '14:40'));
        expect(planOccurrencesOn(resolved, '2026-03-04').map(o => o.time)).toEqual(['07:15', '19:30']);
    });

    it('counts a manually logged dose toward the closest free slot and keeps skips explicit', () => {
        const item = timed();
        const dose = planEvent(item, 'manual', at('2026-03-03', '19:35'));
        const now = at('2026-03-03', '20:00');
        expect(planAgenda(item, [dose], now)?.today.map(o => o.status)).toEqual(['pending', 'logged']);
        const skip = { slot: '2026-03-03T07:15', eventId: null };
        expect(planAgenda({ ...item, outcomes: [skip] }, [dose], now)?.today.map(o => o.status)).toEqual([
            'skipped',
            'logged',
        ]);
    });

    it('leaves timed slots open for linked and unlinked reconstructed doses', () => {
        const day = '2026-03-03';
        const now = at(day, '12:00');
        const item = { ...timed(), outcomes: [{ slot: `${day}T07:15`, eventId: 'reconstructed-morning' }] };
        const events = [
            planEvent(item, 'reconstructed-morning', at(day, '07:15')),
            planEvent(item, 'reconstructed-evening', at(day, '19:30')),
        ].map(event => ({ ...event, reconstructedBatchId: 'batch' }));

        expect(planAgenda(item, events, now)).toEqual(planAgenda(item, [], now));
        expect(handledPlanSlots(item, events, now)).toEqual([]);
        expect(regimensFromPlan([item], events, now / 3600000)).toEqual(regimensFromPlan([item], [], now / 3600000));
    });

    it('anchors an untimed plan to the logged dose when later events were reconstructed', () => {
        const item = draftToItem({ ...oral, freq: 'e4' }, 'rotation')!;
        const nowH = clock('2026-03-03', '12:00');
        const logged = planEvent(item, 'logged', at('2026-03-01', '08:00'));
        const reconstructed = ['2026-03-03', '2026-03-06'].map(day => ({
            ...planEvent(item, day, at(day, '08:00')),
            reconstructedBatchId: 'batch',
        }));
        const events = [logged, ...reconstructed];

        expect(untimedPlanProgress(item, events, nowH)).toEqual(untimedPlanProgress(item, [logged], nowH));
        expect(regimensFromPlan([item], events, nowH)).toEqual(regimensFromPlan([item], [logged], nowH));
    });

    it('counts a linked dose moved past midnight on its corrected day', () => {
        const item = { ...timed(), outcomes: [{ slot: '2026-03-03T07:15', eventId: 'corrected-dose' }] };
        const moved = planEvent(item, 'corrected-dose', at('2026-03-04', '00:05'));
        const now = at('2026-03-04', '07:00');
        expect(planAgenda(item, [moved], now)?.today).toMatchObject([
            { status: 'logged', event: moved },
            { status: 'pending' },
        ]);
        const ics = planToCalendar([item], [moved], { title: () => 'Medicine', note: 'Plan' }, now);
        expect(ics).toContain('DTSTART:20260305T071500');
        expect(ics).toContain('DTSTART:20260304T193000');
    });

    it('applies a timing edit tomorrow and keeps the old occurrence identities', () => {
        const original = timed();
        const draft = { ...itemToDraft(original), clockTimes: ['06:15', '18:30'] };
        const edit = draftToItem(draft, original.id, original, at('2026-03-03', '15:00'))!;
        expect(planOccurrencesOn(edit, '2026-03-03')).toEqual(planOccurrencesOn(original, '2026-03-03'));
        expect(planOccurrencesOn(edit, '2026-03-04').map(o => o.time)).toEqual(['06:15', '18:30']);
        const revised = draftToItem(
            { ...draft, clockTimes: ['08:15', '20:30'] },
            edit.id,
            edit,
            at('2026-03-03', '16:00'),
        )!;
        expect(revised.schedule).toHaveLength(2);
        expect(planOccurrencesOn(revised, '2026-03-04').map(o => o.time)).toEqual(['08:15', '20:30']);
    });

    it('uses the chosen first date when a timed plan changes its cadence', () => {
        const dose = freshDraft(Route.injection, Ester.EV);
        const original = draftToItem(
            { ...dose, clockTimes: ['08:00'] },
            'weekly',
            undefined,
            at('2026-03-03', '07:00'),
        )!;
        const edit = { ...itemToDraft(original), freq: 'e14', firstDay: '2026-03-10' };
        const revised = draftToItem(edit, original.id, original, at('2026-03-03', '08:00'))!;
        expect(revised.schedule?.[1]).toMatchObject({ effectiveOn: '2026-03-04', firstDay: '2026-03-10' });
        expect(planOccurrencesOn(revised, '2026-03-03')).toEqual(planOccurrencesOn(original, '2026-03-03'));
        expect(planOccurrencesOn(revised, '2026-03-04')).toEqual([]);
        expect(planOccurrencesOn(revised, '2026-03-10')[0].time).toBe('08:00');
        const moved = draftToItem(
            { ...itemToDraft(revised), firstDay: '2026-03-11' },
            revised.id,
            revised,
            at('2026-03-03', '10:00'),
        )!;
        expect(moved.schedule).toHaveLength(2);
        expect(moved.schedule?.[1].firstDay).toBe('2026-03-11');
    });

    it('keeps alternate patch times across DST and retains only one instance of an ambiguous slot', () => {
        process.env.TZ = 'Europe/Berlin';
        const start = '2026-03-25';
        const patch = draftToItem(
            { ...freshDraft(Route.patchApply, Ester.E2), clockTimes: ['09:15'], firstDay: start },
            'patch',
            undefined,
            at(start, '06:00'),
        )!;
        expect(planOccurrencesOn(patch, start)[0].slot).toBe('2026-03-25T09:15');
        expect(planOccurrencesOn(patch, '2026-03-28')[0].slot).toBe('2026-03-28T21:15');
        expect(planOccurrencesOn(patch, '2026-04-01')[0].slot).toBe('2026-04-01T09:15');
        const startFold = at('2026-10-24', '09:00');
        const repeated = draftToItem({ ...oral, clockTimes: ['02:30'] }, 'fold', undefined, startFold)!;
        const [fold] = planOccurrencesOn(repeated, '2026-10-25');
        expect(fold.ms).toBe(Date.parse('2026-10-25T00:30:00Z'));
        expect(planOccurrencesOn(repeated, '2026-10-25')).toHaveLength(1);
        const gap = draftToItem({ ...oral, clockTimes: ['02:30'] }, 'gap', undefined, at('2026-03-28', '12:00'))!;
        expect(planOccurrencesOn(gap, '2026-03-29')[0]).toMatchObject({
            time: '02:30',
            ms: Date.parse('2026-03-29T01:30:00Z'),
        });
        expect(localPlanDay(at('2026-03-29', '23:45'))).toBe('2026-03-29');
    });

    describe('a daylight-saving gap across midnight in Nuuk', () => {
        const nominalDay = '2026-03-28';
        const resolvedDay = '2026-03-29';
        const shiftedSlot = '2026-03-28T23:30';
        const morningSlot = '2026-03-29T08:00';
        const plan = () =>
            draftToItem(
                { ...oral, freq: 'd2', clockTimes: ['08:00', '23:30'] },
                'midnight-gap',
                undefined,
                at(nominalDay, '07:00'),
            )!;
        const switchToUntimed = () => {
            const original = plan();
            return draftToItem(
                { ...itemToDraft(original), freq: 'd1', clockTimes: undefined },
                original.id,
                original,
                at(nominalDay, '22:30'),
            )!;
        };

        beforeEach(() => {
            process.env.TZ = 'America/Nuuk';
        });

        it('credits a timed confirmation after midnight only to its carried slot', () => {
            const item = switchToUntimed();
            const now = at(resolvedDay, '00:31');
            const dose = planEvent(item, 'confirmed', now);
            item.outcomes = [{ slot: shiftedSlot, eventId: dose.id }];

            expect(planAgenda(item, [dose], now)?.today).toMatchObject([
                { slot: shiftedSlot, status: 'logged', event: dose },
            ]);
            expect(planStatus(item, [dose], now / 3600000)).toEqual({ kind: 'due', done: 0, total: 1 });
        });

        it('keeps a carried weekly dose in the interval while it belongs to its timed row', () => {
            const original = draftToItem(
                { ...oral, freq: 'e7', clockTimes: ['23:30'] },
                'weekly',
                undefined,
                at(nominalDay, '22:30'),
            )!;
            const item = draftToItem(
                { ...itemToDraft(original), clockTimes: undefined },
                original.id,
                original,
                at(nominalDay, '22:30'),
            )!;
            const logged = clock(resolvedDay, '00:32');
            const earlierUntimed = planEvent(item, 'untimed', at(resolvedDay, '00:31'));
            const carried = planEvent(item, 'timed', logged * 3600000);
            item.outcomes = [{ slot: shiftedSlot, eventId: carried.id }];
            const nextH = clock('2026-04-05', '00:00');

            expect(untimedPlanProgress(item, [carried], logged)).toEqual({
                status: { kind: 'rest', nextH, yesterday: false },
                lastDoseH: carried.timeH,
            });
            expect(planStatus(item, [carried], clock('2026-03-30', '00:01'))).toMatchObject({
                kind: 'rest',
                nextH,
            });
            expect(untimedPlanProgress(item, [carried, earlierUntimed], logged)).toEqual({
                status: { kind: 'taken' },
                latestToday: earlierUntimed,
                lastDoseH: carried.timeH,
                priorDoseH: earlierUntimed.timeH,
            });
        });

        it('credits an unlinked dose on the untimed day without reserving the carried slot', () => {
            const item = switchToUntimed();
            const beforeMidnight = at(nominalDay, '22:30');
            const now = at(resolvedDay, '00:31');
            const dose = planEvent(item, 'untimed', now);
            const events = [dose];
            const minuteOfDay = 23 * 60 + 30;
            const day = reminderDay(beforeMidnight);
            const rule = scheduleDoseReminders('transfem', [item], events, now).find(
                candidate => candidate.minuteOfDay === minuteOfDay,
            )!;

            expect(planStatus(item, events, now / 3600000)).toEqual({ kind: 'taken' });
            expect(planAgenda(item, events, now)?.today).toMatchObject([{ slot: shiftedSlot, status: 'pending' }]);
            const rowBeforeMidnight = planAgenda(item, events, beforeMidnight)?.today.find(
                row => row.slot === shiftedSlot,
            );
            expect(rowBeforeMidnight).toMatchObject({ status: 'pending' });
            expect(rowBeforeMidnight?.scheduledEvent).toBeUndefined();
            expect(rule.excludedDays).toEqual([]);
            expect(
                resolveReminder({ planKey: rule.planKey, day, minuteOfDay }, 'transfem', [item], events, now)
                    ?.occurrence.slot,
            ).toBe(shiftedSlot);
        });

        it('reserves an after-midnight entry in the agenda on both dates and excludes its Android reminder', () => {
            const item = plan();
            const now = at(nominalDay, '22:30');
            const due = at(resolvedDay, '00:30');
            const events = [planEvent(item, 'future-manual', at(resolvedDay, '00:35'))];
            const minuteOfDay = 23 * 60 + 30;
            const rule = scheduleDoseReminders('transfem', [item], events, now).find(
                candidate => candidate.minuteOfDay === minuteOfDay,
            )!;
            const day = reminderDay(now);
            expect(rule.excludedDays).toEqual([day]);
            expect(matchPlanDoses(item, events, now / 3600000)).toEqual([
                { slot: shiftedSlot, ms: due, event: events[0] },
            ]);
            expect(
                resolveReminder({ planKey: rule.planKey, day, minuteOfDay }, 'transfem', [item], events, due),
            ).toBeUndefined();
            for (const openedAt of [due, now]) {
                const rows = planAgenda(item, events, openedAt)?.today ?? [];
                expect(rows.filter(row => row.scheduledEvent)).toMatchObject([
                    { slot: shiftedSlot, ms: due, status: 'pending', scheduledEvent: events[0] },
                ]);
            }
        });

        it('keeps the shifted slot open when a future entry belongs to a closer slot on its own date', () => {
            const original = plan();
            const now = at(nominalDay, '22:30');
            const item = draftToItem(
                { ...itemToDraft(original), clockTimes: ['00:45', '08:00'] },
                original.id,
                original,
                now,
            )!;
            const dose = planEvent(item, 'future-manual', at(resolvedDay, '00:43'));
            const shifted = planAgenda(item, [dose], now)?.today.find(row => row.slot === shiftedSlot);
            expect(shifted?.status).toBe('pending');
            expect(shifted?.scheduledEvent).toBeUndefined();
            expect(matchPlanDoses(item, [dose], now / 3600000)).toEqual([
                { slot: `${resolvedDay}T00:45`, ms: at(resolvedDay, '00:45'), event: dose },
            ]);
        });

        it('shows the inferred dose as logged after midnight when native reminders already exclude its slot', () => {
            const item = plan();
            const dose = planEvent(item, 'early-manual', at(nominalDay, '22:00'));
            const now = at(resolvedDay, '01:00');
            const minuteOfDay = 23 * 60 + 30;
            const day = reminderDay(at(nominalDay, '22:00'));
            const rule = scheduleDoseReminders('transfem', [item], [dose], now).find(
                r => r.minuteOfDay === minuteOfDay,
            )!;
            expect(rule.excludedDays).toEqual([day]);
            expect(planAgenda(item, [dose], now)?.today).toMatchObject([
                { slot: shiftedSlot, ms: at(resolvedDay, '00:30'), status: 'logged', event: dose },
                { slot: morningSlot, status: 'pending' },
                { slot: '2026-03-29T23:30', status: 'pending' },
            ]);
            const target = { planKey: rule.planKey, day, minuteOfDay };
            expect(resolveReminder(target, 'transfem', [item], [dose], now)).toBeUndefined();
        });

        it('keeps a previous morning dose on its own slot and allows a resolved-day dose to fill the shifted slot', () => {
            const item = plan();
            const morning = planEvent(item, 'previous-morning', at(nominalDay, '08:05'));
            const afterMidnight = planEvent(item, 'after-midnight', at(resolvedDay, '00:35'));
            const now = at(resolvedDay, '01:00');
            expect(planAgenda(item, [morning], now)?.today[0]).toMatchObject({ slot: shiftedSlot, status: 'pending' });
            expect(planAgenda(item, [morning, afterMidnight], now)?.today[0]).toMatchObject({
                slot: shiftedSlot,
                status: 'logged',
                event: afterMidnight,
            });
        });

        it('keeps one dose per slot across both days in either record order', () => {
            const item = plan();
            const early = planEvent(item, 'early-manual', at(nominalDay, '22:00'));
            const afterMidnight = planEvent(item, 'after-midnight', at(resolvedDay, '00:35'));
            const now = at(resolvedDay, '01:00');
            for (const events of [
                [early, afterMidnight],
                [afterMidnight, early],
            ]) {
                const matches = matchPlanDoses(item, events, now / 3600000);
                expect(matches).toHaveLength(2);
                expect(matches).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({ slot: shiftedSlot, event: early }),
                        expect.objectContaining({ slot: morningSlot, event: afterMidnight }),
                    ]),
                );
                expect(planAgenda(item, events, now)?.today.slice(0, 2)).toMatchObject([
                    { slot: shiftedSlot, status: 'logged', event: early },
                    { slot: morningSlot, status: 'logged', event: afterMidnight },
                ]);
            }
        });

        it.each([
            [nominalDay, '22:15'],
            [resolvedDay, '00:35'],
        ])('keeps the exact linked record from %s on the shifted slot', (day, time) => {
            const original = plan();
            const exact = planEvent(original, 'exact', at(day, time));
            const manual = planEvent(original, 'manual', at(nominalDay, '22:00'));
            const item = { ...original, outcomes: [{ slot: shiftedSlot, eventId: exact.id }] };
            const now = at(resolvedDay, '01:00');
            expect(planAgenda(item, [manual, exact], now)?.today[0]).toMatchObject({
                slot: shiftedSlot,
                status: 'logged',
                event: exact,
            });
            expect(
                matchPlanDoses(item, [manual, exact], now / 3600000).filter(row => row.slot === shiftedSlot),
            ).toEqual([{ slot: shiftedSlot, ms: at(resolvedDay, '00:30'), event: exact }]);
        });

        it('exports the old appointment at its nominal time before the new recurring schedule', () => {
            const original = plan();
            const now = at(nominalDay, '22:30');
            const edit = { ...itemToDraft(original), clockTimes: ['08:15', '19:30'] };
            const item = draftToItem(edit, original.id, original, now)!;
            const dose = planEvent(item, 'early-manual', at(nominalDay, '22:00'));
            const words = { title: () => 'Medicine', note: 'Plan' };
            const open = planToCalendar([item], [], words, now);
            expect(open).toContain('DTSTART:20260328T233000');
            expect(open).toContain('DTSTART:20260329T081500');
            expect(open).toContain('DTSTART:20260329T193000');
            expect(planToCalendar([item], [dose], words, now)).not.toContain('DTSTART:20260328T233000');
        });

        it.each(['pending', 'skipped', 'linked', 'inferred', 'scheduled'] as const)(
            'exports the carried appointment after midnight with a pending edit only if it is open (%s)',
            status => {
                const original = plan();
                const now = at(resolvedDay, '00:10');
                const item = draftToItem(
                    { ...itemToDraft(original), clockTimes: ['08:15', '19:30'] },
                    original.id,
                    original,
                    now,
                )!;
                const dose = planEvent(
                    item,
                    'existing-dose',
                    status === 'scheduled' ? at(resolvedDay, '00:35') : at(nominalDay, '22:00'),
                );
                const events = status === 'pending' || status === 'skipped' ? [] : [dose];
                if (status === 'skipped' || status === 'linked') {
                    item.outcomes = [{ slot: shiftedSlot, eventId: status === 'skipped' ? null : dose.id }];
                }
                const starts = planToCalendar([item], events, { title: () => 'Medicine', note: 'Plan' }, now).match(
                    /^DTSTART:.+$/gm,
                );
                expect(starts).toContain('DTSTART:20260329T080000');
                expect(starts).toContain('DTSTART:20260330T081500');
                expect(starts?.includes('DTSTART:20260328T233000')).toBe(status === 'pending');
            },
        );
    });

    it('exports chosen local times and omits a skipped occurrence even with a late matching dose', () => {
        const now = at('2026-03-03', '14:00');
        const item = { ...timed(), outcomes: [{ slot: '2026-03-03T19:30', eventId: null }] };
        const event = planEvent(item, 'late', at('2026-03-03', '13:47'));
        const ics = planToCalendar([item], [event], { title: () => 'Medicine', note: 'Plan' }, now);
        expect(ics).toContain('DTSTART:20260304T071500');
        expect(ics).toContain('DTSTART:20260304T193000');
        expect(ics).not.toContain('T134700');
    });

    it('exports a pending slot when its linked dose was corrected to a different drug', () => {
        const now = at('2026-03-03', '14:00');
        const item = { ...timed(), outcomes: [{ slot: '2026-03-03T19:30', eventId: 'corrected-dose' }] };
        const corrected = { ...planEvent(item, 'corrected-dose', at('2026-03-03', '13:47')), ester: Ester.CPA };
        expect(planAgenda(item, [corrected], now)?.today[1].status).toBe('pending');
        const ics = planToCalendar([item], [corrected], { title: () => 'Medicine', note: 'Plan' }, now);
        expect(ics).toContain('DTSTART:20260303T193000');
    });

    it('keeps the original slot open when its linked dose is moved to the previous day', () => {
        const item = { ...timed('2026-03-02'), outcomes: [{ slot: '2026-03-03T07:15', eventId: 'corrected-dose' }] };
        const moved = planEvent(item, 'corrected-dose', at('2026-03-02', '07:00'));
        const words = { title: () => 'Medicine', note: 'Plan' };
        const ics = planToCalendar([item], [moved], words, at('2026-03-02', '14:00'));
        expect(ics).toContain('DTSTART:20260303T071500');
        expect(planAgenda(item, [moved], at('2026-03-03', '07:00'))?.today[0].status).toBe('pending');
    });

    it('only omits today’s reminders for slots covered by a future entry', () => {
        const original = timed();
        const now = at('2026-03-03', '06:45');
        const revised = draftToItem(
            { ...itemToDraft(original), clockTimes: ['08:00', '20:00'] },
            original.id,
            original,
            now,
        )!;
        const scheduled = planEvent(original, 'tonight', at('2026-03-03', '20:00'));
        const unrelated = planEvent(original, 'other-time', at('2026-03-03', '14:00'));
        const words = { title: () => 'Medicine', note: 'Plan' };
        for (const item of [original, revised]) {
            const ics = planToCalendar([item], [scheduled], words, now);
            expect(ics).toContain('DTSTART:20260303T071500');
            expect(ics).not.toContain('DTSTART:20260303T193000');
            expect(planToCalendar([item], [unrelated], words, now)).toContain('DTSTART:20260303T193000');
        }
    });

    it('excludes a future slot covered by a dose moved to that day and exports the original slot', () => {
        const item = { ...timed(), outcomes: [{ slot: '2026-03-03T07:15', eventId: 'corrected-dose' }] };
        const moved = planEvent(item, 'corrected-dose', at('2026-03-05', '07:00'));
        const ics = planToCalendar(
            [item],
            [moved],
            { title: () => 'Medicine', note: 'Plan' },
            at('2026-03-03', '06:45'),
        );
        expect(ics).toContain('DTSTART:20260303T071500');
        expect(ics).toContain('EXDATE:20260305T071500');
    });

    it('projects the remaining scheduled slots without adding exposure for a skip', () => {
        const item = { ...timed(), outcomes: [{ slot: '2026-03-03T07:15', eventId: null }] };
        const from = clock('2026-03-03', '06:45');
        const regimens = regimensFromPlan([item], [], from);
        expect(dosesAhead(regimens, from, clock('2026-03-04', '21:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '19:30'),
            clock('2026-03-04', '07:15'),
            clock('2026-03-04', '19:30'),
        ]);
    });

    it('projects an untimed half-day plan on the same local dose days as Overview and Quick Log', () => {
        process.env.TZ = 'Europe/Berlin';
        const from = clock('2026-03-30', '12:00');
        const item = draftToItem({ ...oral, freq: 'e1.5' }, 'rotation')!;
        const events = [
            planEvent(item, 'one', at('2026-03-28', '08:00')),
            planEvent(item, 'two', at('2026-03-29', '08:00')),
        ];
        const regimens = regimensFromPlan([item], events, from);
        expect(dosesAhead(regimens, from, clock('2026-03-30', '23:59'))).toEqual([]);
        expect(regimens[0].nextH).toBe(clock('2026-03-31', '08:00'));
        expect(dosesAhead(regimens, from, clock('2026-04-03', '12:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-31', '08:00'),
            clock('2026-04-01', '08:00'),
            clock('2026-04-03', '08:00'),
        ]);
    });

    it.each([
        ['08:00', '2026-03-29', '2026-03-29', ['20260331T080000', '20260401T080000']],
        ['08:00', '2026-03-29', '2026-03-30', ['20260331T080000', '20260401T080000']],
        ['21:00', '2026-03-30', '2026-03-30', ['20260331T210000', '20260402T080000']],
    ])(
        'exports both recurring calendar dates after a %s dose and a dose on %s, from %s',
        (priorTime, lastDay, from, expected) => {
            process.env.TZ = 'Europe/Berlin';
            const item = draftToItem({ ...oral, freq: 'e1.5' }, 'rotation')!;
            const events = [
                planEvent(item, 'one', at('2026-03-28', priorTime)),
                planEvent(item, 'two', at(lastDay, '08:00')),
            ];
            const ics = planToCalendar([item], events, { title: () => 'Medicine', note: 'Plan' }, at(from, '12:00'));

            expect(ics.match(/(?<=DTSTART:)\w+/g)).toEqual(expected);
            expect(ics.match(/RRULE:FREQ=DAILY;INTERVAL=3/g)).toHaveLength(2);
        },
    );

    it.each([
        ['e1.5', '2026-03-28T08:00', '2026-03-30T20:00', '2026-04-01T08:00', '2026-04-02T20:00'],
        ['e1.5', '2026-03-28T00:05', '2026-03-30T23:55', '2026-04-01T11:55', '2026-04-02T23:55'],
        ['e3.5', '2026-03-24T08:00', '2026-03-28T20:00', '2026-04-01T08:00', '2026-04-04T20:00'],
    ])('restarts an untimed %s cadence after a late dose at %s / %s', (freq, prior, last, next, second) => {
        process.env.TZ = 'Europe/Berlin';
        const item = draftToItem({ ...oral, freq }, 'late-rotation')!;
        const events = [
            planEvent(item, 'prior', new Date(prior).getTime()),
            planEvent(item, 'late', new Date(last).getTime()),
        ];
        const now = at('2026-03-31', '07:00');
        const nextDay = next.slice(0, 10);
        const nextH = new Date(next).getTime() / 3600000;
        const secondH = new Date(second).getTime() / 3600000;
        expect(nextUntimedPlanDoseH(item.everyDays, events[1].timeH, events[0].timeH)).toBe(nextH);
        expect(planStatus(item, events, now / 3600000)).toMatchObject({
            kind: 'rest',
            nextH: clock(nextDay, '00:00'),
        });
        expect(quickLogProgress(item, events, now)).toEqual({ state: 'rest', nextAt: at(nextDay, '00:00') });
        const forecast = regimensFromPlan([item], events, now / 3600000);
        expect(dosesAhead(forecast, now / 3600000, secondH + 1).map(event => event.timeH)).toEqual([nextH, secondH]);
        const calendar = planToCalendar([item], events, { title: () => 'Medicine', note: 'Plan' }, now);
        expect(calendar.match(/(?<=DTSTART:)\w+/g)).toEqual(
            [next, second].map(value => value.replace(/[-:]/g, '') + '00'),
        );
    });

    it('keeps a two-day civil leg even when the fall DST change adds an elapsed hour', () => {
        process.env.TZ = 'Europe/Berlin';
        const prior = clock('2026-10-24', '08:00');
        const last = clock('2026-10-26', '08:00');
        expect(last - prior).toBe(49);
        expect(nextUntimedPlanDoseH(1.5, last, prior)).toBe(clock('2026-10-27', '08:00'));
    });

    it.each([
        ['2026-03-23T08:00:10', '2026-03-26T07:59:50', '2026-03-29', '2026-03-30T08:00:10', '2026-04-02T07:59:50'],
        ['2026-03-23T08:00', '2026-03-26T07:45', '2026-03-29', '2026-03-30T08:00', '2026-04-02T07:45'],
        ['2026-03-26T08:00', '2026-03-30T08:15', '2026-04-01', '2026-04-02T08:00', '2026-04-06T08:15'],
    ])('keeps both phases of a twice-weekly patch after logs at %s and %s', (prior, last, from, next, second) => {
        process.env.TZ = 'Europe/Berlin';
        const item = draftToItem({ ...freshDraft(Route.patchApply, Ester.E2), freq: 'e3.5' }, 'rotation')!;
        const events = [
            planEvent(item, 'prior', new Date(prior).getTime()),
            planEvent(item, 'latest', new Date(last).getTime()),
        ];
        const now = at(from, '12:00');
        const nowH = now / 3600000;
        const nextDay = next.slice(0, 10);
        const nextH = new Date(next).getTime() / 3600000;
        const secondH = new Date(second).getTime() / 3600000;

        expect(nextUntimedPlanDoseH(item.everyDays, events[1].timeH, events[0].timeH)).toBe(nextH);
        expect(planStatus(item, events, nowH)).toMatchObject({ kind: 'rest', nextH: clock(nextDay, '00:00') });
        expect(quickLogProgress(item, events, now)).toEqual({ state: 'rest', nextAt: at(nextDay, '00:00') });
        expect(dosesAhead(regimensFromPlan([item], events, nowH), nowH, secondH + 1).map(event => event.timeH)).toEqual(
            [nextH, secondH],
        );
        const calendar = planToCalendar([item], events, { title: () => 'Medicine', note: 'Plan' }, now);
        expect(calendar.match(/(?<=DTSTART:)\w+/g)).toEqual(
            [next, second].map(value => value.slice(0, 16).replace(/[-:]/g, '') + '00'),
        );
        expect(calendar.match(/RRULE:FREQ=DAILY;INTERVAL=7/g)).toHaveLength(2);
    });

    it.each([
        ['2026-03-28T08:00:30', '2026-03-29T08:00:10', '2026-03-31T08:00:30'],
        ['2026-03-28T08:00:19.584', '2026-03-30T08:00:19.585', '2026-03-31T08:00:19.584'],
        ['2026-03-28T08:00', '2026-03-30T08:05', '2026-03-31T08:00'],
        ['2026-10-24T08:00', '2026-10-26T08:10', '2026-10-27T08:00'],
        ['2026-03-28T08:00', '2026-03-30T12:00', '2026-03-31T08:00'],
    ])('pairs one-and-a-half-day logs with clock variation at %s and %s', (prior, last, next) => {
        process.env.TZ = 'Europe/Berlin';
        const hours = (value: string) => new Date(value).getTime() / 3600000;
        expect(nextUntimedPlanDoseH(1.5, hours(last), hours(prior))).toBe(hours(next));
    });

    it.each([
        ['2026-03-28T23:00', '2026-03-29T01:00', '2026-03-30T13:00'],
        ['2026-03-28T23:00', '2026-03-31T01:00', '2026-04-01T13:00'],
        ['2026-03-28T08:00', '2026-03-30T12:00:00.001', '2026-04-01T00:00:00.001'],
    ])('restarts one-and-a-half-day rhythms outside the date or clock window at %s and %s', (prior, last, next) => {
        process.env.TZ = 'Europe/Berlin';
        const hours = (value: string) => new Date(value).getTime() / 3600000;
        expect(nextUntimedPlanDoseH(1.5, hours(last), hours(prior))).toBe(hours(next));
    });

    it('keeps both phases when exporting a paired cadence logged with seconds', () => {
        process.env.TZ = 'Europe/Berlin';
        const item = draftToItem({ ...oral, freq: 'e1.5' }, 'rotation')!;
        const events = ['2026-03-28T08:00:19.584', '2026-03-30T08:00:19.584'].map(value =>
            planEvent(item, value, new Date(value).getTime()),
        );
        const calendar = planToCalendar(
            [item],
            events,
            { title: () => 'Medicine', note: 'Plan' },
            at('2026-03-30', '12:00'),
        );
        expect(calendar.match(/(?<=DTSTART:)\w+/g)).toEqual(['20260331T080000', '20260402T080000']);
    });

    it.each([
        ['e1.5', ['2026-03-28T08:00'], '2026-03-30', ['20260330T200000', '20260401T080000']],
        ['e1.5', ['2026-03-28T21:00', '2026-03-30T08:00'], '2026-04-01', ['20260401T210000', '20260403T090000']],
        ['e1.5', ['2026-03-28T08:00', '2026-03-30T08:00'], '2026-04-01', ['20260401T080000', '20260402T200000']],
        ['e3.5', ['2026-03-23T08:00'], '2026-03-27', ['20260327T200000', '20260331T080000']],
    ])('anchors an overdue %s calendar to the new first reminder for %j on %s', (freq, recorded, from, expected) => {
        process.env.TZ = 'Europe/Berlin';
        const item = draftToItem({ ...oral, freq }, 'overdue-rotation')!;
        const events = recorded.map(value => planEvent(item, value, new Date(value).getTime()));
        const calendar = planToCalendar([item], events, { title: () => 'Medicine', note: 'Plan' }, at(from, '12:00'));
        expect(calendar.match(/(?<=DTSTART:)\w+/g)).toEqual(expected);
        expect(calendar.match(new RegExp(`RRULE:FREQ=DAILY;INTERVAL=${item.everyDays * 2}`, 'g'))).toHaveLength(2);
    });

    it('starts a planned rotation from a future recorded dose when there is no past dose', () => {
        const from = clock('2026-03-30', '04:00');
        const item = draftToItem({ ...oral, freq: 'e1.5' }, 'rotation')!;
        const regimen = regimensFromPlan([item], [planEvent(item, 'future', at('2026-03-30', '08:00'))], from);
        expect(dosesAhead(regimen, from, clock('2026-04-01', '12:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-31', '20:00'),
        ]);
    });

    it('measures on-time adherence against uneven clock slots', () => {
        const item = draftToItem(
            { ...oral, freq: 'd2', clockTimes: ['08:00', '10:00'] },
            'plan',
            undefined,
            at('2026-03-03', '06:30'),
        )!;
        const doses = ['2026-03-03', '2026-03-04', '2026-03-05'].flatMap(day =>
            ['08:00', '10:00'].map(time => planEvent(item, `${day}T${time}`, at(day, time))),
        );
        const [regimen] = regimensFromPlan([item], doses, clock('2026-03-05', '12:00'));
        expect(adherenceOf(regimen, doses)).toEqual({ missRate: 0, jitterSdH: 0 });
    });

    it('counts a missing clock slot and uses an explicit link to measure timing spread', () => {
        const item = draftToItem(
            { ...oral, freq: 'd2', clockTimes: ['08:00', '10:00'] },
            'plan',
            undefined,
            at('2026-03-03', '06:30'),
        )!;
        const doses = [
            planEvent(item, 'late', at('2026-03-03', '09:30')),
            planEvent(item, 'on-time', at('2026-03-03', '10:00')),
            planEvent(item, 'next-day', at('2026-03-04', '10:00')),
        ];
        item.outcomes = [{ slot: '2026-03-03T08:00', eventId: 'late' }];
        const now = at('2026-03-04', '12:00');
        const pending = draftToItem({ ...itemToDraft(item), clockTimes: ['11:00', '13:00'] }, item.id, item, now)!;
        const [regimen] = regimensFromPlan([pending], doses, now / 3600000);
        const habits = adherenceOf(regimen, doses);
        expect(habits.missRate).toBeCloseTo(1 / 3);
        expect(habits.jitterSdH).toBeCloseTo(Math.sqrt(0.5));

        const reconstructed = {
            ...planEvent(item, 'reconstructed', at('2026-03-04', '08:00')),
            reconstructedBatchId: 'batch',
        };
        expect(adherenceOf(regimen, [...doses, reconstructed])).toEqual(habits);
    });

    it('projects earlier slots and replaces only the slot covered by a future entry', () => {
        const item = timed();
        const now = at('2026-03-03', '06:45');
        const from = now / 3600000;
        const future = planEvent(item, 'future-dose', at('2026-03-05', '07:45'));
        expect(handledPlanSlots(item, [future], now)).toEqual(['2026-03-05T07:15']);
        expect(planToCalendar([item], [future], { title: () => 'Medicine', note: 'Plan' }, now)).toContain(
            'EXDATE:20260305T071500',
        );
        const regimens = regimensFromPlan([item], [future], from);
        expect(dosesAhead(regimens, from, clock('2026-03-05', '21:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '07:15'),
            clock('2026-03-03', '19:30'),
            clock('2026-03-04', '07:15'),
            clock('2026-03-04', '19:30'),
            clock('2026-03-05', '19:30'),
        ]);
    });

    it('keeps clock slots open when an unrelated future dose has a different time', () => {
        const item = timed();
        const from = at('2026-03-03', '06:45');
        const future = planEvent(item, 'other-time', at('2026-03-03', '14:00'));
        expect(planAgenda(item, [future], from)?.today.map(row => row.scheduledEvent)).toEqual([undefined, undefined]);
        const regimens = regimensFromPlan([item], [future], from / 3600000);
        expect(dosesAhead(regimens, from / 3600000, clock('2026-03-03', '21:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '07:15'),
            clock('2026-03-03', '19:30'),
        ]);
    });

    it('keeps a nearby slot open when a future entry is closer to a skipped slot', () => {
        const day = '2026-03-03';
        const now = at(day, '06:45');
        const item = draftToItem({ ...oral, freq: 'd2', clockTimes: ['08:00', '09:00'] }, 'nearby', undefined, now)!;
        item.outcomes = [{ slot: `${day}T08:00`, eventId: null }];
        const future = planEvent(item, 'future-dose', at(day, '08:20'));
        expect(handledPlanSlots(item, [future], now)).toEqual([`${day}T08:00`]);
        expect(planAgenda(item, [future], now)?.today[1]).toMatchObject({ time: '09:00', status: 'pending' });
        expect(planAgenda(item, [future], now)?.today[1].scheduledEvent).toBeUndefined();
    });

    it('matches an on-the-minute future entry when converting hours back rounds down', () => {
        process.env.TZ = 'UTC';
        const day = '2030-01-01';
        const now = at(day, '19:00');
        const item = draftToItem({ ...oral, clockTimes: ['19:40'] }, 'future-plan', undefined, now)!;
        const future = planEvent(item, 'future-dose', at(day, '19:40'));
        expect(handledPlanSlots(item, [future], now)).toEqual([`${day}T19:40`]);
    });

    it('keeps overdue clock slots available to log and projects remaining slots at their configured times', () => {
        const item = timed();
        const now = at('2026-03-03', '09:00');
        const from = now / 3600000;
        expect(planAgenda(item, [], now)?.today[0]).toMatchObject({ time: '07:15', status: 'pending' });
        const regimens = regimensFromPlan([item], [], from);
        expect(dosesAhead(regimens, from, clock('2026-03-03', '21:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '19:30'),
        ]);
    });

    it('matches fractional-hour entries without rounding away the most recent dose', () => {
        process.env.TZ = 'UTC';
        const item = draftToItem(
            { ...oral, freq: 'd2', clockTimes: ['08:00', '19:30'] },
            'fractional',
            undefined,
            at('2026-03-03', '06:30'),
        )!;
        const from = clock('2026-03-03', '06:45');
        const recorded = { ...planEvent(item, 'imported', at('2026-03-03', '08:00')), timeH: 492368.00000000023 };
        expect((recorded.timeH * 3600000) / 3600000).toBeLessThan(recorded.timeH);
        const regimens = regimensFromPlan([item], [recorded], from);
        expect(dosesAhead(regimens, from, clock('2026-03-03', '21:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '19:30'),
        ]);
    });

    it('projects the active untimed cadence until a pending timed edit takes effect', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '06:00');
        const pending = draftToItem(
            { ...itemToDraft(untimed), freq: 'd1', clockTimes: ['08:00'] },
            untimed.id,
            untimed,
            now,
        )!;
        const from = now / 3600000;
        const previous = planEvent(pending, 'previous-dose', at('2026-03-02', '19:00'));
        const regimens = regimensFromPlan([pending], [previous], from);
        expect(dosesAhead(regimens, from, clock('2026-03-04', '12:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '07:00'),
            clock('2026-03-03', '19:00'),
            clock('2026-03-04', '08:00'),
        ]);
        const later = clock('2026-03-03', '08:15');
        const laterRegimens = regimensFromPlan([pending], [previous], later);
        expect(dosesAhead(laterRegimens, later, clock('2026-03-04', '12:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '09:00'),
            clock('2026-03-03', '19:00'),
            clock('2026-03-04', '08:00'),
        ]);
    });

    it('projects an overdue untimed dose today and follows the new untimed cadence tomorrow', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '08:15');
        const pending = draftToItem({ ...itemToDraft(untimed), freq: 'd1' }, untimed.id, untimed, now)!;
        const previous = planEvent(pending, 'previous-dose', at('2026-03-02', '19:00'));
        const from = now / 3600000;
        const regimens = regimensFromPlan([pending], [previous], from);
        expect(dosesAhead(regimens, from, clock('2026-03-04', '20:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-03', '09:00'),
            clock('2026-03-03', '19:00'),
            clock('2026-03-04', '19:00'),
        ]);
    });

    it('preserves the overdue projection at the revision boundary without duplicating a midnight slot', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '23:15');
        const previous = planEvent(untimed, 'last-dose', at('2026-03-02', '19:00'));
        const from = now / 3600000;
        const until = clock('2026-03-04', '12:00');
        const projected = (time: string) => {
            const pending = draftToItem(
                { ...itemToDraft(untimed), freq: 'd1', clockTimes: [time] },
                untimed.id,
                untimed,
                now,
            )!;
            return dosesAhead(regimensFromPlan([pending], [previous], from), from, until).map(dose => dose.timeH);
        };
        const midnight = clock('2026-03-04', '00:00');
        expect(projected('08:00')).toEqual([midnight, clock('2026-03-04', '08:00')]);
        expect(projected('00:00')).toEqual([midnight]);
    });

    it('keeps the first untimed dose before a midnight revision when the log is empty', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '23:15');
        const pending = draftToItem(
            { ...itemToDraft(untimed), freq: 'd1', clockTimes: ['08:00'] },
            untimed.id,
            untimed,
            now,
        )!;
        const from = now / 3600000;
        const regimens = regimensFromPlan([pending], [], from);
        expect(dosesAhead(regimens, from, clock('2026-03-04', '12:00')).map(dose => dose.timeH)).toEqual([
            from,
            clock('2026-03-04', '08:00'),
        ]);
    });

    it('uses the last projected dose as the first weekly revision anchor with an empty log', () => {
        process.env.TZ = 'UTC';
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '23:15');
        const weekly = draftToItem({ ...itemToDraft(untimed), freq: 'e7' }, untimed.id, untimed, now)!;
        const from = now / 3600000;
        const until = clock('2026-03-11', '00:00');
        const logged = [planEvent(weekly, 'last-dose', now)];
        const projectedTimes = (events: typeof logged) =>
            dosesAhead(regimensFromPlan([weekly], events, from), from, until).map(dose => dose.timeH);

        expect(projectedTimes(logged)).toEqual([clock('2026-03-10', '23:15')]);
        expect(projectedTimes([])).toEqual([from, ...projectedTimes(logged)]);
    });

    it.each([
        ['UTC', 'd1'],
        ['Asia/Kolkata', 'd1'],
        ['UTC', 'e7'],
    ] as const)('starts the incoming %s untimed %s regimen at local midnight', (timezone, freq) => {
        process.env.TZ = timezone;
        const original = draftToItem(
            { ...oral, freq: 'd1', clockTimes: ['08:00'] },
            'daily',
            undefined,
            at('2026-03-03', '06:30'),
        )!;
        const now = at('2026-03-03', '23:15');
        const pending = draftToItem(
            { ...itemToDraft(original), freq, clockTimes: undefined },
            original.id,
            original,
            now,
        )!;
        const from = now / 3600000;
        const regimens = regimensFromPlan([pending], [], from);
        expect(dosesAhead(regimens, from, clock('2026-03-04', '12:00')).map(dose => dose.timeH)).toEqual([
            clock('2026-03-04', '00:00'),
        ]);
    });

    it('exports the last slot of the day once before tomorrow’s edited schedule', () => {
        const now = at('2026-03-03', '14:00');
        const original = timed();
        const draft = { ...itemToDraft(original), clockTimes: ['08:00', '20:00'] };
        const item = draftToItem(draft, original.id, original, now)!;
        const ics = planToCalendar([item], [], { title: () => 'Medicine', note: 'Plan' }, now);
        const entries = ics.split('BEGIN:VEVENT').slice(1);
        const today = entries.find(entry => entry.includes('DTSTART:20260303T193000'));
        expect(today).toBeDefined();
        expect(today).not.toContain('RRULE:');
        expect(ics).toContain('DTSTART:20260304T080000');
        expect(ics).toContain('DTSTART:20260304T200000');
    });

    it('keeps the remaining inferred reminders as one-offs when clock times resume tomorrow', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '08:00');
        const pending = draftToItem(
            { ...itemToDraft(untimed), clockTimes: ['07:15', '19:30'] },
            untimed.id,
            untimed,
            now,
        )!;
        const ics = planToCalendar([pending], [], { title: () => 'Medicine', note: 'Plan' }, now);
        const interim = ics.split('BEGIN:VEVENT').filter(entry => entry.includes('DTSTART:20260303T'));
        expect(interim).toHaveLength(2);
        expect(interim.map(entry => entry.match(/DTSTART:\w+/)?.[0])).toEqual([
            'DTSTART:20260303T090000',
            'DTSTART:20260303T210000',
        ]);
        expect(interim.join('\n')).not.toContain('RRULE:');
        expect(ics).toContain('DTSTART:20260304T071500');
        expect(ics).toContain('DTSTART:20260304T193000');
    });

    it('keeps today’s inferred reminders when tomorrow’s cadence also has no clock times', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '06:00');
        const pending = draftToItem({ ...itemToDraft(untimed), freq: 'd1' }, untimed.id, untimed, now)!;
        const previous = planEvent(pending, 'previous-dose', at('2026-03-02', '19:00'));
        const ics = planToCalendar([pending], [previous], { title: () => 'Medicine', note: 'Plan' }, now);
        const entries = ics.split('BEGIN:VEVENT').slice(1);
        const today = entries.filter(entry => entry.includes('DTSTART:20260303T'));
        expect(today.map(entry => entry.match(/DTSTART:\w+/)?.[0]).sort()).toEqual([
            'DTSTART:20260303T070000',
            'DTSTART:20260303T190000',
        ]);
        expect(today.join('\n')).not.toContain('RRULE:');
        expect(entries.filter(entry => entry.includes('RRULE:'))).toEqual([
            expect.stringContaining('DTSTART:20260304T190000'),
        ]);
    });

    it('keeps the evening reminder ID when a new morning dose shifts its inferred time', () => {
        const untimed = afterDisablingTimes();
        const now = at('2026-03-03', '06:00');
        const pending = draftToItem(
            { ...itemToDraft(untimed), clockTimes: ['08:00', '20:00'] },
            untimed.id,
            untimed,
            now,
        )!;
        const previous = planEvent(pending, 'previous-dose', at('2026-03-02', '19:00'));
        const morning = planEvent(pending, 'morning-dose', at('2026-03-03', '07:10'));
        const words = { title: () => 'Medicine', note: 'Plan' };
        const before = planToCalendar([pending], [previous], words, now);
        const after = planToCalendar([pending], [previous, morning], words, at('2026-03-03', '08:00'));
        const reminderId = (calendar: string, start: string) =>
            calendar
                .split('BEGIN:VEVENT')
                .find(entry => entry.includes(`DTSTART:${start}`))
                ?.match(/^UID:(.+)\r?$/m)?.[1]
                ?.trim();
        const first = reminderId(before, '20260303T190000');
        expect(first).toBeDefined();
        expect(reminderId(after, '20260303T191000')).toBe(first);
    });
});
