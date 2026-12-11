import { useMemo } from 'react';
import { fitCalibration } from '../domain/calibration';
import { runSimulation } from '../domain/engine';
import type { SimulationResult } from '../domain/engine';
import { dosesAhead, overviewPredictionEndH, PROJECTION_HISTORY_H } from '../utils/regimen';
import type { AppModelInput, AppModelState } from './appModelTypes';
import { predictionDoseKey } from '../application/predictionDoseKey';

const retryModel = () => undefined;
/** Preserve the upstream web model and its unrestricted calibration closures. */
export function useWebAppModel(input: AppModelInput): AppModelState {
    const {
        events,
        weightKG,
        birthYear,
        pkParams,
        labs,
        calibrationMethod,
        historyMode,
        regimens,
        withPrediction,
        nowMs,
    } = input;
    const simulation = useMemo<SimulationResult | null>(
        () => (events.length ? runSimulation(events, weightKG, birthYear) : null),
        // Overrides are installed by useAppData for remaining synchronous model consumers.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [events, weightKG, birthYear, pkParams],
    );
    const doses = useMemo(() => {
        if (!withPrediction) return [];
        const nowH = nowMs / 3_600_000;
        return dosesAhead(regimens, nowH, overviewPredictionEndH(nowH, simulation));
    }, [withPrediction, simulation, regimens, nowMs]);
    const dosesKey = predictionDoseKey(doses);
    const simulationAhead = useMemo<SimulationResult | null>(() => {
        if (!doses.length) return null;
        const historyStartH = Math.min(...doses.map(e => e.timeH)) - PROJECTION_HISTORY_H;
        return runSimulation([...events, ...doses], weightKG, birthYear, { historyStartH });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dosesKey, events, weightKG, birthYear, pkParams]);
    const { calibration, projectE2 } = useMemo(
        () => fitCalibration(simulation, events, weightKG, labs, calibrationMethod, historyMode, birthYear),
        [simulation, events, weightKG, birthYear, labs, calibrationMethod, historyMode],
    );
    const predictionE2 = useMemo(
        () => (simulationAhead && projectE2 ? projectE2(simulationAhead, [...events, ...doses]) : undefined),
        // The dose key follows the same schedule identity as the projection grid.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [simulationAhead, projectE2, events, dosesKey],
    );
    return { simulation, simulationAhead, predictionE2, calibration, modelStatus: 'ready', retryModel };
}
