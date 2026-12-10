/** Interpolate a chart series at the exact edge of the visible window. */
export const chartValueAt = (
    data: { t: number; p: number | null; s: number | null }[],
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
