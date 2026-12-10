import { afterEach, expect, it, vi } from 'vitest';
import { projectForecast, type ForecastRequest } from '../../src/application/forecastProjection';
import * as engine from '../../src/domain/engine';
import * as regimen from '../../src/utils/regimen';
import { regimensFromPlan } from '../../src/utils/plan';
import { localPlanDay } from '../../src/utils/planOccurrences';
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
            events,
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
