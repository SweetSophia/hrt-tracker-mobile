import { describe, expect, it } from 'vitest';
import { hormoneWidgetReading } from '../../src/utils/hormoneWidget';

describe('Android hormone widget reading', () => {
    it('uses the primary Overview unit, precision, and app locale', () => {
        expect(hormoneWidgetReading('transfem', 113.45, 'de')).toBe('113,5 pg/mL');
        expect(hormoneWidgetReading('transmasc', 661.6, 'en')).toBe('662 ng/dL');
    });

    it('leaves unavailable values blank', () => {
        for (const value of [0, -1, NaN, Infinity]) expect(hormoneWidgetReading('transfem', value, 'en')).toBeNull();
    });
});
