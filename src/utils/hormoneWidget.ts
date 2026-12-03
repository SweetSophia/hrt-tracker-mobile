import type { HRTMode, SimulationResult } from '../domain/types';
import { interpolateConcentration_E2, interpolateConcentration_T } from '../domain/simulation/interpolate';

export function hormoneWidgetReading(mode: HRTMode, value: number, locale: string): string | null {
    if (!Number.isFinite(value) || value <= 0) return null;
    const testosterone = mode === 'transmasc';
    const digits = testosterone ? 0 : 1;
    const reading = new Intl.NumberFormat(locale, {
        useGrouping: false,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    }).format(value);
    return `${reading} ${testosterone ? 'ng/dL' : 'pg/mL'}`;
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
    mode: HRTMode,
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
    const values = hours.map(hour =>
        mode === 'transmasc'
            ? interpolateConcentration_T(simulation, hour)
            : (interpolateConcentration_E2(simulation, hour) ?? NaN) * calibrationFactor(hour),
    );
    if (values.some(value => value === null || !Number.isFinite(value) || value < 0)) return [];
    const finite = values as number[];
    const low = Math.min(...finite);
    const span = Math.max(...finite) - low;
    return hours.map((hour, index) => [(hour - start) / 24, span ? (finite[index] - low) / span : 0.5]);
}
