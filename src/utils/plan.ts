import {
    DOSE_MG_MAX,
    DoseEvent,
    Ester,
    ExtraKey,
    GNRH_AGONISTS,
    Route,
    isDrugCode,
    sublingualHoldFromTheta,
    sublingualThetaFromHold,
} from '../domain/engine';
import { INJECTABLE_TESTOSTERONE_ESTERS } from '../domain/constants';
import { cleanDoseMG } from './cleanDose';
import { Regimen, hormoneOf, lapseH } from './regimen';
import {
    followingPlanDay,
    handledPlanSlots,
    localPlanDay,
    nextPlanOccurrence,
    nextUntimedPlanDoseH,
    planAgenda,
    planClockCount,
    planScheduleOn,
    previousPlanDay,
    readPlanOutcomes,
    readPlanSchedule,
    readWidgetUndoReceipt,
    revisePlanSchedule,
    type PlanOccurrenceOutcome,
    type PlanScheduleRevision,
    type WidgetUndoReceipt,
} from './planOccurrences';

/**
 * The medication plan: what the person takes and how often, entered by them.
 * Optional wall-clock schedules are versioned by local date. Actual doses
 * are still stored in the log at the time they were taken.
 */
export interface PlanItem {
    id: string;
    route: Route;
    ester: Ester;
    /** mg per dose. 0 for a patch, which is described by its release rate in `extras`. */
    doseMG: number;
    extras: Partial<Record<ExtraKey, number>>;
    /** One dose day every this many days. 1 is daily; a patch changed twice a week is 3.5. */
    everyDays: number;
    /** Doses on a dose day. Only meaningful when `everyDays` is 1. */
    timesPerDay: number;
    schedule?: PlanScheduleRevision[];
    outcomes?: PlanOccurrenceOutcome[];
    /** Latest one-tap record from an untimed launcher tile. */
    quickWidgetUndo?: WidgetUndoReceipt & { eventId: string };
    /**
     * Logging this plan's dose also retires the patch before it; the paired
     * saving of the two records belongs to the caller. Strictly `true`, and
     * only on a patchApply item: anything else, including its absence on plans
     * saved before the preference existed, is off.
     */
    replacePreviousPatch?: boolean;
}

export interface Frequency {
    key: string;
    everyDays: number;
    timesPerDay: number;
}

export const FREQUENCIES: readonly Frequency[] = [
    { key: 'd1', everyDays: 1, timesPerDay: 1 },
    { key: 'd2', everyDays: 1, timesPerDay: 2 },
    { key: 'd3', everyDays: 1, timesPerDay: 3 },
    { key: 'e2', everyDays: 2, timesPerDay: 1 },
    { key: 'e3', everyDays: 3, timesPerDay: 1 },
    { key: 'e3.5', everyDays: 3.5, timesPerDay: 1 },
    { key: 'e5', everyDays: 5, timesPerDay: 1 },
    { key: 'e7', everyDays: 7, timesPerDay: 1 },
    { key: 'e10', everyDays: 10, timesPerDay: 1 },
    { key: 'e14', everyDays: 14, timesPerDay: 1 },
    // GnRH agonist depots: the one-month and the three-month forms.
    { key: 'e28', everyDays: 28, timesPerDay: 1 },
    { key: 'e84', everyDays: 84, timesPerDay: 1 },
];

export const frequencyKey = (i: Pick<PlanItem, 'everyDays' | 'timesPerDay'>) =>
    i.everyDays <= 1 ? `d${i.timesPerDay}` : `e${i.everyDays}`;

/** The furthest apart, and the most often, a rhythm typed in can be. */
export const MAX_EVERY_DAYS = 180;
export const MAX_TIMES_PER_DAY = 8;

/**
 * The rhythm a key stands for: one of the presets, or one typed in on the
 * plan ("e4" every 4 days, "e1.5" every 1.5 days, "d5" five times a day).
 * A typed gap advances in half days. A value saved before or
 * imported (4.123456) is read as it is, not rounded, so opening and saving an
 * item never changes it. Anything else, including the marker a half-typed
 * custom field leaves, is no rhythm at all.
 */
export const parseFrequency = (key: string): Frequency | null => {
    const preset = FREQUENCIES.find(f => f.key === key);
    if (preset) return preset;
    const every = /^e(\d{1,3}(?:\.\d+)?)$/.exec(key);
    if (every) {
        const n = Number(every[1]);
        return n >= 1 && n <= MAX_EVERY_DAYS ? { key, everyDays: n, timesPerDay: 1 } : null;
    }
    const daily = /^d(\d{1,2})$/.exec(key);
    if (daily) {
        const n = Number(daily[1]);
        return n >= 1 && n <= MAX_TIMES_PER_DAY ? { key, everyDays: 1, timesPerDay: n } : null;
    }
    return null;
};

/** Whether a key is one of the rhythms offered in the list. */
export const isPresetFrequency = (key: string) => FREQUENCIES.some(f => f.key === key);

/** A new or incomplete custom interval must be filled in before the plan can be saved. */
export const UNSET_RHYTHM = 'custom';

/**
 * Start with the chosen rhythm, or keep the custom field empty if there is none.
 * Once a day retains the existing four-day example for the custom editor.
 */
export const customSeed = (key: string): string => {
    const f = parseFrequency(key);
    if (!f) return UNSET_RHYTHM;
    if (f.timesPerDay > 1) return `d${f.timesPerDay}`;
    if (f.everyDays > 1) return `e${f.everyDays}`;
    return 'e4';
};

/**
 * What each route can carry, per mode: the same drugs the dose form logs.
 * Estrogens first, then the anti-androgens and raloxifene mtf.wiki lists.
 */
export const PLAN_DRUGS: Record<'transfem' | 'transmasc', Partial<Record<Route, Ester[]>>> = {
    transfem: {
        [Route.injection]: [Ester.EV, Ester.EB, Ester.EC, Ester.EN, Ester.EU, Ester.LEUP, Ester.TRIP],
        [Route.oral]: [Ester.EV, Ester.E2, Ester.CPA, Ester.SPIRO, Ester.BICA, Ester.MPA, Ester.RLX],
        [Route.sublingual]: [Ester.E2, Ester.EV],
        [Route.gel]: [Ester.E2],
        [Route.patchApply]: [Ester.E2],
        [Route.nasal]: [Ester.E2],
        [Route.sc]: [Ester.E2],
        [Route.pellet]: [Ester.E2],
    },
    transmasc: {
        [Route.injection]: [...INJECTABLE_TESTOSTERONE_ESTERS],
        [Route.gel]: [Ester.T],
        [Route.patchApply]: [Ester.T],
        [Route.nasal]: [Ester.T],
        [Route.sc]: [...INJECTABLE_TESTOSTERONE_ESTERS],
        [Route.pellet]: [Ester.T],
    },
};

/**
 * Where a new item starts: the usual amount and rhythm for that drug by that
 * route. The anti-androgens and raloxifene follow mtf.wiki: spironolactone
 * 100 mg a day split in two (of 100–400), bicalutamide 25 mg (of 25–50),
 * medroxyprogesterone 10 mg, a GnRH agonist's 3.75 mg monthly depot,
 * raloxifene 60 mg.
 */
export const usualFor = (route: Route, ester: Ester): { dose: string; freq: string } => {
    if (route === Route.nasal || route === Route.sc || route === Route.pellet) return { dose: '', freq: UNSET_RHYTHM };
    if (ester === Ester.CPA) return { dose: '12.5', freq: 'd1' };
    if (ester === Ester.SPIRO) return { dose: '50', freq: 'd2' };
    if (ester === Ester.BICA) return { dose: '25', freq: 'd1' };
    if (ester === Ester.MPA) return { dose: '10', freq: 'd1' };
    if (GNRH_AGONISTS.has(ester)) return { dose: '3.75', freq: 'e28' };
    if (ester === Ester.RLX) return { dose: '60', freq: 'd1' };
    if (route === Route.patchApply) return { dose: '100', freq: 'e3.5' };
    if (route === Route.injection)
        return { dose: ester === Ester.TU ? '1000' : [Ester.TC, Ester.TE].includes(ester) ? '50' : '5', freq: 'e7' };
    if (route === Route.gel) return { dose: ester === Ester.T ? '50' : '1.5', freq: 'd1' };
    return { dose: '2', freq: 'd1' };
};

/** A plan item as it is being typed: the amount still a string, the rhythm a key into FREQUENCIES. */
export interface PlanDraft {
    route: Route;
    ester: Ester;
    /** mg, or µg/day for a patch. */
    dose: string;
    freq: string;
    slTier: number;
    /** A custom sublingual hold in minutes, or null for a preset tier. */
    slHold: number | null;
    /** The hold shown when an existing custom plan was opened. */
    initialSlHold?: number;
    /** Index into GEL_SITE_ORDER. */
    gelSite: number;
    clockTimes?: string[];
    firstDay?: string;
    /** Patch only: whether logging the dose replaces the patch before it. */
    replacePreviousPatch?: boolean;
}

export const freshDraft = (route: Route, ester: Ester): PlanDraft => ({
    route,
    ester,
    slTier: 2,
    slHold: null,
    gelSite: 0,
    ...usualFor(route, ester),
});

export function patchPlanDraft(draft: PlanDraft, patch: Partial<PlanDraft>): PlanDraft {
    const next = { ...draft, ...patch };
    const rhythm = patch.freq === undefined ? null : parseFrequency(next.freq);
    if (rhythm && next.clockTimes) {
        const count = planClockCount(rhythm);
        const existing = next.clockTimes;
        next.clockTimes = count ? Array.from({ length: count }, (_, index) => existing[index] ?? '') : undefined;
    }
    return next;
}

/** Whether the amount typed is one a plan can hold. */
export const draftDoseOk = (d: Pick<PlanDraft, 'dose'>) => parseFloat(d.dose) > 0;

export const SL_HOLD_MIN = 1;
export const SL_HOLD_MAX = 60;
export const draftHoldOk = (d: Pick<PlanDraft, 'route' | 'slHold'>) =>
    d.route !== Route.sublingual ||
    d.slHold === null ||
    (Number.isFinite(d.slHold) && d.slHold >= SL_HOLD_MIN && d.slHold <= SL_HOLD_MAX);

export function draftSublingualExtras(d: PlanDraft, original?: PlanItem): PlanItem['extras'] {
    if (d.slHold === null) return { [ExtraKey.sublingualTier]: d.slTier };
    const stored = original?.extras[ExtraKey.sublingualTheta];
    if (stored !== undefined && Number.isFinite(stored) && d.initialSlHold === d.slHold)
        return { [ExtraKey.sublingualTheta]: stored };
    return { [ExtraKey.sublingualTheta]: sublingualThetaFromHold(d.slHold) };
}

/**
 * A patch plan saved by an import or an older version can carry its own
 * wear — a custom length in hours, or none, worn until separately removed —
 * and extras this version doesn't know. Editing the plan keeps all of that
 * while the dose and rhythm are still the ones it was saved with; change
 * either and the wear is derived from the rhythm again.
 */
const preservedPatchExtras = (
    rebuilt: PlanItem['extras'],
    everyDays: number,
    timesPerDay: number,
    original?: PlanItem,
): PlanItem['extras'] => {
    if (!original || original.route !== Route.patchApply) return rebuilt;
    if (rebuilt[ExtraKey.releaseRateUGPerDay] !== original.extras[ExtraKey.releaseRateUGPerDay]) return rebuilt;
    if (everyDays !== original.everyDays || timesPerDay !== original.timesPerDay) return rebuilt;
    return { ...original.extras };
};

export const draftToItem = (d: PlanDraft, id: string, original?: PlanItem, nowMs = Date.now()): PlanItem | null => {
    const dose = parseFloat(d.dose);
    const f = parseFrequency(d.freq);
    if (!(dose > 0) || !f || !draftHoldOk(d)) return null;
    const schedule = revisePlanSchedule(f, d.clockTimes, d.firstDay, original?.schedule, nowMs);
    if (schedule === null) return null;
    const isPatch = d.route === Route.patchApply;
    const extras: PlanItem['extras'] = isPatch
        ? { [ExtraKey.releaseRateUGPerDay]: dose, [ExtraKey.patchWearH]: f.everyDays * 24 }
        : d.route === Route.sublingual
          ? draftSublingualExtras(d, original)
          : d.route === Route.gel
            ? { [ExtraKey.gelSite]: d.gelSite }
            : {};
    return {
        id,
        route: d.route,
        ester: d.ester,
        doseMG: isPatch ? 0 : dose,
        extras: preservedPatchExtras(extras, f.everyDays, f.timesPerDay, original),
        everyDays: f.everyDays,
        timesPerDay: f.timesPerDay,
        ...(schedule ? { schedule } : {}),
        ...(original?.outcomes ? { outcomes: original.outcomes } : {}),
        ...(original?.quickWidgetUndo && original.route === d.route && original.ester === d.ester
            ? { quickWidgetUndo: original.quickWidgetUndo }
            : {}),
        ...(isPatch && d.replacePreviousPatch === true ? { replacePreviousPatch: true } : {}),
    };
};

export const itemToDraft = (i: PlanItem): PlanDraft => {
    const latest = i.schedule?.[i.schedule.length - 1];
    const theta = i.extras[ExtraKey.sublingualTheta];
    const slHold =
        i.route === Route.sublingual && theta !== undefined && Number.isFinite(theta)
            ? sublingualHoldFromTheta(theta)
            : null;
    return {
        route: i.route,
        ester: i.ester,
        dose: String(i.route === Route.patchApply ? (i.extras[ExtraKey.releaseRateUGPerDay] ?? 0) : i.doseMG),
        freq: frequencyKey(i),
        slTier: i.extras[ExtraKey.sublingualTier] ?? 2,
        slHold,
        ...(slHold !== null ? { initialSlHold: slHold } : {}),
        gelSite: i.extras[ExtraKey.gelSite] ?? 0,
        ...(latest?.clockTimes.length ? { clockTimes: [...latest.clockTimes] } : {}),
        ...(i.replacePreviousPatch === true ? { replacePreviousPatch: true } : {}),
    };
};

export const normalizePlanItem = (raw: any): PlanItem | null => {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
    // Keep a newer version's drug code instead of dropping the item. The plan
    // only matches and schedules it; `hormoneOf` treats an unknown code as
    // unmodelled, so it adds no simulated curve and is never rewritten to E2.
    if (!Object.values(Route).includes(raw.route) || !isDrugCode(raw.ester)) return null;
    const everyDays = Number(raw.everyDays);
    const timesPerDay = Math.round(Number(raw.timesPerDay));
    const doseMG = Number(raw.doseMG);
    if (
        !(everyDays >= 1) ||
        !Number.isFinite(everyDays) ||
        !(timesPerDay >= 1) ||
        !Number.isFinite(timesPerDay) ||
        !Number.isFinite(doseMG) ||
        doseMG < 0
    )
        return null;
    const rhythm = { everyDays, timesPerDay: everyDays > 1 ? 1 : timesPerDay };
    const schedule = readPlanSchedule(raw.schedule, rhythm);
    const outcomes = schedule ? readPlanOutcomes(raw.outcomes) : undefined;
    const receipt = readWidgetUndoReceipt(raw.quickWidgetUndo);
    const eventId: unknown = raw.quickWidgetUndo?.eventId;
    return {
        id: raw.id,
        route: raw.route,
        ester: raw.ester,
        doseMG,
        extras: raw.extras && typeof raw.extras === 'object' ? raw.extras : {},
        ...rhythm,
        ...(schedule ? { schedule } : {}),
        ...(outcomes ? { outcomes } : {}),
        ...(receipt && typeof eventId === 'string' && eventId ? { quickWidgetUndo: { ...receipt, eventId } } : {}),
        ...(raw.route === Route.patchApply && raw.replacePreviousPatch === true ? { replacePreviousPatch: true } : {}),
    };
};

/**
 * For a short while cyproterone had its own daily / every-other-day choice,
 * stored on its own. Read that as the plan item it always was.
 */
export const legacyCpaItem = (raw: string | null): PlanItem | null => {
    if (!raw) return null;
    try {
        const plan = JSON.parse(raw)?.plan;
        if (plan !== 'daily' && plan !== 'alternate') return null;
        return {
            id: 'cpa',
            route: Route.oral,
            ester: Ester.CPA,
            doseMG: 12.5,
            extras: {},
            everyDays: plan === 'daily' ? 1 : 2,
            timesPerDay: 1,
        };
    } catch {
        return null;
    }
};

/** A logged dose counts toward an item when it is the same drug by the same route, whatever the amount. */
export const matchesItem = (item: Pick<PlanItem, 'route' | 'ester'>, e: DoseEvent) =>
    e.route === item.route && e.ester === item.ester;

export type PlanStatus =
    /** Today is a dose day and it isn't all logged yet. `done` of `total` are in. */
    | { kind: 'due'; done: number; total: number }
    | { kind: 'taken' }
    /** Not a dose day. `nextH` is the start of the day the next dose falls on. */
    | { kind: 'rest'; nextH: number; yesterday: boolean };

const dayStartH = (h: number) => {
    const d = new Date(h * 3600000);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 3600000;
};

/**
 * Today's day-based status for an untimed plan, in the device's timezone.
 * Use planAgenda for the individual slots in a timed plan.
 */
export function planStatus(item: PlanItem, events: DoseEvent[], nowH: number): PlanStatus {
    return untimedPlanProgress(item, events, nowH).status;
}

/** Use the same allocation for day-based progress and the dose the row opens. */
export function untimedPlanProgress(
    item: PlanItem,
    events: DoseEvent[],
    nowH: number,
    agenda?: ReturnType<typeof planAgenda>,
): { status: PlanStatus; latestToday?: DoseEvent; lastDoseH?: number; priorDoseH?: number } {
    const nowMs = nowH * 3600000;
    const day = localPlanDay(nowMs);
    const active = planScheduleOn(item.schedule, day);
    const rhythm = active ?? item;
    const rows =
        active?.clockTimes.length === 0
            ? (agenda === undefined ? planAgenda(item, events, nowMs) : agenda)?.today
            : undefined;
    const carriedDoseIds = new Set(rows?.flatMap(row => (row.day < day && row.event ? [row.event.id] : [])));
    const todayH = dayStartH(nowH);
    let done = 0;
    let last: DoseEvent | undefined;
    let prior: DoseEvent | undefined;
    let latestToday: DoseEvent | undefined;
    for (const event of events) {
        if (!matchesItem(item, event) || !(event.timeH <= nowH)) continue;
        // A carried dose anchors the interval, and its timed row owns the progress and edit actions.
        if (!last || event.timeH > last.timeH) {
            prior = last;
            last = event;
        } else if (!prior || event.timeH > prior.timeH) {
            prior = event;
        }
        if (event.timeH < todayH || carriedDoseIds.has(event.id)) continue;
        done++;
        if (!latestToday || event.timeH > latestToday.timeH) latestToday = event;
    }

    let status: PlanStatus;
    if (rhythm.everyDays <= 1) {
        status = done >= rhythm.timesPerDay ? { kind: 'taken' } : { kind: 'due', done, total: rhythm.timesPerDay };
    } else if (latestToday) {
        status = { kind: 'taken' };
    } else if (last) {
        const nextDayH = dayStartH(nextUntimedPlanDoseH(rhythm.everyDays, last.timeH, prior?.timeH));
        status =
            todayH >= nextDayH
                ? { kind: 'due', done: 0, total: 1 }
                : {
                      kind: 'rest',
                      nextH: nextDayH,
                      yesterday: localPlanDay(last.timeH * 3600000) === previousPlanDay(day),
                  };
    } else {
        status = { kind: 'due', done: 0, total: 1 };
    }
    return { status, latestToday, lastDoseH: last?.timeH, priorDoseH: prior?.timeH };
}

/** A patch can be recorded by rate or, for older plans, by total dose. */
export function planPatchRate(item: PlanItem): number | undefined {
    const rate = item.extras[ExtraKey.releaseRateUGPerDay];
    return item.route === Route.patchApply && typeof rate === 'number' && Number.isFinite(rate) && rate > 0
        ? rate
        : undefined;
}

export type PlanDoseTarget = Pick<PlanItem, 'route' | 'ester'> & { unit: 'mg' | 'rate' };
export type PlanDosePlacement = { kind: 'untimed' } | { kind: 'off-day' } | { kind: 'slot'; slot: string; id: string };
export type PlanDoseAdjustment = PlanDoseTarget & { amount: number; placement: PlanDosePlacement };

export function planDoseTarget(item: PlanItem): PlanDoseTarget {
    return { route: item.route, ester: item.ester, unit: planPatchRate(item) === undefined ? 'mg' : 'rate' };
}

export function matchesPlanDoseTarget(item: PlanItem, target: PlanDoseTarget): boolean {
    const current = planDoseTarget(item);
    return (
        item.route !== Route.patchRemove &&
        current.route === target.route &&
        current.ester === target.ester &&
        current.unit === target.unit
    );
}

export function validPlanDoseAmount(unit: PlanDoseTarget['unit'], amount: number): boolean {
    return Number.isFinite(amount) && amount > 0 && (unit === 'rate' || amount <= DOSE_MG_MAX);
}

/** Check that Overview can still offer an edited dose for this item or slot. */
export function canEditPlanDose(
    item: PlanItem,
    events: DoseEvent[],
    now: number,
    placement: PlanDosePlacement,
): boolean {
    if (item.route === Route.patchRemove) return false;
    const agenda = planAgenda(item, events, now);
    if (placement.kind === 'slot') {
        return (
            agenda?.today.some(row => row.slot === placement.slot && row.status === 'pending' && !row.scheduledEvent) ??
            false
        );
    }
    const active = planScheduleOn(item.schedule, localPlanDay(now));
    const timed = agenda && active?.clockTimes.length !== 0;
    if (placement.kind === 'off-day') {
        return !!timed && agenda.today.length === 0 && !!agenda.next && !agenda.offDayDose;
    }
    return !timed && untimedPlanProgress(item, events, now / 3600000, agenda).status.kind !== 'taken';
}

/** The dose one tap on Overview logs at the time of the tap. */
export const planEvent = (item: PlanItem, id: string, nowMs: number): DoseEvent => ({
    id,
    route: item.route,
    ester: item.ester,
    doseMG: cleanDoseMG(item.doseMG),
    extras: { ...item.extras },
    timeH: nowMs / 3600000,
});

export function adjustedPlanEvent(
    item: PlanItem,
    id: string,
    now: number,
    adjustment: PlanDoseAdjustment,
): DoseEvent | null {
    if (!matchesPlanDoseTarget(item, adjustment) || !validPlanDoseAmount(adjustment.unit, adjustment.amount))
        return null;
    const event = planEvent(item, id, now);
    if (adjustment.unit === 'mg') event.doseMG = cleanDoseMG(adjustment.amount);
    else {
        event.doseMG = 0;
        event.extras[ExtraKey.releaseRateUGPerDay] = adjustment.amount;
    }
    return event;
}

/**
 * The plan in the shape the forward-looking features work with (the what-if,
 * blood test timing, supply run-out). With a plan they follow it; they only
 * fall back to reading a rhythm off the log when there is no plan at all.
 */
export function regimensFromPlan(plan: PlanItem[], events: DoseEvent[], nowH: number): Regimen[] {
    return plan
        .map(item => {
            const nowMs = nowH * 3600000;
            const today = localPlanDay(nowMs);
            const active = planScheduleOn(item.schedule, today);
            const rhythm = active ?? item;
            const intervalH = (rhythm.everyDays * 24) / Math.max(1, rhythm.timesPerDay);
            const matching = events.filter(event => matchesItem(item, event));
            const all = matching.map(event => event.timeH).sort((a, b) => a - b);
            const past = all.filter(t => t <= nowH);
            const scheduledH = all.filter(t => t > nowH);
            const lastH = past.length ? past[past.length - 1] : nowH - intervalH;
            const priorH = past.at(-2);
            let sinceH = past.length ? lastH : nowH;
            for (let i = past.length - 2; i >= 0; i--) {
                if (past[i + 1] - past[i] > lapseH(intervalH)) break;
                sinceH = past[i];
            }
            const schedule = item.schedule;
            const remaining = schedule?.filter((_, index, revisions) => {
                const next = revisions[index + 1];
                return !next || next.effectiveOn > today;
            });
            const hasClockTimes = remaining?.some(revision => revision.clockTimes.length);
            const planSchedule =
                schedule && remaining && (remaining.length > 1 || hasClockTimes)
                    ? {
                          revisions: schedule,
                          handled: hasClockTimes ? handledPlanSlots(item, matching, nowMs) : [],
                          ...(active?.clockTimes.length ? { activeClock: active, outcomes: item.outcomes } : {}),
                      }
                    : undefined;
            const agenda = hasClockTimes ? planAgenda(item, matching, nowMs) : null;
            const next =
                agenda &&
                (agenda.today.find(row => row.status === 'pending') ??
                    agenda.next ??
                    nextPlanOccurrence(item, followingPlanDay(today)));
            const nextUntimedH =
                past.length && rhythm.everyDays > 1
                    ? nextUntimedPlanDoseH(rhythm.everyDays, lastH, priorH)
                    : lastH + intervalH;
            return {
                key: `plan|${item.id}`,
                loose: true,
                route: item.route,
                ester: item.ester,
                doseMG: item.doseMG,
                extras: { ...item.extras },
                hormone: hormoneOf(item.ester),
                intervalH,
                lastH,
                ...(priorH !== undefined ? { priorH } : {}),
                sinceH,
                scheduledH,
                ...(planSchedule ? { planSchedule } : {}),
                nextH: scheduledH[0] ?? (next ? next.ms / 3600000 : Math.max(nowH, nextUntimedH)),
            };
        })
        .sort((a, b) => a.nextH - b.nextH);
}
