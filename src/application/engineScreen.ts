import { runSimulation } from '../domain/engine';
import type { CalibrationResult, SimulationResult } from '../domain/engine';
import type { ProjectCalibratedE2 } from '../domain/calibration/types';
import { dosesAhead, overviewPredictionEndH, PROJECTION_HISTORY_H } from '../utils/regimen';
import type { EngineInput, EngineScreenOutput } from './engineProtocol';
import { screenSampleTimes } from './engineScreenSamples';
import { predictionDoseKey } from './predictionDoseKey';

export interface EngineScreenCache {
    prediction?: {
        key: string;
        simulation: SimulationResult | null;
        fit?: { project: ProjectCalibratedE2; e2: number[] };
    };
}

/** Caller owns the active PK parameters and baseline clock for this worker turn. */
export function projectEngineScreen(
    input: EngineInput,
    simulation: SimulationResult | null,
    calibration: CalibrationResult,
    cache?: EngineScreenCache,
    projectE2?: ProjectCalibratedE2,
): EngineScreenOutput {
    if (typeof document !== 'undefined') throw new Error('Model tasks require a worker.');
    const screen = input.screen;
    if (!screen) throw new Error('Invalid model screen.');
    let simulationAhead: SimulationResult | null = null;
    let predictionE2: number[] | undefined;
    if (screen.regimens) {
        const nowH = screen.nowMs / 3_600_000;
        const doses = dosesAhead(screen.regimens, nowH, overviewPredictionEndH(nowH, simulation));
        if (doses.length) {
            const dosesKey = predictionDoseKey(doses);
            const key = JSON.stringify([
                input.events,
                input.weightKG,
                input.birthYear,
                input.pkParams,
                input.nowMs,
                dosesKey,
            ]);
            const schedule = [...input.events, ...doses];
            let prediction = cache?.prediction;
            if (prediction?.key !== key) {
                const historyStartH = Math.min(...doses.map(e => e.timeH)) - PROJECTION_HISTORY_H;
                const clock = Date.now;
                try {
                    Date.now = () => screen.nowMs;
                    prediction = {
                        key,
                        simulation: runSimulation(schedule, input.weightKG, input.birthYear, { historyStartH }),
                    };
                } finally {
                    Date.now = clock;
                }
                if (cache) cache.prediction = prediction;
            }
            simulationAhead = prediction.simulation;
            if (simulationAhead && projectE2) {
                if (prediction.fit?.project !== projectE2) {
                    prediction.fit = { project: projectE2, e2: projectE2(simulationAhead, schedule) };
                }
                predictionE2 = prediction.fit.e2;
            } else prediction.fit = undefined;
        } else if (cache) cache.prediction = undefined;
    } else if (cache && screen.clearPredictionCache) {
        cache.prediction = undefined;
    } else if (cache?.prediction?.fit && cache.prediction.fit.project !== projectE2) {
        // A hidden chart can reuse its last grid but should release a superseded fit.
        cache.prediction.fit = undefined;
    }
    const sampleTimesH = screenSampleTimes(input, simulation, simulationAhead);
    return {
        nowMs: screen.nowMs,
        simulationAhead,
        ...(predictionE2 ? { predictionE2 } : {}),
        sampleTimesH,
        factors: sampleTimesH.map(calibration.factorFn),
        factorSDs: calibration.factorSdFn ? sampleTimesH.map(calibration.factorSdFn) : null,
    };
}
