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
            concValue: engine.interpolateConcentration_E2(personal, h)!,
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
        const actual =
            projection.concPGmL_E2[i] * (model.predictionFactors?.[i] ?? model.calibration.factorFn(sampleH));
        const expected = reference.concPGmL_E2[0] * scale;
        expect(Math.abs(actual / expected - 1)).toBeLessThan(0.02);
        expect(model.calibration.factorFn(labH)).toBeCloseTo(mobile.calibration.factorFn(labH), 10);
    }
    const tick = executeEngineTask(
        { ...request, screen: { ...request.screen!, nowMs: request.screen!.nowMs + 60_000 } },
        cache,
    );
    expect(tick.screen!.simulationAhead).toBe(output.screen!.simulationAhead);
    expect(tick.screen!.predictionFactors).toBe(output.screen!.predictionFactors);

    const updatedLabs = request.labs.map(lab => ({ ...lab, concValue: lab.concValue * 1.15 }));
    const edited = executeEngineTask({ ...request, labs: updatedLabs }, cache);
    expect(edited.screen!.simulationAhead).toBe(output.screen!.simulationAhead);
    expect(edited.screen!.predictionFactors).not.toEqual(output.screen!.predictionFactors);
});
it('projects the Full Bayes fit on the combined schedule using the same evidence', () => {
    const { request, regimens } = fittedProjection('bayes');
    const { calibration, screen } = executeEngineTask(request);
    const projection = screen!.simulationAhead!;
    const future = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const combined = [...request.events, ...future];
    const reference = frozen(() => {
        const sim = engine.runSimulation(combined, 70)!;
        return engine.computeCalibration(sim, combined, 70, request.labs, 'bayes', request.historyMode);
    });
    const i = projection.timeH.findIndex(h => h >= future[0].timeH + 48);
    const h = projection.timeH[i];

    expect(calibration.kMul).toBeGreaterThan(1.15);
    expect(screen!.predictionFactors?.[i]).toBeCloseTo(reference.factorFn(h), 2);
});
it('includes a newly planned route in the Personal PK projection', () => {
    const { request, regimens } = fittedProjection('mcmc', true);
    const { simulation, screen } = executeEngineTask(request);
    const projection = screen!.simulationAhead!;
    const future = dosesAhead(regimens, NOW_H, NOW_H + 14 * 24);
    const i = projection.timeH.findIndex(h => h >= future[0].timeH + 1);
    const h = projection.timeH[i];

    expect(engine.interpolateConcentration_E2(simulation!, h)).toBeLessThan(1);
    expect(projection.concPGmL_E2[i]).toBeGreaterThan(10);
    expect(screen!.predictionFactors?.[i]).toBeGreaterThan(0.1);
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
it('retains the prediction grid when a readout tick generates identical doses', () => {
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
    const next = projectEngineScreen(
        { ...request, screen: { ...request.screen!, nowMs: request.screen!.nowMs + 168 * 3_600_000 } },
        simulation,
        fit(),
        cache,
    );
    expect(next.simulationAhead).not.toBe(first.simulationAhead);
    projectEngineScreen({ ...request, screen: { ...request.screen!, regimens: null } }, simulation, fit(), cache);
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
