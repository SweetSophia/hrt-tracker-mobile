import type { DemoCompute } from '../application/demoProtocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createBundledEngineRunner } from '../application/engineWorkerClient';
import type { ForecastCompute } from '../application/forecastProjection';
import type { EngineRunner } from '../application/engineRunner';
import type { EngineInput } from '../application/engineProtocol';
import { screenModelView, type AppModelView } from '../application/appModelView';
import { reportHistoryKey } from '../application/reportHistoryKey';
import type { AppModelInput, AppModelState } from './appModelTypes';

const REPORT_MAX_AGE_MS = 2 * 60_000;
const HOUR_MS = 3_600_000;

function recentReportView(view: AppModelView | undefined, nowMs: number): AppModelView | undefined {
    if (view?.modelNowMs === undefined) return undefined;
    const ageMs = nowMs - view.modelNowMs;
    return ageMs >= 0 && ageMs < REPORT_MAX_AGE_MS ? view : undefined;
}

/** Snapshot identity fences the render before effects run, as well as late promises. */
export function useWorkerAppModel(props: AppModelInput): AppModelState {
    const {
        scope,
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
    } = props;
    const baseline = useMemo(
        () => ({ events, weightKG, birthYear, pkParams }),
        [events, weightKG, birthYear, pkParams],
    );
    const historyInputs = useMemo(
        () => ({ ...baseline, labs, calibrationMethod, historyMode }),
        [baseline, labs, calibrationMethod, historyMode],
    );
    // A storage commit can reparse unchanged events and labs into new arrays.
    const historyKey = useMemo(() => reportHistoryKey(historyInputs), [historyInputs]);
    const scopeKey = JSON.stringify([scope.backend, scope.owner, scope.mode]);
    const [attempt, setAttempt] = useState(0);
    const retryReadout = useCallback(() => setAttempt(value => value + 1), []);
    const readout = useMemo(() => ({ historyInputs, nowMs, scope, attempt }), [historyInputs, nowMs, scope, attempt]);
    const clearPredictionCache = regimens.length === 0;
    const projectionRegimens = withPrediction && !clearPredictionCache ? regimens : null;
    const [request, setRequest] = useState(() => ({ readout, regimens: projectionRegimens, clearPredictionCache }));
    const retryProjection = useCallback(() => setRequest(current => ({ ...current })), []);
    const acceptedReadout = useRef<typeof readout | null>(null);
    // Leaving Overview lets the existing job finish. The next readout skips
    // its optional projection until the chart needs a fresh result again.
    if (
        request.readout !== readout ||
        (projectionRegimens !== null && request.regimens !== projectionRegimens) ||
        (clearPredictionCache && !request.clearPredictionCache)
    ) {
        setRequest({ readout, regimens: projectionRegimens, clearPredictionCache });
    }
    const gridClock = useRef<{
        baseline: typeof baseline;
        scope: AppModelInput['scope'];
        nowMs: number;
        endH?: number;
    } | null>(null);
    const runnerRef = useRef<EngineRunner | null>(null);
    const runnerScope = useRef<AppModelInput['scope'] | null>(null);
    const runForecast = useCallback<ForecastCompute>(
        (request, options) => {
            const runner = runnerRef.current;
            if (!runner || runnerScope.current !== scope)
                return Promise.reject(Object.assign(new Error('Model computation cancelled.'), { name: 'AbortError' }));
            return runner.forecast({ request, nowMs: Date.now() }, options);
        },
        [scope],
    );
    const runDemo = useCallback<DemoCompute>(
        (request, options) => {
            const runner = runnerRef.current;
            if (!runner || runnerScope.current !== scope)
                return Promise.reject(Object.assign(new Error('Model computation cancelled.'), { name: 'AbortError' }));
            return runner.demo({ request, nowMs: Date.now(), pkParams }, options);
        },
        [scope, pkParams],
    );
    const [result, setResult] = useState<{
        request: typeof request;
        historyKey: string;
        scopeKey: string;
        lastSuccess?: { request: typeof request; view: AppModelView };
        failed: boolean;
        projectionFailed?: boolean;
    } | null>(null);
    useEffect(() => {
        const runner = createBundledEngineRunner();
        runner.activate(scopeKey);
        runnerRef.current = runner;
        runnerScope.current = scope;
        return () => {
            if (runnerRef.current === runner) {
                runnerRef.current = null;
                runnerScope.current = null;
            }
            runner.dispose();
        };
    }, [scope, scopeKey]);
    useEffect(() => {
        const runner = runnerRef.current;
        if (!runner) return;
        let active = true;
        const abort = new AbortController();
        // Reuse the baseline for readout-only ticks while its grid covers them.
        let grid = gridClock.current;
        if (
            !grid ||
            grid.baseline !== baseline ||
            grid.scope !== scope ||
            (grid.endH !== undefined && nowMs / HOUR_MS > grid.endH)
        ) {
            grid = { baseline, scope, nowMs: Date.now() };
            gridClock.current = grid;
        }
        const gridNowMs = grid.nowMs;
        const calculate = (regimens: typeof request.regimens) => {
            const input: EngineInput = {
                ...request.readout.historyInputs,
                nowMs: gridNowMs,
                sampleTimesH: [],
                screen: { nowMs: request.readout.nowMs, regimens, clearPredictionCache: request.clearPredictionCache },
            };
            return runner.calculate(input, { signal: abort.signal }).then(screenModelView);
        };
        const finish = async () => {
            let view: AppModelView | undefined;
            let projectionFailed = false;
            try {
                view = await calculate(request.regimens);
            } catch (error) {
                if (!active || request.regimens === null) throw error;
                projectionFailed = true;
                if (acceptedReadout.current !== request.readout) view = await calculate(null);
            }
            if (!active) return;
            if (view) {
                grid.endH = view.simulation?.timeH.at(-1);
                acceptedReadout.current = request.readout;
            }
            const success = view && { request: projectionFailed ? { ...request, regimens: null } : request, view };
            setResult(previous => ({
                request,
                historyKey,
                scopeKey,
                lastSuccess: success ?? previous?.lastSuccess,
                failed: false,
                projectionFailed,
            }));
        };
        void finish().catch(() => {
            if (active)
                setResult(previous => ({
                    request,
                    historyKey,
                    scopeKey,
                    lastSuccess:
                        previous?.scopeKey === scopeKey &&
                        previous.historyKey === historyKey &&
                        recentReportView(previous.lastSuccess?.view, nowMs)
                            ? previous.lastSuccess
                            : undefined,
                    failed: true,
                }));
        });
        return () => {
            active = false;
            abort.abort();
        };
    }, [request, baseline, scope, historyKey, scopeKey, nowMs]);
    const accepted = result?.lastSuccess;
    const readoutReady = accepted?.request.readout === readout;
    const failed = !!result?.failed && result.request === request;
    // Retry starts a new request but does not change what the accepted report estimated.
    const reportModel =
        result?.scopeKey === scopeKey && result.historyKey === historyKey
            ? recentReportView(accepted?.view, nowMs)
            : undefined;
    if (readoutReady && !failed) {
        const showProjection = projectionRegimens !== null && accepted.request.regimens === projectionRegimens;
        const projectionFailed = result?.request === request && result.projectionFailed;
        return {
            ...accepted.view,
            simulationAhead: showProjection ? accepted.view.simulationAhead : null,
            predictionE2: showProjection ? accepted.view.predictionE2 : undefined,
            modelStatus: 'ready',
            projectionStatus:
                projectionRegimens === null
                    ? undefined
                    : projectionFailed
                      ? 'error'
                      : showProjection
                        ? 'ready'
                        : 'pending',
            reportModel,
            retryModel: projectionFailed && projectionRegimens !== null ? retryProjection : retryReadout,
            runForecast,
            runDemo,
        };
    }
    const modelStatus = failed ? 'error' : 'pending';
    return {
        simulation: null,
        simulationAhead: null,
        calibration: {
            method: calibrationMethod,
            scale: 1,
            kMul: 1,
            halfLifeDeltaPct: 0,
            n: 0,
            fitErrPct: null,
            points: [],
            factorFn: () => {
                throw new Error('Model sample unavailable.');
            },
        },
        modelStatus,
        projectionStatus: projectionRegimens === null ? undefined : modelStatus,
        reportModel,
        retryModel: retryReadout,
        runForecast,
        runDemo,
    };
}
