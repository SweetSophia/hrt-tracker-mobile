import { hasDefaultHormoneDose } from '../domain/dispatch';
import {
    DoseEvent,
    Route,
    Ester,
    ExtraKey,
    LabResult,
    SimulationResult,
    CalibrationMethod,
    CalibrationHistoryMode,
    runSimulation,
    computeCalibration,
    isTestosteroneEster,
    isKnownEster,
    hasNoE2Equivalent,
} from '../domain/engine';
import { isIndividuallyLoggedDose } from './doseEventSelectors';
import {
    followingPlanDay,
    localPlanDay,
    matchPlanDoses,
    nextPlanOccurrence,
    nextUntimedPlanDoseH,
    planClockSlotsBetween,
    planScheduleOn,
    type PlanOccurrenceOutcome,
    type PlanScheduleRevision,
} from './planOccurrences';

/**
 * A regimen: one drug by one route at a steady interval. The forward-looking
 * features (the what-if, supply run-out) start from these.
 *
 * They come from the person's own medication plan when there is one (see
 * plan.ts). Only with no plan at all are they read off the log instead, from
 * the doses that recur at a steady interval.
 */

/**
 * What a regimen works on. Raloxifene stands apart: it is neither estradiol nor
 * an anti-androgen. 'other' is a drug code this build doesn't know, logged by
 * a newer version: it must never be taken for the estradiol regimen.
 */
export type Hormone = 'E2' | 'T' | 'AA' | 'SERM' | 'other';

export interface Regimen {
    /** route | ester | dose | the extras that change what the dose does */
    key: string;
    route: Route;
    ester: Ester;
    doseMG: number;
    extras: Partial<Record<ExtraKey, number>>;
    hormone: Hormone;
    /** Typical gap between doses, from the median of recent gaps. */
    intervalH: number;
    /** Most recent dose actually taken. */
    lastH: number;
    /** Previous dose used to keep an untimed plan's half-day cadence. */
    priorH?: number;
    /** Next due: a dose already logged for the future or the next point in the regimen. */
    nextH: number;
    /** Doses already logged for the future. */
    scheduledH: number[];
    /** First dose of the current unbroken run of this regimen. */
    sinceH: number;
    /** From the plan: its doses are matched by drug and route alone, since a logged amount can drift from the planned one. */
    loose?: boolean;
    planSchedule?: {
        /** Includes historical revisions used to check recorded cadence. */
        revisions: PlanScheduleRevision[];
        handled: string[];
        activeClock?: PlanScheduleRevision;
        outcomes?: PlanOccurrenceOutcome[];
    };
    /** The amounts this regimen was seen at, when the log's doses drift slightly around its usual amount. */
    doseRange?: [number, number];
}

const DETECT_WINDOW_H = 42 * 24;
const MIN_DOSES = 3;

/**
 * Logged amounts drift a little: a slightly different drawn volume, a split
 * tablet, a rounded dose. Amounts within this share of each other are the same
 * regimen; a real strength change is larger.
 */
const DOSE_DRIFT_SHARE = 0.1;
const sameDose = (a: number, b: number) => Math.abs(a - b) <= DOSE_DRIFT_SHARE * Math.max(a, b);

export const hormoneOf = (ester: Ester): Hormone =>
    !isKnownEster(ester)
        ? 'other'
        : ester === Ester.RLX
          ? 'SERM'
          : hasNoE2Equivalent(ester)
            ? 'AA'
            : isTestosteroneEster(ester)
              ? 'T'
              : 'E2';

const extrasSignature = (e: Pick<DoseEvent, 'extras'>) =>
    [
        e.extras[ExtraKey.sublingualTier] ?? '',
        e.extras[ExtraKey.sublingualTheta] ?? '',
        e.extras[ExtraKey.gelSite] ?? '',
        e.extras[ExtraKey.releaseRateUGPerDay] ?? '',
    ].join('|');

const baseSignature = (e: Pick<DoseEvent, 'route' | 'ester' | 'extras'>) =>
    [e.route, e.ester, extrasSignature(e)].join('|');

const signature = (e: Pick<DoseEvent, 'route' | 'ester' | 'doseMG' | 'extras'>) =>
    [e.route, e.ester, e.doseMG.toFixed(3), extrasSignature(e)].join('|');

const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A run counts as stopped once it has gone this long without a dose. */
export const lapseH = (intervalH: number) => intervalH * 2.5 + 12;

/** Whether an individually logged dose belongs to a regimen. */
export const regimenMatches = (r: Regimen, e: DoseEvent) => {
    if (!isIndividuallyLoggedDose(e)) return false;
    if (r.loose) return e.route === r.route && e.ester === r.ester;
    if (baseSignature(e) !== baseSignature(r)) return false;
    return r.doseRange ? e.doseMG >= r.doseRange[0] && e.doseMG <= r.doseRange[1] : e.doseMG === r.doseMG;
};

type DoseCluster = { mean: number; events: DoseEvent[] };

/**
 * Split a chronological run of doses into groups whose amounts sit within the
 * drift allowance of each other. Keeping these groups apart preserves genuine
 * split dosing (2 mg in the morning, 4 mg at night) while ordinary drift
 * (4.8, 4.9, 5.0 mg) still reads as one regimen.
 */
function clusterByDose(events: DoseEvent[]): DoseEvent[][] {
    const clusters: DoseCluster[] = [];
    for (const e of events) {
        let closest: { cluster: DoseCluster; distance: number } | null = null;
        for (const cluster of clusters) {
            if (!sameDose(e.doseMG, cluster.mean)) continue;
            const distance = Math.abs(e.doseMG - cluster.mean);
            if (!closest || distance < closest.distance) closest = { cluster, distance };
        }
        if (closest) {
            closest.cluster.events.push(e);
            closest.cluster.mean += (e.doseMG - closest.cluster.mean) / closest.cluster.events.length;
        } else {
            clusters.push({ mean: e.doseMG, events: [e] });
        }
    }
    return clusters.map(c => c.events);
}

export function detectRegimens(events: DoseEvent[], nowH: number): Regimen[] {
    const groups = new Map<string, DoseEvent[]>();
    for (const e of events) {
        if (e.route === Route.patchRemove || !isIndividuallyLoggedDose(e)) continue;
        const k = baseSignature(e);
        const list = groups.get(k);
        if (list) list.push(e);
        else groups.set(k, [e]);
    }

    const out: Regimen[] = [];
    for (const list of groups.values()) {
        const sorted = [...list].sort((a, b) => a.timeH - b.timeH);
        const past = sorted.filter(e => e.timeH <= nowH);
        for (const cluster of clusterByDose(past)) {
            const recent = cluster.filter(e => e.timeH >= nowH - DETECT_WINDOW_H);
            if (recent.length < MIN_DOSES) continue;

            const gaps: number[] = [];
            for (let i = 1; i < recent.length; i++) gaps.push(recent[i].timeH - recent[i - 1].timeH);
            // Logged times wobble by minutes; the schedule behind them is in whole
            // hours (half hours for anything more often than daily). Unrounded, a
            // 168.1 h median walks a weekly schedule half an hour later per quarter.
            const rawInterval = median(gaps);
            const intervalH = rawInterval >= 24 ? Math.round(rawInterval) : Math.round(rawInterval * 2) / 2;
            if (!(intervalH > 1)) continue;

            const lastH = cluster[cluster.length - 1].timeH;
            if (nowH - lastH > lapseH(intervalH)) continue;

            let sinceH = lastH;
            for (let i = cluster.length - 2; i >= 0; i--) {
                if (cluster[i + 1].timeH - cluster[i].timeH > lapseH(intervalH)) break;
                sinceH = cluster[i].timeH;
            }

            const sample = cluster[cluster.length - 1];
            const scheduled = sorted.filter(e => e.timeH > nowH && sameDose(e.doseMG, sample.doseMG));
            const scheduledH = scheduled.map(e => e.timeH);
            const amounts = [...cluster, ...scheduled].map(e => e.doseMG);
            out.push({
                key: signature(sample),
                route: sample.route,
                ester: sample.ester,
                doseMG: sample.doseMG,
                extras: { ...sample.extras },
                hormone: hormoneOf(sample.ester),
                intervalH,
                lastH,
                nextH: scheduledH[0] ?? lastH + intervalH,
                scheduledH,
                sinceH,
                doseRange: [Math.min(...amounts), Math.max(...amounts)],
            });
        }
    }
    // A switch leaves the old regimen looking merely paused until it lapses:
    // one whose last dose came before another of the same hormone began has
    // been replaced, not missed. Two that overlap in time (an injection with a
    // sublingual top-up) are both current and both stay.
    const current = out.filter(r => !out.some(o => o !== r && o.hormone === r.hormone && o.sinceH > r.lastH));
    return current.sort((a, b) => a.nextH - b.nextH);
}

const planDayStartH = (day: string) => new Date(`${day}T00:00:00`).getTime() / 3600000;

const isSyntheticStart = (r: Regimen, timeH: number) => timeH === r.lastH && r.sinceH > r.lastH;

function doseAnchorsBefore(r: Regimen, endH: number, doseHours = r.scheduledH) {
    let last = r.lastH;
    let prior = r.priorH;
    for (const timeH of doseHours) {
        if (!(timeH < endH)) continue;
        if (timeH > last) {
            prior = isSyntheticStart(r, last) ? undefined : last;
            last = timeH;
        } else if (timeH < last && (prior === undefined || timeH > prior)) {
            prior = timeH;
        }
    }
    return [last, prior] as const;
}

function advanceUntimed(r: Regimen, intervalH: number, last: number, prior?: number): number {
    return r.loose && intervalH > 24 && !isSyntheticStart(r, last)
        ? nextUntimedPlanDoseH(intervalH / 24, last, prior)
        : last + intervalH;
}

/**
 * Project pending clock slots in the requested window. Untimed regimens
 * anchor their interval to the last dose in the log, including scheduled doses.
 */
function continuation(r: Regimen, untilH: number, fromH: number, overview = false): DoseEvent[] {
    const out: DoseEvent[] = [];
    const asDose = (timeH: number, suffix: string | number): DoseEvent => ({
        id: `proj-${r.key}-${suffix}`,
        route: r.route,
        ester: r.ester,
        timeH,
        doseMG: r.doseMG,
        extras: r.extras,
    });
    const appendUntimed = (intervalH: number, startH: number, endH: number) => {
        let [last, prior] = doseAnchorsBefore(r, endH);
        if (overview && startH > fromH && isSyntheticStart(r, last)) {
            // A projected dose under the outgoing revision still sets the next interval.
            [last, prior] = doseAnchorsBefore(
                r,
                startH,
                out.map(dose => dose.timeH),
            );
        }
        const nextHour = Math.floor(fromH) + 1;
        const firstH = startH > fromH ? startH : nextHour < endH ? nextHour : fromH;
        for (
            let timeH = overview && isSyntheticStart(r, last) ? firstH : advanceUntimed(r, intervalH, last, prior);
            timeH > last && timeH <= untilH && timeH < endH;
            timeH = advanceUntimed(r, intervalH, last, prior)
        ) {
            if (timeH >= startH) out.push(asDose(timeH, timeH));
            prior = isSyntheticStart(r, last) ? undefined : last;
            last = timeH;
        }
    };
    const timing = r.planSchedule;
    if (!timing) {
        appendUntimed(r.intervalH, fromH, Infinity);
        return out;
    }
    const handled = new Set(timing.handled);
    for (const slot of planClockSlotsBetween(timing.revisions, fromH * 3600000, untilH * 3600000)) {
        if (!handled.has(slot.slot)) out.push(asDose(slot.ms / 3600000, slot.slot));
    }
    for (const [index, revision] of timing.revisions.entries()) {
        if (revision.clockTimes.length) continue;
        const next = timing.revisions[index + 1];
        const startH = Math.max(fromH, planDayStartH(revision.effectiveOn));
        const endH = next ? planDayStartH(next.effectiveOn) : Infinity;
        if (startH >= endH || startH > untilH) continue;
        appendUntimed((revision.everyDays * 24) / revision.timesPerDay, startH, endH);
    }
    return out.sort((a, b) => a.timeH - b.timeH);
}

/**
 * Project the dashed part of the Overview chart from now through `untilH`.
 * Clock schedules project remaining slots at their chosen times. Past slots
 * stay available to log in Overview.
 *
 * Untimed regimens can include an overdue dose at the next whole hour,
 * capped at the next schedule revision's start. A projected dose within
 * half an interval stands in for it. With no logged anchor, use an hourly
 * start within the active revision so a readout refresh does not shift
 * every projected dose.
 */
export const dosesAhead = (regimens: Regimen[], nowH: number, untilH: number): DoseEvent[] =>
    regimens.flatMap(r => {
        const out = continuation(r, untilH, nowH, true);
        const revisions = r.planSchedule?.revisions;
        const active = revisions && planScheduleOn(revisions, localPlanDay(nowH * 3600000));
        if (revisions && (!active || active.clockTimes.length)) return out;
        const pending = revisions?.find(revision => planDayStartH(revision.effectiveOn) > nowH);
        const endH = pending ? planDayStartH(pending.effectiveOn) : Infinity;
        const [last, prior] = doseAnchorsBefore(r, endH);
        if (isSyntheticStart(r, last)) return out;
        const dueH = advanceUntimed(r, r.intervalH, last, prior);
        const atH = Math.min(Math.ceil(nowH), endH);
        if (dueH < nowH && atH <= untilH && !(out.length && out[0].timeH - atH < r.intervalH / 2)) {
            out.unshift({
                id: `due-${r.key}`,
                route: r.route,
                ester: r.ester,
                timeH: atH,
                doseMG: r.doseMG,
                extras: r.extras,
            });
        }
        return out;
    });

/** Keep two weeks of prediction available even when the logged curve ends earlier. */
export function overviewPredictionEndH(nowH: number, baseline: SimulationResult | null): number {
    const times = baseline?.timeH;
    const minimumEndH = nowH + 14 * 24;
    return Math.max(minimumEndH, times?.[times.length - 1] ?? minimumEndH);
}

/** Sample up to 120 days of history plus the simulation's one-day lead-in. */
export const PROJECTION_HISTORY_H = 121 * 24;

export interface PlanSpec {
    route: Route;
    ester: Ester;
    doseMG: number;
    extras: Partial<Record<ExtraKey, number>>;
    intervalH: number;
    startH: number;
    /** Stop the current regimens of the same hormone from startH, rather than adding this on top. */
    replace: boolean;
}

export interface Series {
    timeH: number[];
    value: number[];
}

export interface Stats {
    trough: number;
    peak: number;
    average: number;
    /** Share of the stat window spent inside the target range; null without a target. */
    inRange: number | null;
}

export interface Scenario {
    /** The expected curve: every dose on time, the person's fitted calibration. */
    series: Series;
    stats: Stats;
    /** 10th to 90th percentile across the Monte Carlo runs, on an hourly grid from now to the horizon. */
    band: { timeH: number[]; lo: number[]; hi: number[] } | null;
    /** The same percentiles for the three numbers, across runs. */
    range: { trough: [number, number]; peak: [number, number]; average: [number, number] } | null;
    /** The span the numbers were read over: the last steady cycle of the horizon. */
    statFromH: number;
    statToH: number;
    runs: number;
    /** Hours after `steadyFromH` until the cycles stop changing (within 5%); null when the horizon ends first. */
    steadyAfterH: number | null;
    /** Where that count starts: the plan's first dose, or the running regimen's first dose when the plan just continues it. */
    steadyFromH: number;
}

export interface ForecastInput {
    events: DoseEvent[];
    weight: number;
    birthYear: number | null;
    labResults: LabResult[];
    calibrationMethod: CalibrationMethod;
    calibrationHistoryMode: CalibrationHistoryMode;
    isTransmasc: boolean;
    nowH: number;
    horizonH: number;
    /** The fitted model's own log error (CalibrationResult.fitErrPct), or null with no blood tests. */
    fitErrPct: number | null;
    target: { low: number; high: number } | null;
}

export interface Adherence {
    /** Share of scheduled doses that never got logged. */
    missRate: number;
    /** Spread of logged times around the schedule, in hours (one standard deviation). */
    jitterSdH: number;
}

function variance(values: number[]): number {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
}

function clockAdherence(
    r: Regimen,
    events: DoseEvent[],
    revision: PlanScheduleRevision,
    outcomes: PlanOccurrenceOutcome[] | undefined,
): Adherence {
    const startH = planDayStartH(revision.effectiveOn);
    const doses = events.filter(event => regimenMatches(r, event) && event.timeH >= startH && event.timeH <= r.lastH);
    const item = { id: r.key, route: r.route, ester: r.ester, schedule: [revision], outcomes };
    const matched = matchPlanDoses(item, doses, r.lastH).sort((a, b) => a.ms - b.ms);
    if (matched.length < 2) return { missRate: 0, jitterSdH: 0 };
    // Measure the slots between the first and last observation of this revision.
    const slots = planClockSlotsBetween([revision], matched[0].ms, matched[matched.length - 1].ms);
    const missRate = Math.max(0, Math.min(0.5, 1 - (matched.length - 1) / (slots.length - 1)));
    const offsets = matched.map(({ event, ms }) => event.timeH - ms / 3600000);
    return { missRate, jitterSdH: Math.sqrt(variance(offsets)) };
}

/**
 * Measure adherence against the configured slots or infer it from gaps for
 * regimens without clock times.
 */
export function adherenceOf(r: Regimen, events: DoseEvent[]): Adherence {
    const schedule = r.planSchedule;
    if (schedule?.activeClock) return clockAdherence(r, events, schedule.activeClock, schedule.outcomes);
    const times = events
        .filter(e => regimenMatches(r, e) && e.timeH >= r.sinceH && e.timeH <= r.lastH)
        .map(e => e.timeH)
        .sort((a, b) => a - b);
    if (times.length < 2) return { missRate: 0, jitterSdH: 0 };
    let slots = 0;
    const offsets: number[] = [];
    for (let i = 1; i < times.length; i++) {
        const k = Math.max(1, Math.round((times[i] - times[i - 1]) / r.intervalH));
        slots += k;
        offsets.push(times[i] - times[i - 1] - k * r.intervalH);
    }
    const missRate = Math.max(0, Math.min(0.5, 1 - (times.length - 1) / slots));
    // A gap is the difference of two independent slot offsets, so its spread is √2 × one dose's.
    return { missRate, jitterSdH: Math.sqrt(variance(offsets) / 2) };
}

const RUNS = 48;

/** Deterministic per scenario, so the band holds still while nothing changes. */
function seededRandom(seedText: string) {
    let h = 2166136261;
    for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 16777619);
    let a = h >>> 0;
    const rand = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    return { rand, gauss };
}

const percentile = (sorted: number[], p: number) => {
    const i = (sorted.length - 1) * p;
    const lo = Math.floor(i),
        hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};

function statsOn(
    timeH: number[],
    value: number[],
    fromH: number,
    toH: number,
    target: { low: number; high: number } | null = null,
): Stats | null {
    let trough = Infinity,
        peak = -Infinity,
        area = 0,
        span = 0,
        inside = 0;
    for (let i = 0; i < timeH.length; i++) {
        if (timeH[i] < fromH || timeH[i] > toH) continue;
        trough = Math.min(trough, value[i]);
        peak = Math.max(peak, value[i]);
        if (i > 0 && timeH[i - 1] >= fromH) {
            const dt = timeH[i] - timeH[i - 1];
            area += ((value[i] + value[i - 1]) / 2) * dt;
            span += dt;
            if (target) {
                const mid = (value[i] + value[i - 1]) / 2;
                if (mid >= target.low && mid <= target.high) inside += dt;
            }
        }
    }
    if (!Number.isFinite(trough)) return null;
    return {
        trough,
        peak,
        average: span > 0 ? area / span : (trough + peak) / 2,
        inRange: target && span > 0 ? inside / span : null,
    };
}

/**
 * When a schedule settles: the first full cycle whose trough and peak are
 * both within 5% of the last full cycle's. That last cycle can't vouch for
 * itself, so a schedule still moving at the horizon reports null.
 */
function steadyAfter(timeH: number[], value: number[], fromH: number, cycleH: number, toH: number): number | null {
    const cycles: Stats[] = [];
    for (let a = fromH; a + cycleH <= toH; a += cycleH) {
        const st = statsOn(timeH, value, a, a + cycleH);
        if (!st) return null;
        cycles.push(st);
    }
    if (cycles.length < 2) return null;
    const last = cycles[cycles.length - 1];
    if (!(last.peak > 0)) return null;
    const close = (a: number, b: number) => Math.abs(a - b) <= 0.05 * Math.max(b, 1e-9);
    for (let k = 0; k < cycles.length - 1; k++) {
        if (close(cycles[k].trough, last.trough) && close(cycles[k].peak, last.peak)) return (k + 1) * cycleH;
    }
    return null;
}

/**
 * One future, run through the same engine and the same personal calibration as
 * the real curve, then run again {RUNS} times with the person's own habits
 * put back in.
 *
 * Expected curve: calibration is refitted on this schedule with the same blood
 * tests. The tests are all in the past, where every scenario agrees, so the
 * fitted amplitude and clearance are the person's own; only the future the
 * multiplier is laid over changes.
 *
 * Range: each run drops projected doses at the person's measured miss rate,
 * moves each by their measured timing spread, and scales the whole run by a
 * draw from the calibration's own error (none when there are no blood tests,
 * rather than a borrowed population figure). Full Bayes supplies a posterior
 * SD for every hour, so its draw is scaled hour by hour: narrow near the blood
 * tests, wider as they age. The other methods use their constant fit error.
 * The band is the 10th to 90th percentile across runs, hour by hour.
 */
function simulateScenario(
    input: ForecastInput,
    fixed: DoseEvent[],
    projected: DoseEvent[],
    cycleH: number,
    habits: Adherence,
    seedText: string,
    steadyFromH: number | null,
): Scenario | null {
    const {
        weight,
        birthYear,
        labResults,
        calibrationMethod,
        calibrationHistoryMode,
        isTransmasc,
        nowH,
        horizonH,
        fitErrPct,
        target,
    } = input;
    const all = [...fixed, ...projected];
    const hormone = isTransmasc ? 'T' : 'E2';
    if (!all.some(event => hasDefaultHormoneDose(event, hormone))) return null;
    all.sort((a, b) => a.timeH - b.timeH);
    const statToH = nowH + horizonH;
    const sim = runSimulation(all, weight, birthYear, { throughH: statToH });
    if (!sim || !sim.timeH.length) return null;

    let factor: (h: number) => number = () => 1;
    let factorSd: ((h: number) => number) | null = null;
    let value: number[];
    if (isTransmasc) {
        value = sim.timeH.map((_, i) => sim.concNGdL_T?.[i] ?? 0);
    } else {
        const calibration = computeCalibration(
            sim,
            all,
            weight,
            labResults,
            calibrationMethod,
            calibrationHistoryMode,
            birthYear,
        );
        factor = calibration.factorFn;
        factorSd = calibration.factorSdFn ?? null;
        value = sim.timeH.map((h, i) => sim.concPGmL_E2[i] * factor(h));
    }

    const statFromH = statToH - Math.max(cycleH, 24 * 7);
    const stats = statsOn(sim.timeH, value, statFromH, statToH, target);
    if (!stats) return null;
    const steadyAfterH =
        steadyFromH !== null && sim.timeH.some((h, i) => h >= nowH && h <= statToH && value[i] > 0)
            ? steadyAfter(sim.timeH, value, steadyFromH, Math.max(cycleH, 24), statToH)
            : null;

    // Monte Carlo over the projected doses only; logged ones happened as logged.
    const grid: number[] = [];
    for (let h = Math.ceil(nowH); h <= statToH; h += 1) grid.push(h);
    const sigma = !isTransmasc && fitErrPct !== null ? Math.log(1 + fitErrPct / 100) : 0;
    const { rand, gauss } = seededRandom(seedText);
    const perHour: number[][] = grid.map(() => []);
    const troughs: number[] = [],
        peaks: number[] = [],
        averages: number[] = [];
    for (let run = 0; run < RUNS; run++) {
        // One draw per run, taken first, so the random sequence (and every
        // other method's band) is unchanged.
        const z = gauss();
        const scale = Math.exp(sigma * z);
        const shifted: DoseEvent[] = [];
        for (const e of projected) {
            if (rand() < habits.missRate) continue;
            const spread = Math.min(habits.jitterSdH * gauss(), cycleH / 3);
            shifted.push({ ...e, timeH: e.timeH + Math.max(-cycleH / 3, spread) });
        }
        const runSim = runSimulation([...fixed, ...shifted], weight, birthYear, {
            sampleTimesH: grid,
        });
        if (!runSim) continue;
        const raw = isTransmasc ? runSim.concNGdL_T : runSim.concPGmL_E2;
        const vals = grid.map((h, i) => raw[i] * factor(h) * (factorSd ? Math.exp(factorSd(h) * z) : scale));
        vals.forEach((v, i) => perHour[i].push(v));
        const s = statsOn(grid, vals, statFromH, statToH, target);
        if (s) {
            troughs.push(s.trough);
            peaks.push(s.peak);
            averages.push(s.average);
        }
    }

    const ok = troughs.length >= RUNS / 2;
    const p = (xs: number[]): [number, number] => {
        const s = [...xs].sort((a, b) => a - b);
        return [percentile(s, 0.1), percentile(s, 0.9)];
    };
    return {
        series: { timeH: sim.timeH, value },
        stats,
        band: ok
            ? {
                  timeH: grid,
                  lo: perHour.map(v =>
                      percentile(
                          [...v].sort((a, b) => a - b),
                          0.1,
                      ),
                  ),
                  hi: perHour.map(v =>
                      percentile(
                          [...v].sort((a, b) => a - b),
                          0.9,
                      ),
                  ),
              }
            : null,
        range: ok ? { trough: p(troughs), peak: p(peaks), average: p(averages) } : null,
        statFromH,
        statToH,
        runs: troughs.length,
        steadyAfterH,
        steadyFromH: steadyFromH ?? nowH,
    };
}

const mainOf = (regimens: Regimen[], target: 'E2' | 'T') =>
    regimens.filter(r => hasDefaultHormoneDose(r, target)).sort((a, b) => b.intervalH - a.intervalH)[0];

function timedCadenceStartH(
    r: Regimen,
    events: DoseEvent[],
    revision: PlanScheduleRevision,
    nowH: number,
): number | undefined {
    const revisions = r.planSchedule?.revisions ?? [];
    const active = revisions.findIndex(candidate => candidate.effectiveOn === revision.effectiveOn);
    let first = active;
    while (first > 0) {
        const previous = revisions[first - 1];
        if (
            !previous.clockTimes.length ||
            previous.everyDays !== revision.everyDays ||
            previous.timesPerDay !== revision.timesPerDay ||
            previous.firstDay !== revision.firstDay
        )
            break;
        first--;
    }
    const schedule = active >= 0 ? revisions.slice(first, active + 1) : [revision];
    const item = {
        id: r.key,
        route: r.route,
        ester: r.ester,
        schedule,
        outcomes: r.planSchedule?.outcomes,
    };
    const startH = Math.max(r.sinceH, planDayStartH(schedule[0].effectiveOn));
    const matches = matchPlanDoses(
        item,
        events.filter(event => event.timeH >= startH && regimenMatches(r, event)),
        nowH,
    )
        .filter(match => match.event.timeH <= nowH)
        .sort((a, b) => a.ms - b.ms);
    if (!matches.length) return undefined;

    const nowMs = nowH * 3600000;
    const lastMs = matches[matches.length - 1].ms;
    // Detect a long trailing gap without generating every missed slot after the last log.
    const nextDaySlot = nextPlanOccurrence(item, followingPlanDay(localPlanDay(lastMs)));
    if (nextDaySlot && nextDaySlot.ms < nowMs) return undefined;

    const taken = new Map(matches.map(({ slot, event }) => [slot, event.timeH]));
    const skipped = new Set(item.outcomes?.filter(outcome => outcome.eventId === null).map(outcome => outcome.slot));
    const todayEndMs = planDayStartH(followingPlanDay(localPlanDay(nowMs))) * 3600000 - 1;
    const slots = planClockSlotsBetween(schedule, matches[0].ms, Math.max(nowMs, lastMs, todayEndMs));
    let sinceH: number | undefined;
    for (const { slot, ms } of slots) {
        const timeH = taken.get(slot);
        if (timeH !== undefined) sinceH ??= timeH;
        else if (ms < nowMs || skipped.has(slot)) sinceH = undefined;
    }
    return sinceH;
}

/** Reuse past steady-state cycles only while the recorded cadence is current. */
function ongoingCadenceStartH(r: Regimen, events: DoseEvent[], nowH: number): number | undefined {
    if (isSyntheticStart(r, r.lastH)) return undefined;
    const activeClock = r.planSchedule?.activeClock;
    if (activeClock) return timedCadenceStartH(r, events, activeClock, nowH);
    if (r.loose && r.intervalH >= 24) {
        const dueH = nextUntimedPlanDoseH(r.intervalH / 24, r.lastH, r.priorH);
        return localPlanDay(nowH * 3600000) <= localPlanDay(dueH * 3600000) ? r.sinceH : undefined;
    }
    return nowH <= r.lastH + r.intervalH ? r.sinceH : undefined;
}

/** Changes when clock movement affects the doses or cadence used by What-if. */
export function forecastScheduleKey(input: ForecastInput, regimens: Regimen[], plans: (PlanSpec | null)[]): string {
    const { events, nowH, horizonH, isTransmasc } = input;
    const endH = nowH + horizonH;
    const target = isTransmasc ? 'T' : 'E2';
    const main = mainOf(regimens, target);
    const cadence = main ? ongoingCadenceStartH(main, events, nowH) : undefined;
    const schedules = regimens.map(r => {
        const { nextH: _nextH, ...regimen } = r;
        const synthetic = isSyntheticStart(r, r.lastH);
        const record = synthetic ? { ...regimen, lastH: null, sinceH: null } : regimen;
        const projectedTimes = continuation(r, endH, nowH).map(event => event.timeH);
        if (synthetic && !r.scheduledH.length) {
            // Untimed doses move with the clock. Track how many fall before
            // each fixed boundary, and keep exact times for clock appointments.
            const timing = r.planSchedule;
            const slots = timing
                ? planClockSlotsBetween(timing.revisions, nowH * 3600000, endH * 3600000)
                      .filter(slot => !timing.handled.includes(slot.slot))
                      .map(slot => slot.ms / 3600000)
                : [];
            const boundaries = timing?.revisions.map(revision => planDayStartH(revision.effectiveOn)) ?? [];
            if (hormoneOf(r.ester) === target) {
                for (const plan of plans) {
                    if (plan?.replace) boundaries.push(plan.startH);
                }
            }
            return [
                record,
                slots,
                projectedTimes.length,
                boundaries.map(h => projectedTimes.filter(time => time < h).length),
            ];
        }
        return [record, projectedTimes];
    });
    const planEnds = plans.map(plan => (plan ? Math.max(-1, Math.floor((endH - plan.startH) / plan.intervalH)) : null));
    // Future-dated records can become logged history between sampling hours,
    // including individual doses with no regimen.
    const loggedCount = events.filter(event => event.timeH <= nowH).length;
    return JSON.stringify([schedules, cadence, planEnds, loggedCount]);
}

/** Carry on exactly as now: every current regimen continues on its interval. */
export function forecastCurrent(input: ForecastInput, regimens: Regimen[]): Scenario | null {
    const { events, nowH, horizonH, isTransmasc } = input;
    const target = isTransmasc ? 'T' : 'E2';
    const main = mainOf(regimens, target);
    const habits = main ? adherenceOf(main, events) : { missRate: 0, jitterSdH: 0 };
    const endH = nowH + horizonH;
    const mainProjected = main ? continuation(main, endH, nowH) : [];
    const projected = regimens.flatMap(r => (r === main ? mainProjected : continuation(r, endH, nowH)));
    const nextDoseH = Math.min(main?.scheduledH[0] ?? Infinity, mainProjected[0]?.timeH ?? Infinity);
    const steadyFromH = main
        ? (ongoingCadenceStartH(main, events, nowH) ?? (nextDoseH <= endH ? nextDoseH : null))
        : null;
    return simulateScenario(
        input,
        events,
        projected,
        main ? Math.max(24, main.intervalH) : 24,
        habits,
        `current|${regimens.map(r => r.key).join(',')}|${Math.floor(nowH)}`,
        steadyFromH,
    );
}

/** The same future with `plan` switched in from its start (or added on top). */
export function forecastPlan(input: ForecastInput, regimens: Regimen[], plan: PlanSpec): Scenario | null {
    const { events, nowH, horizonH, isTransmasc } = input;
    const endH = nowH + horizonH;
    const target = isTransmasc ? 'T' : 'E2';
    const main = mainOf(regimens, target);
    // A new plan is kept the way the person keeps the one they have now.
    const habits = main ? adherenceOf(main, events) : { missRate: 0, jitterSdH: 0 };

    const replaced = (e: { ester: Ester }) => plan.replace && hormoneOf(e.ester) === target;
    const kept = events.filter(e => !(e.timeH >= plan.startH && replaced(e)));
    const carried = regimens.flatMap(r =>
        continuation(r, endH, nowH).filter(e => !(replaced(r) && e.timeH >= plan.startH)),
    );
    const planDoses: DoseEvent[] = [];
    for (let t = plan.startH; t <= endH; t += plan.intervalH) {
        planDoses.push({
            id: `plan-${t}`,
            route: plan.route,
            ester: plan.ester,
            timeH: t,
            doseMG: plan.doseMG,
            extras: plan.extras,
        });
    }
    const seed = `plan|${signature({ ...plan, doseMG: plan.doseMG })}|${plan.intervalH}|${plan.startH}|${plan.replace}|${Math.floor(nowH)}`;
    // A plan that only carries on the current regimen has been running since that regimen began.
    const continues =
        main && plan.replace && signature(plan) === signature(main) && Math.abs(plan.intervalH - main.intervalH) < 0.5;
    return simulateScenario(
        input,
        kept,
        [...carried, ...planDoses],
        Math.max(24, plan.intervalH),
        habits,
        seed,
        (continues ? ongoingCadenceStartH(main, events, nowH) : undefined) ?? plan.startH,
    );
}

/** How a medicine comes: what one unit is, so a count on the shelf converts to mg (or patches). */
export type Pack =
    | { kind: 'vial'; ml: number; mgPerMl: number }
    | { kind: 'pill'; mg: number }
    | { kind: 'pump'; mg: number }
    | { kind: 'sachet'; mg: number }
    | { kind: 'patch' }
    | { kind: 'bulk' };

export type PackKind = Pack['kind'];

export interface Supply {
    id: string;
    route: Route;
    ester: Ester;
    pack: Pack;
    /** Units of `pack` on hand when counting started. */
    count: number;
    /** Epoch ms from which logged doses are subtracted. */
    startedAt: number;
}

/** mg in one unit of the pack; 1 for a patch, and for bulk mg. */
export const packUnitMG = (p: Pack): number => {
    switch (p.kind) {
        case 'vial':
            return p.ml * p.mgPerMl;
        case 'pill':
        case 'pump':
        case 'sachet':
            return p.mg;
        default:
            return 1;
    }
};

/** Packs that make sense for a route, first is the default. */
export const packKindsFor = (route: Route): PackKind[] => {
    switch (route) {
        case Route.injection:
            return ['vial', 'bulk'];
        case Route.oral:
        case Route.sublingual:
            return ['pill', 'bulk'];
        case Route.gel:
            return ['pump', 'sachet', 'bulk'];
        case Route.patchApply:
            return ['patch'];
        default:
            return ['bulk'];
    }
};

export const defaultPack = (kind: PackKind): Pack => {
    switch (kind) {
        case 'vial':
            return { kind, ml: 5, mgPerMl: 40 };
        case 'pill':
            return { kind, mg: 2 };
        case 'pump':
            return { kind, mg: 1.25 };
        case 'sachet':
            return { kind, mg: 1.5 };
        case 'patch':
            return { kind };
        default:
            return { kind: 'bulk' };
    }
};

/** Supplies saved before packs existed carried a bare amount; read them as bulk. */
export const normalizeSupply = (raw: any): Supply | null => {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
    if (raw.pack && typeof raw.pack === 'object' && typeof raw.count === 'number') return raw as Supply;
    const amount = Number(raw.amount);
    if (!Number.isFinite(amount)) return null;
    return {
        id: raw.id,
        route: raw.route,
        ester: raw.ester,
        pack: raw.route === Route.patchApply ? { kind: 'patch' } : { kind: 'bulk' },
        count: amount,
        startedAt: Number(raw.startedAt) || Date.now(),
    };
};

export interface SupplyStatus {
    supply: Supply;
    /** In mg, or patches for a patch. */
    used: number;
    remaining: number;
    /** Per day, from the matching regimens; null when nothing current uses it. */
    dailyUse: number | null;
    runOutH: number | null;
}

export function supplyStatus(s: Supply, events: DoseEvent[], regimens: Regimen[], nowH: number): SupplyStatus {
    const fromH = s.startedAt / 3600000;
    const matches = (e: { route: Route; ester: Ester }) => e.route === s.route && e.ester === s.ester;
    const perDose = (e: { doseMG: number }) => (s.route === Route.patchApply ? 1 : e.doseMG);
    const used = events
        .filter(e => isIndividuallyLoggedDose(e) && matches(e) && e.timeH >= fromH && e.timeH <= nowH)
        .reduce((a, e) => a + perDose(e), 0);
    const remaining = Math.max(0, s.count * packUnitMG(s.pack) - used);
    const rate = regimens.filter(matches).reduce((a, r) => a + (perDose(r) * 24) / r.intervalH, 0);
    const dailyUse = rate > 0 ? rate : null;
    return { supply: s, used, remaining, dailyUse, runOutH: dailyUse ? nowH + (remaining / dailyUse) * 24 : null };
}
