import { expect, it } from 'vitest';
import { chartValueAt } from '../src/utils/chartSampling';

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
