import type { DoseEvent, HRTMode, LabResult, SimulationResult } from '../../logic';

export type ReportHormone = 'E2' | 'T';
/** The source mode is attached to report rows when both modes are included. */
type ReportRow<T> = T & { reportMode?: HRTMode };

export interface ReportRecords {
    events: readonly ReportRow<DoseEvent>[];
    labResults: readonly ReportRow<LabResult>[];
}
export interface ReportSelection {
    range: '30' | '90' | 'all' | 'custom';
    from: string;
    to: string;
    hormones: readonly ReportHormone[];
    /** null includes every medication, including ones added while the options are open. */
    medications: readonly string[] | null;
    bothModes: boolean;
    measuredGraph: boolean;
    estimatedGraph: boolean;
}
interface ReportSeries {
    hormone: ReportHormone;
    unit: 'pg/mL' | 'ng/dL';
    points: { timeH: number; value: number }[];
}
export type ReportChart = ReportSeries &
    ({ kind: 'measured'; mode?: HRTMode; omittedPoints?: number } | { kind: 'estimated'; mode: HRTMode });
export interface ReportEstimateSource {
    mode: HRTMode;
    events: readonly DoseEvent[];
    simulation: SimulationResult;
    calibrationFn: (timeH: number) => number;
    nowH: number;
}
export interface PreparedReport {
    events: ReportRow<DoseEvent>[];
    labResults: ReportRow<LabResult>[];
    selection: ReportSelection;
    /** Inclusive local calendar dates, or null for an unrestricted bound. */
    from: string | null;
    to: string | null;
    invalidRange: boolean;
    charts: (ReportChart & { domain: [number, number] })[];
    /**
     * Series the selection asked for whose values no axis can hold. They are
     * not drawn, but they are not missing either: the records behind them are
     * in the report, so the report is still worth writing.
     */
    unplottableCharts: ReportChart[];
}
