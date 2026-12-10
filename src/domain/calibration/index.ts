import type { CalibrationHistoryMode, CalibrationMethod, CalibrationResult, ProjectCalibrationFactors } from './types';
import { computeCalibrationPoints } from './types';
import type { DoseEvent, LabResult, SimulationResult } from '../types';
import { getActivePKParams } from '../shared/activeParams';
import {
    buildClearanceField,
    clampFactor,
    clearanceIdentifiable,
    constantFactor,
    curveFitErrPct,
    ekfFit,
    mipdFit,
    ouCalibrate,
    piecewiseFactor,
    type ClearanceField,
} from './estimators';
import { bayesCalibrate } from './bayes';
import { mcmcCalibrate } from './mcmc';

export type {
    BayesDriftFamily,
    CalibrationHistoryMode,
    CalibrationMethod,
    CalibrationPoint,
    CalibrationResult,
} from './types';
export { computeCalibrationPoints, geometricMeanRatio, normalizeCalibrationMethod } from './types';

export interface FittedCalibration {
    calibration: CalibrationResult;
    projectFactors?: ProjectCalibrationFactors;
}

export function computeCalibration(...args: Parameters<typeof fitCalibration>): CalibrationResult {
    return fitCalibration(...args).calibration;
}

export function fitCalibration(
    baselineSim: SimulationResult | null,
    events: DoseEvent[],
    bodyWeightKG: number,
    results: LabResult[],
    method: CalibrationMethod = 'mipd',
    historyMode: CalibrationHistoryMode = 'retrospective',
    /** The one `baselineSim` was run with: the clearance grid reruns the model and must match it. */
    birthYear: number | null = null,
): FittedCalibration {
    const points = computeCalibrationPoints(baselineSim, results);
    const identity: CalibrationResult = {
        method,
        factorFn: () => 1,
        scale: 1,
        kMul: 1,
        halfLifeDeltaPct: 0,
        n: points.length,
        fitErrPct: null,
        points,
    };
    if (method === 'off' || !baselineSim || points.length === 0) return { calibration: identity };

    const n = points.length;
    const logObs = points.map(p => Math.log(p.obs));
    const labTimes = points.map(p => p.timeH);

    // OU-Kalman models a time-varying amplitude correction; no clearance grid needed.
    if (method === 'ou_kalman') {
        const out = ouCalibrate(points, historyMode);
        return { calibration: { method, ...out, fitErrPct: curveFitErrPct(points, out.factorFn), n, points } };
    }

    // Personal PK samples its own (route, clearance, absorption) model and
    // builds its own grid; it does not use the clearance field.
    if (method === 'mcmc') {
        const { projectFactors, ...out } = mcmcCalibrate(
            baselineSim,
            events,
            bodyWeightKG,
            birthYear,
            points,
            historyMode,
        );
        return {
            calibration: { method, ...out, n, fitErrPct: curveFitErrPct(points, out.factorFn), points },
            projectFactors,
        };
    }

    // EKF, MIPD and Full Bayes identify amplitude + clearance; all share the
    // clearance field. Whether clearance may move is decided per prefix of the
    // labs, so in forward mode a later lab never changes the segments before it.
    const field = buildClearanceField(baselineSim, events, bodyWeightKG, labTimes, birthYear);
    const pkParams = getActivePKParams();
    const projectField = (simulation: SimulationResult, projectedEvents: DoseEvent[]) =>
        buildClearanceField(simulation, projectedEvents, bodyWeightKG, [], birthYear, {
            pkParams,
            sampleTimesH: simulation.timeH,
        });

    if (method === 'bayes') {
        const { projectFactors, ...out } = bayesCalibrate(field, points, historyMode, projectField);
        return {
            calibration: { method, ...out, n, fitErrPct: curveFitErrPct(points, out.factorFn), points },
            projectFactors,
        };
    }

    const fit = (count: number) =>
        method === 'ekf'
            ? ekfFit(field, logObs, count, clearanceIdentifiable(labTimes, count))
            : mipdFit(field, logObs, count, clearanceIdentifiable(labTimes, count));

    const forward = historyMode === 'forward';
    const params = forward ? Array.from({ length: n }, (_, i) => fit(i + 1)) : [fit(n)];
    const { a, k } = params[params.length - 1];
    const bindFactor = (curves: ClearanceField) =>
        forward ? piecewiseFactor(curves, labTimes, params) : constantFactor(curves, a, k);
    const factorFn = bindFactor(field);
    const kMul = Math.exp(k);
    return {
        calibration: {
            method,
            factorFn,
            scale: clampFactor(Math.exp(a)),
            kMul,
            halfLifeDeltaPct: (1 / kMul - 1) * 100, // half-life ∝ 1/clearance
            n,
            fitErrPct: curveFitErrPct(points, factorFn),
            points,
        },
        ...(params.some(p => Math.abs(p.k) >= 1e-9)
            ? {
                  projectFactors: (simulation, projectedEvents) =>
                      simulation.timeH.map(bindFactor(projectField(simulation, projectedEvents))),
              }
            : {}),
    };
}
