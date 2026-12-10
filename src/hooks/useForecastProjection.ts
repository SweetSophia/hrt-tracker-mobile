import { useCallback, useEffect, useRef, useState } from 'react';
import {
    projectForecast,
    type ForecastCompute,
    type ForecastProjection,
    type ForecastRequest,
} from '../application/forecastProjection';
import type { AppModelStatus } from './appModelTypes';
import type { Scenario } from '../utils/regimen';
import { getBuildTarget } from '../platform/runtime';

const requiresWorker = getBuildTarget() === 'mobile';

/** Keep a complete batch visible while its sampling clock catches up. */
export function useForecastProjection(
    request: ForecastRequest,
    inputsKey: string,
    modelStatus: AppModelStatus,
    compute?: ForecastCompute,
) {
    const cache = useRef(new Map<string, Scenario | null>());
    const key = JSON.stringify(request);
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt(value => value + 1), []);
    const [published, setPublished] = useState<
        | (ForecastProjection & {
              key: string;
              inputsKey: string;
              nowH: number;
              attempt: number;
              compute?: ForecastCompute;
              failed?: boolean;
          })
        | null
    >(null);
    const sameRun = published?.attempt === attempt && published.compute === compute;
    const matching = sameRun && published.key === key && published.inputsKey === inputsKey;
    const compatible = sameRun && published.inputsKey === inputsKey && !published.failed;
    useEffect(() => {
        if (modelStatus !== 'ready' || matching) return;
        let active = true;
        const abort = new AbortController();
        const timer = window.setTimeout(async () => {
            const batch = { key, inputsKey, nowH: request.input.nowH, attempt, compute };
            try {
                if (requiresWorker && !compute) throw new Error('Forecast worker unavailable.');
                const projection = compute
                    ? await compute(request, { signal: abort.signal })
                    : projectForecast(request, cache.current);
                if (active) setPublished({ ...projection, ...batch });
            } catch {
                if (active) setPublished({ current: null, results: {}, ...batch, failed: true });
            }
        }, 280);
        return () => {
            active = false;
            window.clearTimeout(timer);
            abort.abort();
        };
    }, [request, key, inputsKey, modelStatus, compute, attempt, matching]);
    const ready = modelStatus === 'ready';
    const visible = (compatible && modelStatus !== 'error') || (ready && matching) ? published : null;
    return {
        current: visible?.current ?? null,
        results: visible?.results ?? {},
        forecastNowH: visible?.nowH ?? request.input.nowH,
        busy: (modelStatus === 'pending' && !visible) || (ready && !matching),
        failed: ready && matching && published.failed,
        retry,
    };
}
