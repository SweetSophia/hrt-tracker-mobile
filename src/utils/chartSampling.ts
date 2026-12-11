type ChartSample = { t: number; p: number | null; s: number | null };

/** Interpolate a chart series at the exact edge of the visible window. */
export const chartValueAt = (
    data: readonly ChartSample[],
    key: 'p' | 's',
    time: number,
    fittedStart?: { t: number; p: number },
): number | null => {
    if (!data.length) return null;
    let lo = 0,
        hi = data.length - 1;
    if (time <= data[0].t) return data[0][key];
    if (time >= data[hi].t) return data[hi][key];
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (data[mid].t <= time) lo = mid;
        else hi = mid;
    }
    let startTime = data[lo].t;
    let a = data[lo][key];
    const b = data[hi][key];
    if (key === 'p' && fittedStart && startTime <= fittedStart.t && fittedStart.t < data[hi].t) {
        // The solid and fitted runs have separate values at the cutoff.
        if (time < fittedStart.t) return time === startTime ? a : null;
        startTime = fittedStart.t;
        a = fittedStart.p;
    }
    if (a == null || b == null) return a ?? b;
    const f = (time - startTime) / (data[hi].t - startTime || 1);
    return a + (b - a) * f;
};

/** Scale both axes to the values drawn within the visible window. */
export const chartWindowExtent = (
    data: readonly ChartSample[],
    [t0, t1]: readonly [number, number],
    now: ChartSample,
    fittedE2AtNow: number | null,
    labs: readonly { t: number; v: number }[],
    markers: readonly { t: number; v: number; axis: 'p' | 's' }[],
) => {
    const extent = { pLo: Infinity, pHi: -Infinity, sLo: Infinity, sHi: -Infinity };
    const take = (key: 'p' | 's', value: number | null) => {
        if (value === null || !Number.isFinite(value)) return;
        if (key === 'p') {
            extent.pLo = Math.min(extent.pLo, value);
            extent.pHi = Math.max(extent.pHi, value);
        } else {
            extent.sLo = Math.min(extent.sLo, value);
            extent.sHi = Math.max(extent.sHi, value);
        }
    };
    const inView = (time: number) => time >= t0 && time <= t1;
    const fittedStart = fittedE2AtNow === null ? undefined : { t: now.t, p: fittedE2AtNow };
    for (const time of [t0, t1]) {
        take('p', chartValueAt(data, 'p', time, fittedStart));
        take('s', chartValueAt(data, 's', time));
    }
    if (inView(now.t)) {
        take('p', now.p);
        take('s', now.s);
        take('p', fittedE2AtNow);
    }
    for (const sample of data) {
        if (!inView(sample.t)) continue;
        take('p', sample.p);
        take('s', sample.s);
    }
    for (const lab of labs) if (inView(lab.t)) take('p', lab.v);
    for (const marker of markers) if (inView(marker.t)) take(marker.axis, marker.v);
    return extent;
};
