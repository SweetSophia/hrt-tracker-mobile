import { describe, expect, it } from 'vitest';
import { hormoneWidgetLab, hormoneWidgetReading } from '../../src/utils/hormoneWidget';

describe('Android hormone widget reading', () => {
    it('uses the primary Overview unit, precision, and app locale', () => {
        expect(hormoneWidgetReading('estradiol', 113.45, 'de')).toBe('113,5 pg/mL');
        expect(hormoneWidgetReading('testosterone', 661.6, 'en')).toBe('662 ng/dL');
    });

    it('leaves unavailable values blank', () => {
        for (const value of [0, -1, NaN, Infinity]) expect(hormoneWidgetReading('estradiol', value, 'en')).toBeNull();
    });
});

describe('Android hormone widget lab readings', () => {
    it('selects the most recent result for the chosen hormone and keeps the measured unit and date', () => {
        const labs = [
            { id: 'later-testosterone', unit: 'ng/dl', concValue: 540, timeH: 11 },
            { id: 'original-estradiol', unit: 'pg/ml', concValue: 30, timeH: 8 },
            { id: 'latest-estradiol', unit: 'pmol/l', concValue: 73.5, timeH: 10 },
            { id: 'future-estradiol', unit: 'pg/ml', concValue: 60, timeH: 13 },
        ] as const;
        expect(hormoneWidgetLab(labs, 'estradiol', 12 * 3_600_000, 'de')).toEqual({
            reading: '73,5 pmol/L',
            asOf: 10 * 3_600_000,
        });
        expect(hormoneWidgetLab([], 'estradiol', 12 * 3_600_000, 'en')).toBeUndefined();
        expect(hormoneWidgetReading('cyproterone', 5.57, 'en')).toBe('5.6 ng/mL');
    });
});
