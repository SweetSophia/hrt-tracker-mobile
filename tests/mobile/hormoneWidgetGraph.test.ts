import { describe, expect, it } from 'vitest';
import type { SimulationResult } from '../../src/domain/types';
import { hormoneWidgetSeries } from '../../src/utils/hormoneWidget';

const simulation = {
    timeH: [0, 6, 12, 18, 30, 42],
    concPGmL_E2: [0, 10, 20, 30, 20, 90],
    concNGdL_T: [0, 100, 200, 300, 200, 900],
} as SimulationResult;
const asOf = 30 * 3_600_000;

describe('Android hormone widget graph', () => {
    it('uses the same calibrated estradiol model samples over the 24 hours ending at the reading', () => {
        expect(hormoneWidgetSeries(simulation, 'estradiol', asOf, hour => (hour === 30 ? 2 : 1))).toEqual([
            [0, 0],
            [0.25, 1 / 3],
            [0.5, 2 / 3],
            [1, 1],
        ]);
    });

    it('keeps testosterone uncalibrated and leaves space before the first available sample', () => {
        const partial = { ...simulation, timeH: [18, 30], concNGdL_T: [300, 200] };
        expect(hormoneWidgetSeries(partial, 'testosterone', asOf, () => NaN)).toEqual([
            [0.5, 1],
            [1, 0],
        ]);
    });

    it('limits the number of launcher samples and draws a flat estimate at mid-height', () => {
        const timeH = Array.from({ length: 1_441 }, (_, index) => 6 + index / 60);
        const flat = { ...simulation, timeH, concPGmL_E2: timeH.map(() => 50) };
        const points = hormoneWidgetSeries(flat, 'estradiol', asOf, () => 1);
        expect(points.length).toBeLessThanOrEqual(97);
        expect(points[0]).toEqual([0, 0.5]);
        expect(points.at(-1)).toEqual([1, 0.5]);
    });
});
