import type { LabResult, SimulationResult } from '../domain/types';
import { isT_LabUnit } from '../domain/labs';
import {
    interpolateConcentration_CPA,
    interpolateConcentration_E2,
    interpolateConcentration_T,
} from '../domain/simulation/interpolate';
import { clinicalUnit } from './clinicalUnit';
import { formatRecordSummary } from './recordDecimal';

const analytes = {
    estradiol: { unit: 'pg/mL', digits: 1, interpolate: interpolateConcentration_E2 },
    testosterone: { unit: 'ng/dL', digits: 0, interpolate: interpolateConcentration_T },
    cyproterone: { unit: 'ng/mL', digits: 1, interpolate: interpolateConcentration_CPA },
} as const;

export type WidgetAnalyte = keyof typeof analytes;
export type HormoneWidgetSource = WidgetAnalyte | 'estradiol-lab' | 'testosterone-lab';
export interface HormoneWidgetReading {
    reading: string;
    asOf: number;
    series?: [number, number][];
}

export function hormoneWidgetReading(analyte: WidgetAnalyte, value: number, locale: string): string | null {
    if (!Number.isFinite(value) || value <= 0) return null;
    const { unit, digits } = analytes[analyte];
    const reading = new Intl.NumberFormat(locale, {
        useGrouping: false,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    }).format(value);
    return `${reading} ${unit}`;
}

export function hormoneWidgetLab(
    results: readonly LabResult[],
    analyte: 'estradiol' | 'testosterone',
    now: number,
    locale: string,
): HormoneWidgetReading | undefined {
    let latest: LabResult | undefined;
    for (const result of results) {
        const time = Math.round(result.timeH * 3_600_000);
        if (!Number.isSafeInteger(time) || time <= 0 || time > now) continue;
        if (!Number.isFinite(result.concValue) || result.concValue < 0) continue;
        if (isT_LabUnit(result.unit) !== (analyte === 'testosterone')) continue;
        if (!latest || result.timeH > latest.timeH) latest = result;
    }
    if (!latest) return undefined;
    return {
        reading: `${formatRecordSummary(latest.concValue, locale)} ${clinicalUnit(latest.unit)}`,
        asOf: Math.round(latest.timeH * 3_600_000),
    };
}

function firstAtOrAfter(times: number[], time: number): number {
    let low = 0;
    let high = times.length;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (times[mid] < time) low = mid + 1;
        else high = mid;
    }
    return low;
}

/** Normalized drawing points from the same historical curve as Overview. */
export function hormoneWidgetSeries(
    simulation: SimulationResult,
    analyte: WidgetAnalyte,
    asOf: number,
    calibrationFactor: (hour: number) => number,
): [number, number][] {
    const end = asOf / 3_600_000;
    const start = end - 24;
    if (end < simulation.timeH[0] || end > (simulation.timeH.at(-1) ?? -Infinity)) return [];
    const first = firstAtOrAfter(simulation.timeH, start);
    const past = firstAtOrAfter(simulation.timeH, end);
    const stride = Math.max(1, Math.ceil((past - first) / 96));
    const hours: number[] = [];
    for (let index = first; index < past; index += stride) hours.push(simulation.timeH[index]);
    hours.push(end);
    if (hours.length < 2) return [];
    const values = hours.map(hour => {
        const value = analytes[analyte].interpolate(simulation, hour) ?? NaN;
        return analyte === 'estradiol' ? value * calibrationFactor(hour) : value;
    });
    if (values.some(value => !Number.isFinite(value) || value < 0)) return [];
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    return hours.map((hour, index) => [(hour - start) / 24, span ? (values[index] - low) / span : 0.5]);
}
