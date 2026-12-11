import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { screenModelView, type AppModelView } from '../../src/application/appModelView';
import { projectEngineScreen, type EngineScreenCache } from '../../src/application/engineScreen';
import { screenSampleTimes } from '../../src/application/engineScreenSamples';
import type { EngineInput } from '../../src/application/engineProtocol';
import { executeEngineTask } from '../../src/application/engineTask';
import { EngineTaskCache } from '../../src/application/engineTaskCache';
import { defaultModelEvents } from '../../src/domain/dispatch';
import * as engine from '../../src/domain/engine';
import { useWebAppModel } from '../../src/hooks/useWebAppModel';
import { regimensFromPlan } from '../../src/utils/plan';
import { localPlanDay } from '../../src/utils/planOccurrences';
import { detectRegimens, dosesAhead } from '../../src/utils/regimen';
import { fixtureCases, NOW_H, frozen } from '../../mobile/probe/reference';

const input = (events = fixtureCases.injection): EngineInput => ({
    events,
    weightKG: 70,
    birthYear: null,
    pkParams: null,
    labs: [],
    calibrationMethod: 'off',
    historyMode: 'forward',
    nowMs: NOW_H * 3_600_000,
    sampleTimesH: [NOW_H, NOW_H],
    screen: { nowMs: NOW_H * 3_600_000, regimens: null },
});
const fit = (): engine.CalibrationResult => ({
    method: 'ou_kalman',
    scale: 1,
    kMul: 1,
    halfLifeDeltaPct: 0,
    n: 0,
    fitErrPct: null,
    points: [],
    factorFn: h => (h < NOW_H - 8.123 ? 1 : 2),
    factorSdFn: h => (h < NOW_H - 8.123 ? 0.1 : 0.2),
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    engine.applyPKOverrides(null);
});
it('uses a deterministic unique union, including times not on either curve grid', () => {
    const request = input();
    request.labs = [{ id: 'synthetic', timeH: NOW_H - 8.123, concValue: 100, unit: 'pg/ml' }];
    const simulation = frozen(() => engine.runSimulation(request.events, 70));
    const result = projectEngineScreen(request, simulation, fit());
    expect(result.sampleTimesH).toEqual(screenSampleTimes(request, simulation, null));
    expect(new Set(result.sampleTimesH).size).toBe(result.sampleTimesH.length);
    expect(result.sampleTimesH).toContain(request.labs[0].timeH);
    expect(result.factors).toEqual(result.sampleTimesH.map(fit().factorFn));
    expect(result.factorSDs).toEqual(result.sampleTimesH.map(fit().factorSdFn!));
    expect(result.factors[result.sampleTimesH.indexOf(request.labs[0].timeH)]).toBe(2);
});
it('projects empty and prediction-disabled models without inventing a curve or SD function', () => {
    const request = input([]);
    const calibration = fit();
    delete calibration.factorSdFn;
    const result = projectEngineScreen(request, null, calibration);
    expect(result.simulationAhead).toBeNull();
    expect(result.factorSDs).toBeNull();
    expect(result.sampleTimesH).toEqual([NOW_H]);
});
it('projects a modeled plan without a baseline simulation', () => {
    const request = input([]);
    request.screen!.regimens = regimensFromPlan(
        [
            {
                id: 'modeled-plan',
                route: engine.Route.oral,
                ester: engine.Ester.E2,
                doseMG: 2,
                everyDays: 1,
                timesPerDay: 1,
                extras: {},
            },
        ],
        [],
        NOW_H,
    );
    const result = projectEngineScreen(request, null, fit());
    expect(result.simulationAhead).not.toBeNull();
    expect(engine.interpolateConcentration_E2(result.simulationAhead!, NOW_H + 26)).toBeGreaterThan(0);
    expect(result.sampleTimesH).toContain(result.simulationAhead!.timeH.at(-1));
});
it('projects a weekly plan beyond the end of an old dose baseline', () => {
    const events = [
        { ...fixtureCases.oral[0], timeH: NOW_H - 30 * 24 },
        { ...fixtureCases.oral[0], id: 'nasal', route: engine.Route.nasal, timeH: NOW_H - 24 },
    ];
    const request = input(defaultModelEvents(events));
    const firstDay = localPlanDay((NOW_H + 4 * 24) * 3_600_000);
    request.screen!.regimens = regimensFromPlan(
        [
            {
                id: 'weekly',
                route: engine.Route.oral,
                ester: engine.Ester.E2,
                doseMG: 2,
                everyDays: 7,
                timesPerDay: 1,
                extras: {},
                schedule: [{ everyDays: 7, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] }],
            },
        ],
        events,
        NOW_H,
    );
    const baseline = frozen(() => engine.runSimulation(request.events, 70))!;
    expect(baseline.timeH.at(-1)).toBeCloseTo(NOW_H + 24);
    expect(dosesAhead(request.screen!.regimens, NOW_H, NOW_H + 24)).toHaveLength(0);

    const result = projectEngineScreen(request, baseline, fit());
    expect(result.simulationAhead).not.toBeNull();
    expect(Math.max(...result.simulationAhead!.concPGmL_E2)).toBeGreaterThan(0);
});

it('reuses the untimed projection for readout ticks within the same hour', () => {
    const request = input([]);
    const plan = [
        {
            id: 'untimed',
            route: engine.Route.oral,
            ester: engine.Ester.E2,
            doseMG: 2,
            everyDays: 1,
            timesPerDay: 1,
            extras: {},
        },
    ];
    const cache = new EngineTaskCache();
    const at = (hours: number) => {
        const nowH = NOW_H + hours;
        const regimens = regimensFromPlan(plan, [], nowH);
        const output = executeEngineTask({ ...request, screen: { nowMs: nowH * 3_600_000, regimens } }, cache);
        return { projection: output.screen!.simulationAhead, firstDose: dosesAhead(regimens, nowH, nowH + 48)[0] };
    };

    const first = at(0.25);
    const tick = at(0.5);
    const nextHour = at(1.25);
    expect(tick.projection).toBe(first.projection);
    expect(first.firstDose.timeH).toBe(NOW_H + 1);
    expect(nextHour.firstDose.timeH).toBe(NOW_H + 2);
    expect(nextHour.projection).not.toBe(tick.projection);
});

it.each(['mipd', 'ekf', 'bayes', 'mcmc'] as const)('retains the fitted %s patch tail below nominal washout', method => {
    const timeH = NOW_H - 30 * 24;
    const [{ route, ester, doseMG, extras }] = fixtureCases.patch;
    const request = input([{ ...fixtureCases.patch[0], timeH }]);
    request.calibrationMethod = method;
    const params = engine.getActivePKParams();
    const personal = frozen(() =>
        engine.runSimulationWithParams(request.events, 70, {
            ...params,
            e2_kClear: params.e2_kClear * 0.5,
        }),
    )!;
    request.labs = [24, 73, 81].map((offset, index) => ({
        id: `synthetic-slow-${index}`,
        timeH: timeH + offset,
        concValue: engine.interpolateConcentration_E2(personal, timeH + offset)!,
        unit: 'pg/ml',
    }));
    const firstDay = localPlanDay((NOW_H + 3 * 24) * 3_600_000);
    const regimens = regimensFromPlan(
        [
            {
                id: 'patch',
                route,
                ester,
                doseMG,
                extras,
                everyDays: 14,
                timesPerDay: 1,
                schedule: [{ everyDays: 14, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] }],
            },
        ],
        request.events,
        NOW_H,
    );
    request.screen!.regimens = regimens;
    const { screen, calibration } = executeEngineTask(request);
    const ahead = screen!.simulationAhead!;
    const future = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const afterWear = future[0].timeH + 72;
    const i = ahead.timeH.findIndex((h, j) => h > afterWear && ahead.concPGmL_E2[j] < 0.95);
    const nominalZero = ahead.timeH.findIndex((h, j) => h > afterWear && ahead.concPGmL_E2[j] === 0);
    const projectedE2 = screen!.predictionE2!;

    expect(calibration.kMul).toBeLessThan(0.8);
    expect(projectedE2[i]).toBeGreaterThan(3);
    expect(projectedE2[i]).toBeLessThan(30);
    expect(projectedE2[nominalZero]).toBeGreaterThan(0);
    expect(projectedE2.at(-1)).toBe(0);
});

function fittedProjection(method: engine.CalibrationMethod, switchRoute = false) {
    const timeH = NOW_H - 30 * 24;
    const dose = { ...fixtureCases.injection[0], timeH };
    const request = input([dose]);
    request.calibrationMethod = method;
    const pk = engine.getActivePKParams();
    const personalParams = {
        ...pk,
        e2_kClear: pk.e2_kClear * 1.6,
        e2_kClearInj: pk.e2_kClearInj * 1.6,
    };
    const personal = frozen(() => engine.runSimulationWithParams(request.events, 70, personalParams))!;
    request.labs = [12, 72, 152].map((offset, index) => {
        const h = timeH + offset;
        return {
            id: `synthetic-lab-${index}`,
            timeH: h,
            concValue: engine.interpolateConcentration_E2(personal, h)! * (switchRoute ? 2.8 : 1),
            unit: 'pg/ml',
        };
    });
    const firstDay = localPlanDay((NOW_H + 3 * 24) * 3_600_000);
    const { route, ester, doseMG, extras } = switchRoute
        ? { route: engine.Route.sublingual, ester: engine.Ester.E2, doseMG: 2, extras: {} }
        : dose;
    const regimens = regimensFromPlan(
        [
            {
                id: 'weekly',
                route,
                ester,
                doseMG,
                extras,
                everyDays: 7,
                timesPerDay: 1,
                schedule: [{ everyDays: 7, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] }],
            },
        ],
        request.events,
        NOW_H,
    );
    request.screen!.regimens = regimens;
    return { request, regimens, pk };
}

it.each(['mipd', 'ekf'] as const)('uses the fitted %s clearance for future doses on web and mobile', method => {
    const { request, regimens, pk } = fittedProjection(method);
    const cache = new EngineTaskCache();
    const output = executeEngineTask(request, cache);
    const mobile = screenModelView(output);
    let web: AppModelView | undefined;
    function ReadWebModel() {
        web = useWebAppModel({
            ...request,
            scope: { backend: 'offline', owner: 'local', mode: 'transfem' },
            regimens,
            withPrediction: true,
        });
        return null;
    }
    frozen(() => renderToStaticMarkup(createElement(ReadWebModel)));

    expect(mobile.calibration.kMul).toBeGreaterThan(1.15);
    const projectedDoses = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const { kMul, scale } = mobile.calibration;
    const combined = [...request.events, ...projectedDoses];
    const labH = request.labs.at(-1)!.timeH;
    for (const model of [mobile, web!]) {
        const projection = model.simulationAhead!;
        const i = projection.timeH.findIndex(h => h >= projectedDoses[0].timeH + 48);
        const sampleH = projection.timeH[i];
        const reference = engine.runSimulationWithParams(
            combined,
            70,
            { ...pk, e2_kClear: pk.e2_kClear * kMul, e2_kClearInj: pk.e2_kClearInj * kMul },
            null,
            { sampleTimesH: [sampleH] },
        )!;
        const expected = reference.concPGmL_E2[0] * scale;
        expect(Math.abs(model.predictionE2![i] / expected - 1)).toBeLessThan(0.02);
        expect(model.calibration.factorFn(labH)).toBeCloseTo(mobile.calibration.factorFn(labH), 10);
    }
    const tick = executeEngineTask(
        { ...request, screen: { ...request.screen!, nowMs: request.screen!.nowMs + 60_000 } },
        cache,
    );
    expect(tick.screen!.simulationAhead).toBe(output.screen!.simulationAhead);
    expect(tick.screen!.predictionE2).toBe(output.screen!.predictionE2);

    const updatedLabs = request.labs.map(lab => ({ ...lab, concValue: lab.concValue * 1.15 }));
    const edited = executeEngineTask({ ...request, labs: updatedLabs }, cache);
    expect(edited.screen!.simulationAhead).toBe(output.screen!.simulationAhead);
    expect(edited.screen!.predictionE2).not.toEqual(output.screen!.predictionE2);
});
it('projects recorded-only Full Bayes evidence when a later lab overlaps the scheduled dose', () => {
    const dose = fixtureCases.injection[0];
    const request = input([dose]);
    request.calibrationMethod = 'bayes';
    request.historyMode = 'retrospective';
    const firstDay = localPlanDay((NOW_H + 24) * 3_600_000);
    request.screen!.regimens = regimensFromPlan(
        [
            {
                id: 'later-dose',
                route: dose.route,
                ester: dose.ester,
                doseMG: 10,
                extras: dose.extras,
                everyDays: 7,
                timesPerDay: 1,
                schedule: [{ everyDays: 7, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] }],
            },
        ],
        request.events,
        NOW_H,
    );
    const future = dosesAhead(request.screen!.regimens, NOW_H, NOW_H + 14 * 24);
    const recorded = frozen(() => engine.runSimulation(request.events, 70))!;
    request.labs = [dose.timeH + 12, dose.timeH + 48, future[0].timeH + 12].map((h, i) => ({
        id: `synthetic-bayes-${i}`,
        timeH: h,
        concValue: engine.interpolateConcentration_E2(recorded, h)! * 1.4,
        unit: 'pg/ml',
    }));
    const reference = frozen(() =>
        engine.computeCalibration(recorded, request.events, 70, request.labs, 'bayes', 'retrospective'),
    );
    const { screen } = executeEngineTask(request);
    const projection = screen!.simulationAhead!;
    const combined = [...request.events, ...future];
    const refitted = frozen(() => {
        const sim = engine.runSimulation(combined, 70)!;
        return engine.computeCalibration(sim, combined, 70, request.labs, 'bayes', 'retrospective');
    });
    // Both schedules have the same exposure at this sample. The later lab
    // differentiates the fits if a scheduled dose is wrongly used as evidence.
    const i = projection.timeH.findIndex(h => h > NOW_H && h < future[0].timeH);
    const h = projection.timeH[i];
    const baseline = engine.interpolateConcentration_E2(recorded, h)!;

    expect(reference.n).toBe(3);
    expect(baseline).toBeGreaterThan(1);
    const expected = baseline * reference.factorFn(h);
    expect(Math.abs(refitted.factorFn(h) / reference.factorFn(h) - 1)).toBeGreaterThan(0.05);
    expect(Math.abs(screen!.predictionE2![i] / expected - 1)).toBeLessThan(0.02);
});
it('applies the shared Personal PK fit to a newly planned route', () => {
    const { request, regimens, pk } = fittedProjection('mcmc', true);
    const { simulation, calibration, screen } = executeEngineTask(request);
    const projection = screen!.simulationAhead!;
    const future = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const i = projection.timeH.findIndex(h => h >= future[0].timeH + 1);
    const h = projection.timeH[i];
    const { kMul, scale } = calibration;
    // Only one recorded route contributes to the fit, so its reported scale
    // is the shared amplitude. Three samples leave absorption at baseline.
    const reference = engine.runSimulationWithParams(
        [future[0]],
        70,
        { ...pk, e2_kClear: pk.e2_kClear * kMul, e2_kClearInj: pk.e2_kClearInj * kMul },
        null,
        { sampleTimesH: [h] },
    )!;
    const expected = reference.concPGmL_E2[0] * scale;

    expect(engine.interpolateConcentration_E2(simulation!, h)).toBeLessThan(1);
    expect(calibration.absMul).toBe(1);
    expect(expected).toBeGreaterThan(1.6 * projection.concPGmL_E2[i]);
    // The sample mixture is an arithmetic mean; the reference uses the
    // reported geometric parameter means.
    expect(Math.abs(screen!.predictionE2![i] / expected - 1)).toBeLessThan(0.15);
});

it.each([false, true])('bounds Personal PK amplification with a new route = %s', switchRoute => {
    const { request, regimens } = fittedProjection('mcmc', switchRoute);
    const baseline = frozen(() => engine.runSimulation(request.events, request.weightKG))!;
    // Two labs keep clearance and absorption fixed, so the future peak
    // differs from the nominal peak only through the fitted amplitude.
    request.labs = request.labs.slice(0, 2).map(lab => ({
        ...lab,
        concValue: 500 * engine.interpolateConcentration_E2(baseline, lab.timeH)!,
    }));
    const { screen, calibration } = executeEngineTask(request);
    const { simulationAhead, predictionE2 } = screen!;
    const [first] = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const future = simulationAhead!.timeH.findIndex(time => time >= first.timeH);

    expect(calibration.scale).toBe(100);
    expect(future).toBeGreaterThanOrEqual(0);
    const nominalPeak = Math.max(...simulationAhead!.concPGmL_E2.slice(future));
    const fittedPeak = Math.max(...predictionE2!.slice(future));
    expect(nominalPeak).toBeGreaterThan(0);
    expect(fittedPeak / nominalPeak).toBeCloseTo(100, 2);
});

it('keeps an active older pellet in the curve before the next injection', () => {
    const pellet = {
        id: 'older-pellet',
        route: engine.Route.pellet,
        ester: engine.Ester.T,
        doseMG: 200,
        timeH: NOW_H - 116 * 24,
        extras: {},
    };
    const request = input([pellet]);
    const firstDay = localPlanDay((NOW_H + 6 * 24) * 3_600_000);
    request.screen!.regimens = regimensFromPlan(
        [
            {
                id: 'weekly-injection',
                route: engine.Route.injection,
                ester: engine.Ester.TC,
                doseMG: 50,
                everyDays: 7,
                timesPerDay: 1,
                extras: {},
                schedule: [{ everyDays: 7, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] }],
            },
        ],
        [pellet],
        NOW_H,
    );
    const baseline = frozen(() => engine.runSimulation(request.events, 70))!;
    const { simulationAhead } = projectEngineScreen(request, baseline, fit());
    const timeH = NOW_H + 24;
    const loggedLevel = engine.interpolateConcentration_T(baseline, timeH)!;

    expect(loggedLevel).toBeGreaterThan(0);
    expect(simulationAhead!.timeH[0]).toBeGreaterThan(pellet.timeH);
    expect(engine.interpolateConcentration_T(simulationAhead!, timeH)).toBeCloseTo(loggedLevel, 5);
});
it.each([{ fixture: fixtureCases.injection }, { fixture: fixtureCases.testosterone }])(
    'preserves exact prediction construction in either mode',
    ({ fixture }) => {
        const events = [0, 1, 2].map(i => ({ ...fixture[0], id: `synthetic-${i}`, timeH: NOW_H - 48 - i * 168 }));
        const request = input(events);
        request.screen!.regimens = detectRegimens(events, NOW_H);
        const simulation = frozen(() => engine.runSimulation(events, 70))!;
        const doses = dosesAhead(request.screen!.regimens, NOW_H, simulation.timeH.at(-1)!);
        expect(doses.length).toBeGreaterThan(0);
        const fromH = Math.min(...doses.map(e => e.timeH)) - 120 * 24;
        const expected = frozen(() => engine.runSimulation([...events.filter(e => e.timeH >= fromH), ...doses], 70));
        const actual = projectEngineScreen(request, simulation, fit());
        expect(actual.simulationAhead).toEqual(expected);
        for (const h of expected!.timeH) expect(actual.sampleTimesH).toContain(h);
    },
);
it('retains the prediction grid across matching readouts until the model has no regimens', () => {
    const events = [0, 1, 2].map(i => ({
        ...fixtureCases.injection[0],
        id: `synthetic-${i}`,
        timeH: NOW_H - 48 - i * 168,
    }));
    const request = input(events);
    request.screen!.regimens = detectRegimens(events, NOW_H);
    const simulation = frozen(() => engine.runSimulation(events, 70))!;
    const cache: EngineScreenCache = {};
    const first = projectEngineScreen(request, simulation, fit(), cache);
    const tick = projectEngineScreen(
        { ...request, screen: { ...request.screen!, nowMs: request.screen!.nowMs + 60_000 } },
        simulation,
        fit(),
        cache,
    );
    expect(tick.simulationAhead).toBe(first.simulationAhead);
    const later = { ...request, screen: { ...request.screen!, nowMs: request.screen!.nowMs + 168 * 3_600_000 } };
    const next = projectEngineScreen(later, simulation, fit(), cache);
    expect(next.simulationAhead).not.toBe(first.simulationAhead);
    const hidden = projectEngineScreen(
        { ...later, screen: { ...later.screen, regimens: null } },
        simulation,
        fit(),
        cache,
    );
    expect(hidden.simulationAhead).toBeNull();
    expect(projectEngineScreen(later, simulation, fit(), cache).simulationAhead).toBe(next.simulationAhead);

    const cleared = projectEngineScreen(
        { ...later, screen: { ...later.screen, regimens: null, clearPredictionCache: true } },
        simulation,
        fit(),
        cache,
    );
    expect(cleared.simulationAhead).toBeNull();
    expect(cache.prediction).toBeUndefined();
});
it('restores the prediction clock after a failed simulation and rejects UI execution', () => {
    const events = [0, 1, 2].map(i => ({
        ...fixtureCases.injection[0],
        id: `synthetic-${i}`,
        timeH: NOW_H - 48 - i * 168,
    }));
    const request = input(events);
    request.screen!.regimens = detectRegimens(events, NOW_H);
    const simulation = frozen(() => engine.runSimulation(events, 70));
    const clock = Date.now;
    vi.spyOn(engine, 'runSimulation').mockImplementationOnce(() => {
        throw new Error('synthetic prediction failure');
    });
    expect(() => projectEngineScreen(request, simulation, fit())).toThrow('synthetic prediction failure');
    expect(Date.now).toBe(clock);
    vi.stubGlobal('document', {});
    expect(() => projectEngineScreen(request, simulation, fit())).toThrow('Model tasks require a worker.');
});

it('invalidates a prediction when only generated-dose pharmacokinetic extras change', () => {
    const events = [0, 1, 2].map(i => ({
        ...fixtureCases.oral[0],
        id: `synthetic-gel-${i}`,
        route: engine.Route.gel,
        timeH: NOW_H - 12 - i * 24,
        extras: { [engine.ExtraKey.gelSite]: 0 },
    }));
    const request = input(events);
    request.screen!.regimens = detectRegimens(events, NOW_H);
    const simulation = frozen(() => engine.runSimulation(events, 70))!;
    const cache: EngineScreenCache = {};
    const first = projectEngineScreen(request, simulation, fit(), cache);
    const changed = {
        ...request,
        screen: {
            ...request.screen!,
            regimens: request.screen!.regimens!.map(regimen => ({
                ...regimen,
                extras: { ...regimen.extras, [engine.ExtraKey.gelSite]: 2 },
            })),
        },
    };
    const expected = projectEngineScreen(changed, simulation, fit());
    expect(expected.simulationAhead).not.toEqual(first.simulationAhead);
    const actual = projectEngineScreen(changed, simulation, fit(), cache);
    expect(actual.simulationAhead).not.toBe(first.simulationAhead);
    expect(actual.simulationAhead).toEqual(expected.simulationAhead);
});
