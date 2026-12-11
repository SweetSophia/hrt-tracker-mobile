import { expect, it } from 'vitest';
import { chartValueAt, chartWindowExtent } from '../src/utils/chartSampling';

it('uses the fitted curve for a window edge between now and the next forecast sample', () => {
    const data = [
        { t: 99, p: 0, s: 14 },
        { t: 101, p: 6, s: 10 },
    ];
    const forecastStart = { t: 100, p: 10 };

    expect(chartValueAt(data, 'p', 100.25, forecastStart)).toBe(9);
    expect(chartValueAt(data, 'p', 99.75, forecastStart)).toBeNull();
    expect(chartValueAt(data, 's', 100.25, forecastStart)).toBe(11.5);
});

it('includes the baseline Now dot when the panned window starts inside the fitted cutoff gap', () => {
    const data = [
        { t: 99, p: 0, s: null },
        { t: 101, p: 80, s: null },
        { t: 102, p: 85, s: null },
    ];
    const now = { t: 100, p: 10, s: null };

    expect(chartWindowExtent(data, [99.75, 102], now, 75, [], [])).toMatchObject({ pLo: 10, pHi: 85 });
    expect(chartWindowExtent(data, [101, 102], now, 75, [], [])).toMatchObject({ pLo: 80, pHi: 85 });
});
