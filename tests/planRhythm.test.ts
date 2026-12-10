import { describe, expect, it } from 'vitest';
import {
    DEFAULT_PK_PARAMS,
    Ester,
    ExtraKey,
    Route,
    applyPKOverrides,
    sublingualThetaFromHold,
    type DoseEvent,
} from '../logic';
import {
    adjustedPlanEvent,
    customSeed,
    draftToItem,
    freshDraft,
    itemToDraft,
    planEvent,
    planStatus,
    normalizePlanItem,
    parseFrequency,
    UNSET_RHYTHM,
    usualFor,
    type PlanItem,
} from '../src/utils/plan';
import { planToCalendar } from '../src/utils/planCalendar';

const item = (over: Partial<PlanItem> = {}): PlanItem => ({
    id: 'p1',
    route: Route.injection,
    ester: Ester.EV,
    doseMG: 4,
    extras: {},
    everyDays: 4,
    timesPerDay: 1,
    ...over,
});

describe('custom plan rhythms', () => {
    it('applies the same decimal normalization to logged and adjusted plan doses', () => {
        const saved = item({ doseMG: 12.499934062706513 });
        expect(planEvent(saved, 'saved', 0).doseMG).toBe(12.5);
        expect(
            adjustedPlanEvent(saved, 'adjusted', 0, {
                unit: 'mg',
                amount: 0.123456789,
                route: saved.route,
                ester: saved.ester,
                placement: { kind: 'untimed' },
            })?.doseMG,
        ).toBe(0.123457);
    });

    it('reads presets and typed whole-number rhythms', () => {
        expect(parseFrequency('e7')).toMatchObject({ everyDays: 7, timesPerDay: 1 });
        expect(parseFrequency('e4')).toMatchObject({ everyDays: 4, timesPerDay: 1 });
        expect(parseFrequency('d5')).toMatchObject({ everyDays: 1, timesPerDay: 5 });
    });

    it('rejects what a half-typed field leaves and values out of range', () => {
        for (const key of ['custom', 'e0', 'e181', 'd0', 'd9', 'e', 'x4', 'e4,5'])
            expect(parseFrequency(key)).toBeNull();
    });

    it('keeps a saved fractional rhythm exactly as it was when the item is opened and saved', () => {
        const odd = item({ everyDays: 4.123456 });
        const back = draftToItem(itemToDraft(odd), odd.id);
        expect(back?.everyDays).toBe(4.123456);
    });

    it('keeps a fractional nasal dose when only the rhythm changes', () => {
        const original = item({ route: Route.nasal, ester: Ester.E2, doseMG: 0.0125, everyDays: 1 });
        const edited = draftToItem({ ...itemToDraft(original), freq: 'e2' }, original.id, original);
        expect(edited).toMatchObject({ everyDays: 2, doseMG: 0.0125 });
    });

    it('a 4-day injection round-trips through the draft', () => {
        const draft = { ...freshDraft(Route.injection, Ester.EV), freq: 'e4' };
        const saved = draftToItem(draft, 'id');
        expect(saved).toMatchObject({ everyDays: 4, timesPerDay: 1 });
        expect(itemToDraft(saved!).freq).toBe('e4');
    });

    it('starts "another rhythm" from the rhythm chosen so far', () => {
        expect(customSeed('e7')).toBe('e7');
        expect(customSeed('e3.5')).toBe('e3.5');
        expect(customSeed('d3')).toBe('d3');
        expect(customSeed('d1')).toBe('e4');
        expect(customSeed(UNSET_RHYTHM)).toBe(UNSET_RHYTHM);
    });

    it.each([
        [Route.nasal, Ester.E2],
        [Route.sc, Ester.TE],
        [Route.pellet, Ester.T],
    ])('requires an explicit dose and interval for %s', (route, ester) => {
        expect(usualFor(route, ester)).toEqual({ dose: '', freq: UNSET_RHYTHM });
    });

    it('no longer accepts an endless rhythm from storage', () => {
        expect(normalizePlanItem({ ...item(), everyDays: Infinity })).toBeNull();
        expect(normalizePlanItem({ ...item(), everyDays: 4 })).toMatchObject({ everyDays: 4 });
    });

    it('alternates local dose days when morning doses follow a one-and-a-half-day rhythm', () => {
        const plan = item({ everyDays: 1.5 });
        const hour = (date: string) => new Date(date).getTime() / 3600000;
        const events = [
            planEvent(plan, 'one', new Date('2026-03-28T08:00').getTime()),
            planEvent(plan, 'two', new Date('2026-03-29T08:00').getTime()),
        ];
        expect(planStatus(plan, events, hour('2026-03-30T08:00'))).toEqual({
            kind: 'rest',
            nextH: hour('2026-03-31T00:00'),
            yesterday: true,
        });
        expect(planStatus(plan, events, hour('2026-03-31T08:00'))).toEqual({ kind: 'due', done: 0, total: 1 });
    });

    it("keeps a sublingual plan's stored absorption fraction when editing another field", () => {
        const theta = 0.4897654321;
        const original = item({
            route: Route.sublingual,
            ester: Ester.E2,
            extras: { [ExtraKey.sublingualTheta]: theta },
        });
        const edited = draftToItem({ ...itemToDraft(original), dose: '1.5' }, original.id, original)!;
        expect(edited.extras).toEqual(original.extras);
        expect(planEvent(edited, 'logged', 0).extras[ExtraKey.sublingualTheta]).toBe(theta);
    });

    it('preserves the stored absorption fraction if PK parameters change while a plan draft is open', () => {
        const original = item({
            route: Route.sublingual,
            ester: Ester.E2,
            extras: { [ExtraKey.sublingualTheta]: DEFAULT_PK_PARAMS.e2_sl_standard },
        });
        const draft = itemToDraft(original);
        expect(draft.slHold).toBe(10);

        try {
            applyPKOverrides({ ...DEFAULT_PK_PARAMS, e2_sl_standard: 0.15 });
            expect(itemToDraft(original).slHold).toBe(8.18);
            expect(draftToItem({ ...draft, dose: '1.5' }, original.id, original)).toMatchObject({
                doseMG: 1.5,
                extras: original.extras,
            });

            const changed = draftToItem({ ...draft, slHold: 8.5 }, original.id, original);
            expect(changed?.extras[ExtraKey.sublingualTheta]).toBe(sublingualThetaFromHold(8.5));
        } finally {
            applyPKOverrides(null);
        }
    });

    it('accepts a custom hold in minutes and stores the dose model fraction', () => {
        const draft = { ...freshDraft(Route.sublingual, Ester.E2), slHold: 8.5 };
        expect(draftToItem(draft, 'custom')?.extras[ExtraKey.sublingualTheta]).toBe(sublingualThetaFromHold(8.5));
        expect(draftToItem({ ...draft, slHold: 0 }, 'invalid')).toBeNull();
    });
});

describe('replacing the previous patch from the plan', () => {
    const patchItem = (over: Partial<PlanItem> = {}): PlanItem =>
        item({
            route: Route.patchApply,
            ester: Ester.E2,
            doseMG: 0,
            extras: { [ExtraKey.releaseRateUGPerDay]: 100, [ExtraKey.patchWearH]: 84 },
            everyDays: 3.5,
            ...over,
        });

    it('saves the preference only when it is switched on, and only on a patch', () => {
        const on = draftToItem({ ...freshDraft(Route.patchApply, Ester.E2), replacePreviousPatch: true }, 'p1');
        expect(on?.replacePreviousPatch).toBe(true);
        expect(draftToItem(freshDraft(Route.patchApply, Ester.E2), 'p1')?.replacePreviousPatch).toBeUndefined();
        expect(
            draftToItem({ ...freshDraft(Route.patchApply, Ester.E2), replacePreviousPatch: false }, 'p1')
                ?.replacePreviousPatch,
        ).toBeUndefined();
        expect(
            draftToItem({ ...freshDraft(Route.injection, Ester.EV), replacePreviousPatch: true }, 'p1')
                ?.replacePreviousPatch,
        ).toBeUndefined();
    });

    it('round-trips the preference when an existing plan is edited', () => {
        const saved = draftToItem({ ...freshDraft(Route.patchApply, Ester.E2), replacePreviousPatch: true }, 'p1');
        expect(itemToDraft(saved!)?.replacePreviousPatch).toBe(true);
        expect(draftToItem(itemToDraft(saved!)!, 'p1')?.replacePreviousPatch).toBe(true);
        // A plan saved before the preference existed edits back with it off.
        expect(itemToDraft(patchItem())?.replacePreviousPatch).toBeUndefined();
    });

    it('reads old plans with the preference off and keeps only a strict true on a patch', () => {
        expect(normalizePlanItem(patchItem())?.replacePreviousPatch).toBeUndefined();
        expect(normalizePlanItem({ ...patchItem(), replacePreviousPatch: true })?.replacePreviousPatch).toBe(true);
        for (const garbage of [false, 1, 'yes', null])
            expect(
                normalizePlanItem({ ...patchItem(), replacePreviousPatch: garbage })?.replacePreviousPatch,
            ).toBeUndefined();
        expect(normalizePlanItem({ ...item(), replacePreviousPatch: true })?.replacePreviousPatch).toBeUndefined();
    });

    it('still logs a regular application for an item that replaces the previous patch', () => {
        expect(planEvent(patchItem({ replacePreviousPatch: true }), 'e1', 0)).toStrictEqual({
            id: 'e1',
            route: Route.patchApply,
            ester: Ester.E2,
            doseMG: 0,
            extras: { [ExtraKey.releaseRateUGPerDay]: 100, [ExtraKey.patchWearH]: 84 },
            timeH: 0,
        });
    });

    it("flipping only the switch keeps an imported patch plan's own wear and extras", () => {
        const imported = patchItem({
            everyDays: 3,
            extras: {
                [ExtraKey.releaseRateUGPerDay]: 100,
                [ExtraKey.patchWearH]: 48,
                futureExtra: 7,
            } as PlanItem['extras'],
        });
        const saved = draftToItem({ ...itemToDraft(imported)!, replacePreviousPatch: true }, imported.id, imported);
        expect(saved?.extras).toEqual({
            [ExtraKey.releaseRateUGPerDay]: 100,
            [ExtraKey.patchWearH]: 48,
            futureExtra: 7,
        });
    });

    it('flipping only the switch keeps a patch saved with no wear duration', () => {
        const imported = patchItem({ everyDays: 3, extras: { [ExtraKey.releaseRateUGPerDay]: 100 } });
        const saved = draftToItem({ ...itemToDraft(imported)!, replacePreviousPatch: true }, imported.id, imported);
        expect(saved?.extras).toEqual({ [ExtraKey.releaseRateUGPerDay]: 100 });
    });

    it('a changed dose or rhythm derives the wear again, and a new plan never saw an original', () => {
        const imported = patchItem({
            everyDays: 3,
            extras: { [ExtraKey.releaseRateUGPerDay]: 100, [ExtraKey.patchWearH]: 48 },
        });
        const reRate = draftToItem({ ...itemToDraft(imported)!, dose: '50' }, imported.id, imported);
        expect(reRate?.extras[ExtraKey.releaseRateUGPerDay]).toBe(50);
        expect(reRate?.extras[ExtraKey.patchWearH]).toBe(72);
        const changed = draftToItem({ ...itemToDraft(imported)!, freq: 'e7' }, imported.id, imported);
        expect(changed?.extras[ExtraKey.patchWearH]).toBe(168);
        expect(draftToItem(freshDraft(Route.patchApply, Ester.E2), 'p1')?.extras[ExtraKey.patchWearH]).toBe(84);
    });
});

describe('plan as a calendar file', () => {
    const now = new Date(2026, 9, 28, 10, 0).getTime();
    const lastAt = (daysAgo: number, h: number, m: number): DoseEvent => ({
        id: `e${daysAgo}`,
        route: Route.injection,
        ester: Ester.EV,
        doseMG: 4,
        extras: {},
        timeH: new Date(2026, 9, 28 - daysAgo, h, m).getTime() / 3600000,
    });
    const words = { title: (i: PlanItem) => `EV ${i.doseMG} mg, injection`, note: 'From your plan; log it.' };

    it('repeats every 4 days from the next due day, at the time last logged', () => {
        const ics = planToCalendar([item()], [lastAt(1, 20, 57)], words, now);
        expect(ics).toContain('DTSTART:20261031T205700');
        expect(ics).toContain('RRULE:FREQ=DAILY;INTERVAL=4');
        expect(ics).toContain('UID:plan-p1-0@oyama-tracker');
        expect(ics).toContain('SUMMARY:EV 4 mg\\, injection');
        expect(ics).toContain('DESCRIPTION:From your plan\\; log it.');
    });

    it('gives each of several daily doses its own series, spread through the day', () => {
        const ics = planToCalendar(
            [item({ everyDays: 1, timesPerDay: 2, route: Route.oral, ester: Ester.E2 })],
            [],
            words,
            now,
        );
        expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
        expect(ics).toContain('DTSTART:20261028T090000');
        expect(ics).toContain('DTSTART:20261028T210000');
    });

    it('writes a patch changed every 3.5 days as two weekly series 84 hours apart', () => {
        const ics = planToCalendar(
            [item({ everyDays: 3.5, route: Route.patchApply, ester: Ester.E2 })],
            [],
            words,
            now,
        );
        expect(ics.match(/RRULE:FREQ=DAILY;INTERVAL=7/g)).toHaveLength(2);
        expect(ics).toContain('DTSTART:20261028T090000');
        expect(ics).toContain('DTSTART:20261031T210000');
    });

    it('starts a patch put on today at the next change, then alternates 84 hours apart', () => {
        const patch = item({ everyDays: 3.5, route: Route.patchApply, ester: Ester.E2 });
        const putOn: DoseEvent = {
            id: 'p',
            route: Route.patchApply,
            ester: Ester.E2,
            doseMG: 0,
            extras: {},
            timeH: new Date(2026, 9, 28, 9, 0).getTime() / 3600000,
        };
        const ics = planToCalendar([patch], [putOn], words, now);
        expect(ics).toContain('DTSTART:20261031T210000');
        expect(ics).toContain('DTSTART:20261104T090000');
    });

    it('reminds every dose of the day from the first due day, one earlier than the last logged included', () => {
        const pill = item({ everyDays: 1, timesPerDay: 2, route: Route.oral, ester: Ester.E2 });
        const lastNight: DoseEvent = {
            id: 'n',
            route: Route.oral,
            ester: Ester.E2,
            doseMG: 2,
            extras: {},
            timeH: new Date(2026, 9, 27, 20, 0).getTime() / 3600000,
        };
        const ics = planToCalendar([pill], [lastNight], words, new Date(2026, 9, 28, 6, 0).getTime());
        expect(ics).toContain('DTSTART:20261028T080000');
        expect(ics).toContain('DTSTART:20261028T200000');
    });

    it('encodes a plan id before it reaches the calendar UID', () => {
        const ics = planToCalendar([item({ id: 'p1\r\nBEGIN:VEVENT\r\nSUMMARY:Injected' })], [], words, now);
        expect(ics).not.toContain('\r\nSUMMARY:Injected');
        expect(ics).toContain('UID:plan-p1%0D%0ABEGIN%3AVEVENT%0D%0ASUMMARY%3AInjected-0@oyama-tracker');
    });

    it('folds long lines at 75 bytes with CRLF and a leading space', () => {
        const long = { ...words, note: '注'.repeat(60) };
        const ics = planToCalendar([item()], [], long, now);
        for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
        expect(ics).toMatch(/\r\n [^\r]/);
    });
});
