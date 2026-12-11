import { afterEach, expect, it, vi } from 'vitest';
import { projectForecast, type ForecastRequest } from '../../src/application/forecastProjection';
import { resolveParams } from '../../src/domain/dispatch';
import * as engine from '../../src/domain/engine';
import { PrecomputedEventModel } from '../../src/domain/shared/eventModel';
import * as regimen from '../../src/utils/regimen';
import { regimensFromPlan } from '../../src/utils/plan';
import { localPlanDay, revisePlanSchedule, shiftPlanDay } from '../../src/utils/planOccurrences';
import { fixtureCases, frozen, NOW_H } from '../../mobile/probe/reference';
import { dose, lab, regimen as recordedRegimen } from '../helpers';

const request = (): ForecastRequest => {
    const events = [6, 30, 54].map((age, index) => ({
        ...fixtureCases.oral[0],
        id: `synthetic-${index}`,
        timeH: NOW_H - age,
    }));
    return {
        input: {
            events,
            weight: 70,
            birthYear: null,
            labResults: [],
            calibrationMethod: 'off',
            calibrationHistoryMode: 'forward',
            isTransmasc: false,
            nowH: NOW_H,
            horizonH: 4 * 7 * 24,
            target: { low: 100, high: 200 },
            fitErrPct: null,
        },
        pkParams: null,
        regimens: regimen.detectRegimens(events, NOW_H),
        plans: [
            {
                id: 'synthetic-a',
                spec: {
                    route: engine.Route.oral,
                    ester: engine.Ester.E2,
                    doseMG: 2,
                    intervalH: 24,
                    startH: NOW_H + 6,
                    replace: true,
                    extras: {},
                },
            },
        ],
    };
};
afterEach(() => {
    vi.restoreAllMocks();
    engine.applyPKOverrides(null);
});
it('publishes the same current/plan calculations together under captured parameters', () => {
    const r = request();
    r.pkParams = { ...engine.DEFAULT_PK_PARAMS, e2_oral_bio: 0.08 };
    const actual = frozen(() => projectForecast(r, new Map()));
    const before = engine.getActivePKParams();
    engine.applyPKOverrides(r.pkParams);
    try {
        expect(actual.current).toEqual(frozen(() => regimen.forecastCurrent(r.input, r.regimens)));
        expect(actual.results['synthetic-a']).toEqual(
            frozen(() => regimen.forecastPlan(r.input, r.regimens, r.plans[0].spec!)),
        );
    } finally {
        engine.applyPKOverrides(before);
    }
});
it('keeps logged history and its washout at a four-week horizon without a modeled regimen', () => {
    const r = request();
    r.regimens = [];

    const { current } = frozen(() => projectForecast(r, new Map()));
    expect(current).not.toBeNull();
    expect(Math.max(...current!.series.value)).toBeGreaterThan(0);
    expect(current!.series.timeH.at(-1)).toBeGreaterThanOrEqual(NOW_H + r.input.horizonH);
    expect(current!.stats.peak).toBeLessThan(1);
});
it('extends personalized clearance through the entire eight-week washout', () => {
    frozen(() => {
        const r = request();
        const timeH = NOW_H - 200;
        const events = [dose(engine.Route.injection, engine.Ester.EU, 20, timeH)];
        const horizonH = 8 * 7 * 24;
        const throughH = NOW_H + horizonH;
        const pk = engine.getActivePKParams();

        const simulateClearance = (kMul: number) => {
            engine.applyPKOverrides({
                ...pk,
                e2_kClear: pk.e2_kClear * kMul,
                e2_kClearInj: pk.e2_kClearInj * kMul,
            });
            try {
                return engine.runSimulation(events, 70, null, { throughH })!;
            } finally {
                engine.applyPKOverrides(pk);
            }
        };
        const personal = simulateClearance(0.6);
        const labResults = [12, 72, 192].map(offset => {
            const at = timeH + offset;
            return lab(at, engine.interpolateConcentration_E2(personal, at)!);
        });
        const input = {
            ...r.input,
            events: events.map(event => ({ ...event, reconstructedBatchId: 'synthetic-history' })),
            labResults,
            horizonH,
            calibrationMethod: 'mipd' as const,
            calibrationHistoryMode: 'retrospective' as const,
        };
        const base = engine.runSimulation(events, 70, null, { throughH })!;
        const fit = engine.computeCalibration(base, events, 70, labResults, 'mipd', 'retrospective');
        expect(fit.kMul).toBeLessThan(0.9);
        const reference = simulateClearance(fit.kMul);
        const series = regimen.forecastCurrent(input, [])!.series;
        for (const days of [28, 42, 55]) {
            const i = series.timeH.findIndex(time => time >= NOW_H + days * 24);
            const expected = fit.scale * engine.interpolateConcentration_E2(reference, series.timeH[i])!;
            expect(Math.abs(series.value[i] / expected - 1)).toBeLessThan(0.02);
        }
    });
});
it('checks steady state for a continuing long-interval plan with no doses due inside the forecast', () => {
    const intervalH = 60 * 24;
    const events = recordedRegimen(engine.Route.pellet, engine.Ester.T, 75, intervalH, 7, NOW_H - 24);
    const r = request();
    r.input = { ...r.input, events, isTransmasc: true, horizonH: 8 * 7 * 24 };
    r.plans = [];
    r.regimens = regimensFromPlan(
        [
            {
                id: 'pellets',
                route: engine.Route.pellet,
                ester: engine.Ester.T,
                doseMG: 75,
                everyDays: 60,
                timesPerDay: 1,
                extras: {},
            },
        ],
        events,
        NOW_H,
    );

    expect(regimen.dosesAhead(r.regimens, NOW_H, NOW_H + r.input.horizonH)).toHaveLength(0);
    expect(frozen(() => projectForecast(r, new Map())).current?.steadyAfterH).toBeGreaterThan(0);
});
it('does not report steady state for a saved cadence after the last pellet has washed out', () => {
    const r = request();
    const pellet = dose(engine.Route.pellet, engine.Ester.T, 100, NOW_H - 421 * 24);
    const firstDay = localPlanDay((NOW_H + 50 * 24) * 3_600_000);
    r.input = { ...r.input, events: [pellet], isTransmasc: true, horizonH: 4 * 7 * 24 };
    r.plans = [];
    r.regimens = regimensFromPlan(
        [
            {
                id: 'pellets',
                route: engine.Route.pellet,
                ester: engine.Ester.T,
                doseMG: 100,
                everyDays: 60,
                timesPerDay: 1,
                extras: {},
                schedule: [{ effectiveOn: firstDay, firstDay, everyDays: 60, timesPerDay: 1, clockTimes: ['08:00'] }],
            },
        ],
        [pellet],
        NOW_H,
    );

    const { current } = frozen(() => projectForecast(r, new Map()));
    expect(current?.stats.peak).toBe(0);
    expect(current?.steadyAfterH).toBeNull();
});
it('does not use a positive historical pellet cycle to mark a zero four-week forecast steady', () => {
    const r = request();
    const pellet = dose(engine.Route.pellet, engine.Ester.T, 100, NOW_H - 200 * 24);
    r.input = { ...r.input, events: [pellet], isTransmasc: true };
    r.regimens = regimensFromPlan([{ ...pellet, everyDays: 60, timesPerDay: 1 }], [pellet], NOW_H);
    r.plans = [];

    const { current } = frozen(() => projectForecast(r, new Map()));
    expect(current?.band?.hi.every(value => value === 0)).toBe(true);
    expect(current?.steadyAfterH).toBeNull();
});
it('does not use pre-lapse cycles to mark a falling pellet forecast or a restart steady', () => {
    const r = request();
    const intervalH = 60 * 24;
    const events = recordedRegimen(engine.Route.pellet, engine.Ester.T, 100, intervalH, 7, NOW_H - 135 * 24);
    const { route, ester, doseMG, extras } = events[0];
    r.input = { ...r.input, events, isTransmasc: true };
    r.regimens = regimensFromPlan(
        [{ id: 'pellets', route, ester, doseMG, extras, everyDays: 60, timesPerDay: 1 }],
        events,
        NOW_H,
    );
    r.plans = [
        {
            id: 'restart',
            spec: { route, ester, doseMG, extras, intervalH, startH: NOW_H + 24, replace: true },
        },
    ];

    const { current, results } = frozen(() => projectForecast(r, new Map()));
    expect(current?.band?.hi[0]).toBeGreaterThan(0);
    expect(current?.band?.hi.at(-1)).toBe(0);
    expect(current?.steadyAfterH).toBeNull();
    expect(results.restart?.steadyAfterH).toBeNull();
    expect(results.restart?.steadyFromH).toBe(NOW_H + 24);
});
it('invalidates an untimed synthetic forecast when a dose moves past a replacement within the hour', () => {
    const r = request();
    const plan = {
        ...r.plans[0].spec!,
        route: engine.Route.injection,
        ester: engine.Ester.EV,
        intervalH: 7 * 24,
        startH: NOW_H + 24.5,
    };
    const current = {
        id: 'untimed-oral',
        route: engine.Route.oral,
        ester: engine.Ester.E2,
        doseMG: 2,
        everyDays: 1,
        timesPerDay: 1,
        extras: {},
    };
    const keyAt = (nowH: number) => {
        const input = { ...r.input, events: [], nowH };
        return regimen.forecastScheduleKey(input, regimensFromPlan([current], [], nowH), [plan]);
    };
    expect(keyAt(NOW_H + 0.49)).toBe(keyAt(NOW_H + 0.47));
    expect(keyAt(NOW_H + 0.51)).not.toBe(keyAt(NOW_H + 0.49));
});
it('uses actual clock-slot logs to decide whether a timed pellet cadence is still steady', () => {
    const r = request();
    const everyDays = 70;
    const day = localPlanDay(NOW_H * 3_600_000);
    const firstDay = shiftPlanDay(day, -7 * everyDays);
    const slot = `${day}T08:00`;
    const slotH = new Date(`${slot}:00`).getTime() / 3_600_000;
    const events = Array.from({ length: 7 }, (_, index) => {
        const day = shiftPlanDay(firstDay, index * everyDays);
        const at = new Date(`${day}T08:00:00`).getTime() / 3_600_000;
        return dose(engine.Route.pellet, engine.Ester.T, 100, at);
    });
    const { route, ester, doseMG, extras } = events[0];
    const plan = {
        id: 'timed-pellets',
        route,
        ester,
        doseMG,
        extras,
        everyDays,
        timesPerDay: 1,
        schedule: [{ firstDay, effectiveOn: firstDay, everyDays, timesPerDay: 1, clockTimes: ['08:00'] }],
    };
    const clock = vi.spyOn(Date, 'now');
    const forecastAt = (nowH: number, eventId: string | null | undefined, doses = events, schedule = plan.schedule) => {
        clock.mockReturnValue(nowH * 3_600_000);
        return projectForecast(
            {
                ...r,
                input: { ...r.input, events: doses, nowH, isTransmasc: true },
                regimens: regimensFromPlan(
                    [{ ...plan, schedule, outcomes: eventId === undefined ? [] : [{ slot, eventId }] }],
                    doses,
                    nowH,
                ),
                plans: [],
            },
            new Map(),
        ).current;
    };

    expect(forecastAt(slotH - 1, undefined)?.steadyAfterH).toBeGreaterThan(0);
    expect(forecastAt(slotH, undefined)?.steadyAfterH).toBeGreaterThan(0);
    expect(forecastAt(slotH - 1, null)?.steadyAfterH).toBeNull();
    const skipped = forecastAt(slotH + 12, null);
    expect(skipped?.band?.hi[0]).toBeGreaterThan(skipped?.band?.hi.at(-1) ?? Infinity);
    expect(skipped?.steadyAfterH).toBeNull();
    expect(forecastAt(slotH + 12, undefined)?.steadyAfterH).toBeNull();

    const taken = dose(route, ester, doseMG, slotH + 2);
    expect(forecastAt(slotH + 12, taken.id, [...events, taken])?.steadyAfterH).toBeGreaterThan(0);
    const resumed = forecastAt(slotH + 12, taken.id, [...events.slice(0, -1), taken]);
    expect(resumed?.steadyFromH).toBe(taken.timeH);
    expect(resumed?.steadyAfterH).toBeNull();

    const editAtMs = (slotH + 12) * 3_600_000;
    const clockEdit = revisePlanSchedule(plan, ['09:00'], undefined, plan.schedule, editAtMs)!;
    const withClockEdit = forecastAt(slotH + 36, taken.id, [...events, taken], clockEdit);
    expect(withClockEdit?.steadyFromH).toBe(events[0].timeH);
    expect(withClockEdit?.steadyAfterH).toBeGreaterThan(0);

    const newRhythm = revisePlanSchedule({ ...plan, everyDays: 77 }, ['09:00'], undefined, plan.schedule, editAtMs)!;
    const withRhythmEdit = forecastAt(slotH + 36, taken.id, [...events, taken], newRhythm);
    expect(withRhythmEdit?.steadyFromH).toBeGreaterThan(taken.timeH);
    expect(withRhythmEdit?.steadyAfterH).toBeNull();
});
it('skips expired total-dose patches when evaluating the forecast window', () => {
    const r = request();
    r.input.events = recordedRegimen(engine.Route.patchApply, engine.Ester.E2, 2, 84, 6, NOW_H - 365 * 24);
    r.regimens = [];
    r.plans = [];
    let futureEvaluations = 0;
    const amount = PrecomputedEventModel.prototype.amount;
    PrecomputedEventModel.prototype.amount = function (timeH: number) {
        if (timeH >= NOW_H) futureEvaluations++;
        return amount.call(this, timeH);
    };
    try {
        const { current } = frozen(() => projectForecast(r, new Map()));
        expect(current?.runs).toBe(48);
        expect(futureEvaluations).toBe(0);
    } finally {
        PrecomputedEventModel.prototype.amount = amount;
    }
});
it('samples the sublingual forecast band exactly regardless of expired history', () => {
    const { input, plans } = request();
    const plan = { ...plans[0].spec!, route: engine.Route.sublingual, startH: NOW_H + 0.5 };
    const first = dose(plan.route, plan.ester, plan.doseMG, plan.startH);
    const at = NOW_H + 4;
    const model = new PrecomputedEventModel(first, [first], resolveParams(first, input.birthYear, input.weight));
    const expected = (model.amount(at) * 1e9) / (engine.CorePK.vdPerKG * input.weight * 1000);
    const expired = dose(engine.Route.oral, engine.Ester.E2, 2, NOW_H - 365 * 24);

    const withoutHistory = frozen(() => regimen.forecastPlan({ ...input, events: [] }, [], plan))!;
    const withHistory = frozen(() => regimen.forecastPlan({ ...input, events: [expired] }, [], plan))!;
    const i = withoutHistory.band!.timeH.indexOf(at);
    expect(withoutHistory.band?.lo[i]).toBeCloseTo(expected, 8);
    expect(withHistory.band).toEqual(withoutHistory.band);
});
it('keeps a timing-jitter forecast band invariant when a washed-out dose is added', () => {
    const { input, plans } = request();
    const plan = { ...plans[0].spec!, route: engine.Route.sublingual, startH: NOW_H + 0.5 };
    const recent = [73.75, 48.5, 25, 1].map(age => dose(plan.route, plan.ester, plan.doseMG, NOW_H - age));
    const regimens = regimensFromPlan([{ ...plan, id: 'daily', everyDays: 1, timesPerDay: 1 }], recent, NOW_H);
    const expired = dose(engine.Route.oral, engine.Ester.E2, 2, NOW_H - 365 * 24);

    const baseline = frozen(() => regimen.forecastPlan({ ...input, events: recent }, regimens, plan))!;
    const withExpiredDose = frozen(() =>
        regimen.forecastPlan({ ...input, events: [...recent, expired] }, regimens, plan),
    )!;
    const i = baseline.band!.timeH.indexOf(NOW_H + 4);
    expect(baseline.band!.hi[i]).toBeGreaterThan(baseline.band!.lo[i]);
    expect(withExpiredDose.band).toEqual(baseline.band);
    expect(withExpiredDose.range).toEqual(baseline.range);
});
it('keeps the active older pellet in the What-if uncertainty band', () => {
    const r = request();
    r.input = {
        ...r.input,
        events: [dose(engine.Route.pellet, engine.Ester.T, 200, NOW_H - 130 * 24)],
        isTransmasc: true,
    };
    r.regimens = [];
    r.plans = [];
    const { current } = frozen(() => projectForecast(r, new Map()));
    expect(current?.band?.lo[0]).toBeGreaterThan(0);
    const i = current!.series.timeH.indexOf(NOW_H);
    expect(current!.band!.lo[0]).toBeCloseTo(current!.series.value[i], 5);
});
it('keeps current estimates from doses projected by a regimen without logged doses', () => {
    const r = request();
    r.input.events = [];

    expect(frozen(() => projectForecast(r, new Map())).current?.stats.peak).toBeGreaterThan(0);
});
it('reuses equivalent inputs and invalidates same-length dose edits and PK profile changes', () => {
    const cache = new Map<string, regimen.Scenario | null>();
    const firstInput = request();
    const first = frozen(() => projectForecast(firstInput, cache));
    expect(frozen(() => projectForecast(structuredClone(firstInput), cache)).current).toBe(first.current);
    const changed = structuredClone(firstInput);
    changed.input.events[0].doseMG *= 2;
    const next = frozen(() => projectForecast(changed, cache));
    expect(next.current).not.toBe(first.current);
    expect(next.current!.series.value).not.toEqual(first.current!.series.value);
    const custom = frozen(() =>
        projectForecast({ ...firstInput, pkParams: { ...engine.DEFAULT_PK_PARAMS, e2_oral_bio: 0.08 } }, cache),
    );
    expect(custom.results['synthetic-a']!.series.value).not.toEqual(first.results['synthetic-a']!.series.value);
});
it('restores the current UI parameters even when a captured scenario computation throws', () => {
    engine.applyPKOverrides({ ...engine.DEFAULT_PK_PARAMS, e2_oral_bio: 0.07 });
    const before = engine.getActivePKParams();
    vi.spyOn(regimen, 'forecastPlan').mockImplementationOnce(() => {
        throw new Error('synthetic failure');
    });
    expect(() => frozen(() => projectForecast(request(), new Map()))).toThrow('synthetic failure');
    expect(engine.getActivePKParams()).toEqual(before);
});
