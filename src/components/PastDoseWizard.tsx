import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useTranslation } from '../contexts/LanguageContext';
import { Route, type DoseEvent } from '../domain/types';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import {
    prepareHistoricalBatch,
    type HistoricalDoseBatch,
    type HistoricalDoseReview,
} from '../records/historicalCommands';
import { LOCALE_MAP } from '../utils/helpers';
import {
    HISTORICAL_DOSE_LIMIT,
    buildHistoricalDosePreview,
    firstHistoricalDoseDay,
    needsHistoricalPatchEnd,
    type HistoricalDose,
    type HistoricalDoseChoices,
    type HistoricalDosePeriod,
    type HistoricalDosePreview,
    type HistoricalDoseRow,
} from '../utils/historicalDoses';
import { isPlanClockTime, localPlanDay, validFirstPlanDay } from '../utils/planOccurrences';
import { formatRecordDecimal, recordDecimalValue } from '../utils/recordDecimal';
import { fill, regimenLabel } from '../utils/regimenText';
import DateTimePicker from './DateTimePicker';
import DoseForm from './DoseForm';

type WriteResult = 'saved' | 'changed' | 'failed';

export interface PastDoseActions {
    review(periods: readonly HistoricalDosePeriod[], choices: HistoricalDoseChoices, at: number): HistoricalDoseReview;
    save(batch: HistoricalDoseBatch): Promise<WriteResult>;
    undo(batch: HistoricalDoseBatch): Promise<WriteResult>;
}

interface PastDoseWizardProps {
    actions: PastDoseActions;
    onCancel: () => void;
    onOpenHistory: () => void;
    onBusyChange: (busy: boolean) => void;
}

interface PeriodDraft {
    id: string;
    medication: DoseEvent | null;
    startsOn: string;
    throughOn: string;
    interval: string;
    clockTimes: string[];
}

type PreviewError = Extract<HistoricalDosePreview, { ok: false }>['reason'];
type ScheduleError = PreviewError | 'interval' | 'clock_required' | 'clock_distinct';
type Notice = 'changed' | 'save_failed' | 'undo_failed' | 'undo_changed' | 'undone';
type Step = 'medication' | 'schedule' | 'review' | 'saved';
type RowAction = 'omit' | 'restore' | 'include' | 'skip_conflict';
type ChoiceAction = { key: string; kind: RowAction | 'removal' };

interface DiscardedChoices {
    scope: string;
    zone: string;
    entries: { row: HistoricalDoseRow; omit: boolean; include: boolean; removal?: number }[];
}

interface ReviewedSelection extends HistoricalDoseReview {
    preview: Extract<HistoricalDosePreview, { ok: true }>;
    periods: HistoricalDosePeriod[];
    choices: HistoricalDoseChoices;
    reviewedAtMs: number;
    discarded?: DiscardedChoices;
}

const PAGE_SIZE = 20;
const MAX_TIMES = 24;
const MAX_INTERVAL = 3650;
const decline = async () => false;
const past = (key: string) => `history.past.${key}`;

function newPeriod(): PeriodDraft {
    return { id: uuidv4(), medication: null, startsOn: '', throughOn: '', interval: '1', clockTimes: [''] };
}

function doseFields({ route, ester, doseMG, extras }: DoseEvent): HistoricalDose {
    return { route, ester, doseMG, extras };
}

function sameDose(a: HistoricalDose, b: HistoricalDose): boolean {
    const extras = Object.entries(a.extras ?? {});
    return (
        a.route === b.route &&
        a.ester === b.ester &&
        a.doseMG === b.doseMG &&
        extras.length === Object.keys(b.extras ?? {}).length &&
        extras.every(([key, value]) => b.extras?.[key as keyof HistoricalDose['extras']] === value)
    );
}

const sameOccurrence = (a: HistoricalDoseRow, b: HistoricalDoseRow) =>
    a.key === b.key && a.timeMs === b.timeMs && sameDose(a.dose, b.dose);

function sameRecordedConflict(a?: DoseEvent, b?: DoseEvent) {
    if (!a || !b) return a === b;
    return a.id === b.id && a.timeH === b.timeH && sameDose(a, b);
}

function proposalsByMinute(rows: readonly HistoricalDoseRow[]) {
    const groups = new Map<string, HistoricalDoseRow[]>();
    for (const row of rows) {
        if (row.status === 'omitted' || row.status === 'future') continue;
        const key = `${row.dose.route}:${row.dose.ester}:${Math.floor(row.timeMs / 60_000)}`;
        const group = groups.get(key);
        if (group) group.push(row);
        else groups.set(key, [row]);
    }
    return groups;
}

function unchangedConflictKeys(previous: HistoricalDoseRow[], current: HistoricalDoseRow[]) {
    const before = proposalsByMinute(previous);
    const unchanged = new Set<string>();
    for (const [minute, group] of proposalsByMinute(current)) {
        const prior = before.get(minute);
        if (prior?.length !== group.length) continue;
        if (
            !group.every(
                (row, i) => sameOccurrence(row, prior[i]) && sameRecordedConflict(row.existing, prior[i].existing),
            )
        )
            continue;
        for (const row of group) unchanged.add(row.key);
    }
    return unchanged;
}

function choicesForUnchangedRows(
    previous: ReviewedSelection | null,
    periods: HistoricalDosePeriod[],
    at: number,
): HistoricalDoseChoices {
    if (!previous) return {};
    const { omitted, allowConflicts, removals } = previous.choices;
    if (!omitted?.size && !allowConflicts?.size && !removals?.size) return {};

    // A row key follows the period and requested clock slot. Dose fields and
    // the resolved instant must still match before a decision can follow it.
    const projected = buildHistoricalDosePreview(periods, [], at);
    if (!projected.ok) return {};
    const previousRows = new Map(previous.preview.rows.map(row => [row.key, row]));
    const matching = new Set<string>();
    for (const row of projected.rows) {
        const before = previousRows.get(row.key);
        if (before && sameOccurrence(before, row)) matching.add(row.key);
    }
    return {
        omitted: omitted && new Set([...omitted].filter(key => matching.has(key))),
        allowConflicts: allowConflicts && new Set([...allowConflicts].filter(key => matching.has(key))),
        removals: removals && new Map([...removals].filter(([key]) => matching.has(key))),
    };
}

function revalidateChoices(
    choices: HistoricalDoseChoices,
    rows: HistoricalDoseRow[],
    at: number,
    previous: ReviewedSelection | null,
): HistoricalDoseChoices {
    // Permission to include an overlap applies to the recorded conflict and
    // competing proposals the user saw when they reviewed the row.
    const unchangedConflicts =
        previous && choices.allowConflicts?.size ? unchangedConflictKeys(previous.preview.rows, rows) : undefined;
    const allowConflicts = new Set<string>();
    const removals = new Map<string, number>();
    for (const { key, status } of rows) {
        if (status === 'conflict' && choices.allowConflicts?.has(key) && unchangedConflicts?.has(key)) {
            allowConflicts.add(key);
        }
        const removal = choices.removals?.get(key);
        if (removal !== undefined && removal <= at && (status === 'ready' || allowConflicts.has(key))) {
            removals.set(key, removal);
        }
    }
    return { omitted: choices.omitted, allowConflicts, removals };
}

const rejectsRemoval = (preview: HistoricalDosePreview) =>
    preview.ok === false && (preview.reason === 'removal' || preview.reason === 'removal_conflict');

function retainValidRemovals(
    choices: HistoricalDoseChoices,
    review: (choices: HistoricalDoseChoices) => HistoricalDoseReview,
) {
    const candidates = [...(choices.removals ?? [])].sort((a, b) => a[1] - b[1]);
    const removals = new Map<string, number>();
    const retained = { ...choices, removals };
    let next = review(retained);

    // The planner pairs removals in time order. Test each earlier group
    // before later ones and split groups only when the planner rejects them.
    const tryGroup = (start: number, end: number): boolean => {
        for (let i = start; i < end; i++) removals.set(...candidates[i]);
        const trial = review(retained);
        if (!rejectsRemoval(trial.preview)) {
            next = trial;
            return trial.preview.ok;
        }
        for (let i = start; i < end; i++) removals.delete(candidates[i][0]);
        if (end - start === 1) return true;
        const middle = Math.floor((start + end) / 2);
        return tryGroup(start, middle) && tryGroup(middle, end);
    };

    if (next.preview.ok && candidates.length > 1) {
        // The entire set already failed validation.
        const middle = Math.floor(candidates.length / 2);
        if (tryGroup(0, middle)) tryGroup(middle, candidates.length);
    }
    return { choices: retained, next };
}

function discardedChoices(
    previous: ReviewedSelection | null,
    retained: HistoricalDoseChoices,
    next: HistoricalDoseReview,
    action?: ChoiceAction,
) {
    if (!previous) return;
    const { omitted, allowConflicts, removals } = previous.choices;
    const detectDiscards = previous.choices !== retained && (omitted?.size || allowConflicts?.size || removals?.size);
    if (!previous.discarded && !detectDiscards) return;

    const currentRows =
        next.preview.ok && previous.zone === next.zone && previous.scope === next.scope
            ? new Map(next.preview.rows.map(row => [row.key, row]))
            : undefined;
    const pending = new Map<string, DiscardedChoices['entries'][number]>();
    if (previous.discarded?.scope === next.scope && previous.discarded.zone === next.zone) {
        for (const entry of previous.discarded.entries) {
            const current = currentRows?.get(entry.row.key);
            if (current && sameOccurrence(entry.row, current)) pending.set(entry.row.key, entry);
        }
    }

    if (detectDiscards) {
        for (const row of previous.preview.rows) {
            const { key } = row;
            const omit = omitted?.has(key) === true && !retained.omitted?.has(key);
            const include = allowConflicts?.has(key) === true && !retained.allowConflicts?.has(key);
            const removal = retained.removals?.has(key) ? undefined : removals?.get(key);
            if (!omit && !include && removal === undefined) continue;

            const earlier = pending.get(key);
            pending.set(key, {
                row,
                omit: omit || earlier?.omit === true,
                include: include || earlier?.include === true,
                removal: removal ?? earlier?.removal,
            });
        }
    }
    const entries: DiscardedChoices['entries'] = [];
    for (const entry of pending.values()) {
        const { key } = entry.row;
        const current = currentRows?.get(key);
        if (!current || !sameOccurrence(entry.row, current)) {
            // Report a newly discarded choice even if its original occurrence was edited or removed.
            entries.push(entry);
            continue;
        }
        if (current.status === 'omitted') continue;

        const kind = action?.key === key ? action.kind : undefined;
        const omit = entry.omit && kind !== 'restore';
        const include = entry.include && current.status !== 'ready' && !retained.allowConflicts?.has(key);
        const removal = kind === 'removal' || retained.removals?.has(key) ? undefined : entry.removal;
        if (omit || include || removal !== undefined) entries.push({ row: entry.row, omit, include, removal });
    }
    if (entries.length) return { scope: previous.scope, zone: previous.zone, entries };
}

const visibleTimes = (draft: PeriodDraft, everyDays: number) =>
    everyDays > 1 ? draft.clockTimes.slice(0, 1) : draft.clockTimes;

function readPeriod(draft: PeriodDraft, today: string, locale: string): HistoricalDosePeriod | ScheduleError {
    const { id, medication, startsOn, throughOn } = draft;
    if (!medication) return 'dose';
    if (
        !validFirstPlanDay(startsOn, firstHistoricalDoseDay()) ||
        !validFirstPlanDay(throughOn, startsOn) ||
        throughOn > today
    )
        return 'dates';
    const everyDays = recordDecimalValue(draft.interval, locale);
    if (everyDays < 1 || everyDays > MAX_INTERVAL || !Number.isInteger(everyDays * 2)) return 'interval';
    const clockTimes = visibleTimes(draft, everyDays);
    if (!clockTimes.every(isPlanClockTime)) return 'clock_required';
    if (new Set(clockTimes).size !== clockTimes.length) return 'clock_distinct';
    return { id, startsOn, throughOn, everyDays, clockTimes, dose: doseFields(medication) };
}

const sameSource = (a: HistoricalDoseReview, b: HistoricalDoseReview) =>
    a.scope === b.scope && a.binding === b.binding && a.zone === b.zone;

function errorText(error: ScheduleError, t: (key: string) => string, locale: string) {
    if (error === 'clock_required' || error === 'clock_distinct') return t(`plan.${error}`);
    if (error === 'limit') return fill(t(past('error_limit')), { count: HISTORICAL_DOSE_LIMIT.toLocaleString(locale) });
    if (error === 'interval') return fill(t(past('error_interval')), { max: MAX_INTERVAL.toLocaleString(locale) });
    return t(past(`error_${error}`));
}

interface PeriodFieldsProps {
    draft: PeriodDraft;
    today: string;
    locale: string;
    error: ScheduleError | null;
    errorId: string;
    onChange: (patch: Partial<PeriodDraft>) => void;
}

function PeriodFields({ draft, today, locale, error, errorId, onChange }: PeriodFieldsProps) {
    const { t } = useTranslation();
    const id = useId();
    const interval = recordDecimalValue(draft.interval, locale);
    const times = visibleTimes(draft, interval);
    const firstDay = firstHistoricalDoseDay();
    const timeError = error === 'clock_required' || error === 'clock_distinct' || error === 'schedule';
    const validationProps = (hasError: boolean, hintId?: string) => ({
        'aria-invalid': hasError || undefined,
        'aria-describedby': [hintId, hasError ? errorId : undefined].filter(Boolean).join(' ') || undefined,
    });
    const timeToFocus = useRef<number | null>(null);
    const timeInputs = useRef<Array<HTMLInputElement | null>>([]);
    useLayoutEffect(() => {
        if (timeToFocus.current === null) return;
        timeInputs.current[timeToFocus.current]?.focus();
        timeToFocus.current = null;
    }, [times.length]);

    return (
        <>
            <div className="space-y-2">
                <p id={`${id}-inclusive`} className="field-hint">
                    {t(past('inclusive'))}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block min-w-0">
                        <span className="field-label">{t(past('start'))}</span>
                        <input
                            type="date"
                            className="input-base min-w-0 text-base"
                            data-testid="past-dose-start"
                            min={firstDay}
                            max={today}
                            required
                            value={draft.startsOn}
                            {...validationProps(error === 'dates', `${id}-inclusive`)}
                            onChange={event => onChange({ startsOn: event.currentTarget.value })}
                        />
                    </label>
                    <label className="block min-w-0">
                        <span className="field-label">{t(past('end'))}</span>
                        <input
                            type="date"
                            className="input-base min-w-0 text-base"
                            data-testid="past-dose-end"
                            min={draft.startsOn || firstDay}
                            max={today}
                            required
                            value={draft.throughOn}
                            {...validationProps(error === 'dates', `${id}-inclusive`)}
                            onChange={event => onChange({ throughOn: event.currentTarget.value })}
                        />
                    </label>
                </div>
            </div>
            <label className="block">
                <span className="field-label">{t(past('interval'))}</span>
                <input
                    type="text"
                    inputMode="decimal"
                    className="input-base text-base"
                    data-testid="past-dose-interval"
                    required
                    value={draft.interval}
                    {...validationProps(error === 'interval', `${id}-interval-hint`)}
                    onChange={event => onChange({ interval: event.currentTarget.value })}
                />
                <span id={`${id}-interval-hint`} className="field-hint block">
                    {fill(t(past('interval_hint')), { example: formatRecordDecimal(3.5, locale) })}
                </span>
            </label>
            <fieldset className="min-w-0 space-y-3">
                <legend className="field-label">{t(past('times'))}</legend>
                {times.map((time, index) => {
                    const number = index + 1;
                    return (
                        <div key={index} className="flex flex-wrap items-end gap-2">
                            <label className="block min-w-0 flex-1">
                                <span className="field-label">{fill(t('plan.clock_slot'), { number })}</span>
                                <input
                                    type="time"
                                    ref={node => {
                                        timeInputs.current[index] = node;
                                    }}
                                    className="input-base min-w-0 text-base tabular-nums"
                                    data-testid="past-dose-time"
                                    required
                                    value={time}
                                    {...validationProps(timeError)}
                                    onChange={event => {
                                        const clockTimes = [...draft.clockTimes];
                                        clockTimes[index] = event.currentTarget.value;
                                        onChange({ clockTimes });
                                    }}
                                />
                            </label>
                            {index > 0 && (
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    aria-label={fill(t(past('remove_time')), { number })}
                                    onClick={() => {
                                        timeToFocus.current = index - 1;
                                        onChange({ clockTimes: draft.clockTimes.filter((_, i) => i !== index) });
                                    }}
                                >
                                    {t('hrt.remove')}
                                </button>
                            )}
                        </div>
                    );
                })}
                {interval === 1 && times.length < MAX_TIMES && (
                    <button
                        type="button"
                        className="btn-secondary"
                        data-testid="past-dose-add-time"
                        onClick={() => {
                            timeToFocus.current = times.length;
                            onChange({ clockTimes: [...times, ''] });
                        }}
                    >
                        {t(past('add_time'))}
                    </button>
                )}
                {interval > 1 && !Number.isInteger(interval) && (
                    <p className="field-hint">{t('plan.clock_alternating')}</p>
                )}
            </fieldset>
        </>
    );
}

type ChoiceResult = 'applied' | 'changed' | PreviewError;

function RemovalEditor({
    row,
    reviewedAtMs,
    onClose,
    onApply,
    locale,
}: {
    row: HistoricalDoseRow;
    reviewedAtMs: number;
    onClose: () => void;
    onApply: (timeMs: number) => ChoiceResult;
    locale: string;
}) {
    const { t } = useTranslation();
    const [date, setDate] = useState(() => new Date(row.removalTimeMs ?? row.timeMs));
    const [error, setError] = useState<PreviewError | null>(null);
    const heading = useRef<HTMLParagraphElement>(null);
    const id = useId();
    useLayoutEffect(() => heading.current?.focus(), []);
    return (
        <div className="inline-prompt block" aria-labelledby={id} role="group" data-testid="past-dose-removal-picker">
            <p id={id} className="inline-prompt-title mb-3" tabIndex={-1} ref={heading}>
                {t(past('removal'))}
            </p>
            <DateTimePicker
                isOpen
                inline
                onClose={onClose}
                onConfirm={value => {
                    setDate(value);
                    setError(null);
                }}
                initialDate={date}
                maxYear={new Date(reviewedAtMs).getFullYear()}
            />
            {error && (
                <p className="field-hint is-error" role="alert">
                    {errorText(error, t, locale)}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>
                    {t('btn.cancel')}
                </button>
                <button
                    type="button"
                    className="btn-primary"
                    data-testid="past-dose-apply-removal"
                    onClick={() => {
                        const ms = date.getTime();
                        const result = ms <= row.timeMs || ms > reviewedAtMs ? 'removal' : onApply(ms);
                        if (result === 'applied' || result === 'changed') onClose();
                        else setError(result);
                    }}
                >
                    {t('btn.ok')}
                </button>
            </div>
        </div>
    );
}

function ReviewRow({
    row,
    reviewedAtMs,
    status,
    formatInstant,
    formatWallTime,
    locale,
    locked,
    removalOpen,
    onOpenRemoval,
    onAction,
    onRemoval,
}: {
    row: HistoricalDoseRow;
    reviewedAtMs: number;
    status: HistoricalDoseRow['status'] | 'included';
    formatInstant: (ms: number) => string;
    formatWallTime: (slot: string) => string;
    locale: string;
    locked: boolean;
    removalOpen: boolean;
    onOpenRemoval: (open: boolean) => void;
    onAction: (action: RowAction) => void;
    onRemoval: (ms: number | undefined) => ChoiceResult;
}) {
    const { t } = useTranslation();
    const id = useId();
    const removalTrigger = useRef<HTMLButtonElement>(null);
    const action = { ready: 'omit', omitted: 'restore', conflict: 'include', included: 'skip_conflict' } as const;
    const rowAction = status === 'duplicate' || status === 'future' ? null : action[status];
    const removal = row.removalTimeMs;
    const canSetRemoval = row.status === 'ready' && row.dose.route === Route.patchApply;
    const closeRemoval = () => {
        onOpenRemoval(false);
        removalTrigger.current?.focus();
    };
    return (
        <li className="space-y-2 px-3 py-3" data-testid="past-dose-row" data-status={status} data-slot={row.slot}>
            <div id={id} className="space-y-0.5">
                <p className="font-medium text-body tabular-nums">
                    <time dateTime={new Date(row.timeMs).toISOString()}>{formatInstant(row.timeMs)}</time>
                </p>
                <p className="text-sm text-body">{regimenLabel(row.dose, t)}</p>
            </div>
            {status !== 'ready' && <p className="text-sm font-medium text-body">{t(past(status))}</p>}
            {status === 'duplicate' && <p className="field-hint">{t(past('duplicate_detail'))}</p>}
            {status === 'conflict' && <p className="field-hint">{t(past('conflict_detail'))}</p>}
            {(status === 'conflict' || status === 'included') && row.existing && (
                <p className="field-hint">
                    {fill(t(past('existing')), {
                        time: formatInstant(Math.round(row.existing.timeH * 3_600_000)),
                        dose: regimenLabel(row.existing, t),
                    })}
                </p>
            )}
            {row.adjusted && (
                <p className="field-hint" data-testid="past-dose-adjusted">
                    {fill(t(past('adjusted_detail')), { time: formatWallTime(row.slot) })}
                </p>
            )}
            {removal !== undefined && (
                <p className="field-hint" data-testid="past-dose-known-removal">
                    {fill(t(past('removal_detail')), { time: formatInstant(removal) })}
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                {rowAction && (
                    <button
                        type="button"
                        className="btn-secondary"
                        data-testid={`past-dose-${rowAction}`}
                        aria-describedby={id}
                        disabled={locked}
                        onClick={() => {
                            if (removalOpen) onOpenRemoval(false);
                            onAction(rowAction);
                        }}
                    >
                        {t(past(rowAction))}
                    </button>
                )}
                {canSetRemoval && (
                    <button
                        type="button"
                        className="btn-secondary"
                        data-testid="past-dose-set-removal"
                        aria-expanded={removalOpen}
                        aria-describedby={id}
                        disabled={locked}
                        ref={removalTrigger}
                        onClick={() => onOpenRemoval(!removalOpen)}
                    >
                        {t(past(removal === undefined ? 'set_removal' : 'edit_removal'))}
                    </button>
                )}
                {removal !== undefined && (
                    <button
                        type="button"
                        className="btn-secondary"
                        disabled={locked}
                        data-testid="past-dose-clear-removal"
                        aria-describedby={id}
                        onClick={() => {
                            closeRemoval();
                            onRemoval(undefined);
                        }}
                    >
                        {t(past('clear_removal'))}
                    </button>
                )}
            </div>
            {removalOpen && !locked && (
                <RemovalEditor
                    row={row}
                    reviewedAtMs={reviewedAtMs}
                    locale={locale}
                    onApply={onRemoval}
                    onClose={closeRemoval}
                />
            )}
        </li>
    );
}

function DiscardedChoiceNotice({ discarded, locale }: { discarded: DiscardedChoices; locale: string }) {
    const { t } = useTranslation();
    const instant = useMemo(
        () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: discarded.zone }),
        [locale, discarded.zone],
    );
    return (
        <div className="space-y-2" data-testid="past-dose-discarded-choices">
            <p className="field-hint is-error" role="alert">
                {t(past('choices_review_changed'))}
            </p>
            <ul className="glass-lens divide-y divide-[var(--border)]">
                {discarded.entries.map(({ row, omit, include, removal }) => (
                    <li key={row.key} className="px-3 py-2 text-sm text-body">
                        <time dateTime={new Date(row.timeMs).toISOString()}>{instant.format(row.timeMs)}</time>
                        <p>{regimenLabel(row.dose, t)}</p>
                        {omit && <p className="field-hint">{t(past('omit'))}</p>}
                        {include && <p className="field-hint">{t(past('include'))}</p>}
                        {removal !== undefined && (
                            <p className="field-hint">
                                {fill(t(past('removal_detail')), { time: instant.format(removal) })}
                            </p>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

function ReviewDetails({
    selection,
    locale,
    locked,
    onChoices,
}: {
    selection: ReviewedSelection;
    locale: string;
    locked: boolean;
    onChoices: (choices: HistoricalDoseChoices, action: ChoiceAction) => ChoiceResult;
}) {
    const { t } = useTranslation();
    const {
        preview: { rows },
        zone,
        periods,
        choices,
    } = selection;
    const [expanded, setExpanded] = useState(false);
    const [page, setPage] = useState(0);
    const [removalKey, setRemovalKey] = useState<string | null>(null);
    const [choiceError, setChoiceError] = useState<PreviewError | null>(null);
    const listHeading = useRef<HTMLHeadingElement>(null);
    const scrollOnPageChange = useRef(false);
    const id = useId();
    const instant = useMemo(
        () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }),
        [locale, zone],
    );
    const wall = useMemo(
        () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
        [locale],
    );
    const day = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }), [locale]);
    const summary = useMemo(() => {
        const counts = {
            ready: 0,
            conflict: 0,
            duplicate: 0,
            omitted: 0,
            future: 0,
            adjusted: 0,
            removals: 0,
            included: 0,
        };
        let first: HistoricalDoseRow | undefined;
        let last: HistoricalDoseRow | undefined;
        for (const row of rows) {
            counts[row.status]++;
            if (row.adjusted) counts.adjusted++;
            if (row.status !== 'ready') continue;
            first ??= row;
            last = row;
            if (row.removalTimeMs !== undefined) counts.removals++;
            if (choices.allowConflicts?.has(row.key)) counts.included++;
        }
        return { counts, first: first ?? rows[0], last: last ?? rows[rows.length - 1] };
    }, [rows, choices.allowConflicts]);
    const total = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const index = Math.min(page, total - 1);

    useLayoutEffect(() => {
        if (!scrollOnPageChange.current) return;
        listHeading.current?.focus();
        scrollOnPageChange.current = false;
    }, [index]);

    const goToPage = (next: number) => {
        scrollOnPageChange.current = true;
        setRemovalKey(null);
        setChoiceError(null);
        setPage(next);
    };

    const changeRow = (key: string, action: RowAction) => {
        const omitted = new Set(choices.omitted);
        const allowConflicts = new Set(choices.allowConflicts);
        const removals = new Map(choices.removals);
        if (action === 'omit' || action === 'skip_conflict') {
            omitted.add(key);
            allowConflicts.delete(key);
            removals.delete(key);
        } else if (action === 'restore') {
            omitted.delete(key);
        } else {
            allowConflicts.add(key);
        }
        const outcome = onChoices({ omitted, allowConflicts, removals }, { key, kind: action });
        setChoiceError(outcome === 'applied' || outcome === 'changed' ? null : outcome);
    };

    const showBoundary = (label: string, row: HistoricalDoseRow) => (
        <div>
            <dt className="text-xs text-muted">{t(past(label))}</dt>
            <dd className="text-sm text-body">
                <time dateTime={new Date(row.timeMs).toISOString()}>{instant.format(row.timeMs)}</time>
                <span className="block">{regimenLabel(row.dose, t)}</span>
            </dd>
        </div>
    );

    return (
        <div className="space-y-4">
            {selection.discarded && <DiscardedChoiceNotice discarded={selection.discarded} locale={locale} />}
            <p className="field-hint">{fill(t(past('zone')), { zone })}</p>
            <ul className="glass-lens divide-y divide-[var(--border)]">
                {periods.map((period, i) => (
                    <li key={period.id} className="px-3 py-2 text-sm text-body" data-testid="past-dose-reviewed-period">
                        <p className="font-medium">{fill(t(past('period')), { number: i + 1 })}</p>
                        <p>{regimenLabel(period.dose, t)}</p>
                        <p className="text-muted tabular-nums">
                            {fill(t(past('period_range')), {
                                start: day.format(new Date(`${period.startsOn}T00:00:00Z`)),
                                end: day.format(new Date(`${period.throughOn}T00:00:00Z`)),
                            })}
                        </p>
                    </li>
                ))}
            </ul>
            <dl className="space-y-2 tabular-nums">
                <div className="flex justify-between gap-3 text-body">
                    <dt className="font-semibold">{t(past('ready'))}</dt>
                    <dd data-testid="past-dose-count" aria-live="polite">
                        {summary.counts.ready.toLocaleString(locale)}
                    </dd>
                </div>
                {(['removals', 'duplicate', 'conflict', 'included', 'omitted', 'future', 'adjusted'] as const).map(
                    status =>
                        summary.counts[status] > 0 && (
                            <div key={status} className="flex justify-between gap-3 text-sm text-body">
                                <dt>{t(past(status))}</dt>
                                <dd data-testid={`past-dose-count-${status}`}>
                                    {summary.counts[status].toLocaleString(locale)}
                                </dd>
                            </div>
                        ),
                )}
                {summary.first && showBoundary('first', summary.first)}
                {summary.last && summary.last !== summary.first && showBoundary('last', summary.last)}
            </dl>
            {summary.counts.ready === 0 && <p className="field-hint">{t(past('empty'))}</p>}
            <button
                type="button"
                className="btn-secondary"
                data-testid="past-dose-occurrences"
                aria-controls={id}
                aria-expanded={expanded}
                onClick={() => {
                    setExpanded(!expanded);
                    setRemovalKey(null);
                }}
            >
                {t(past('occurrences'))}
            </button>
            <div id={id} hidden={!expanded} className="space-y-3">
                {expanded && (
                    <>
                        <h4 ref={listHeading} tabIndex={-1} className="text-sm font-medium text-body">
                            {fill(t(past('page')), { page: index + 1, total })}
                        </h4>
                        {choiceError && (
                            <p role="alert" className="field-hint is-error">
                                {errorText(choiceError, t, locale)}
                            </p>
                        )}
                        <ol start={index * PAGE_SIZE + 1} className="glass-lens divide-y divide-[var(--border)]">
                            {rows.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE).map(row => (
                                <ReviewRow
                                    key={row.key}
                                    row={row}
                                    reviewedAtMs={selection.reviewedAtMs}
                                    status={
                                        row.status === 'ready' && choices.allowConflicts?.has(row.key)
                                            ? 'included'
                                            : row.status
                                    }
                                    locale={locale}
                                    formatInstant={instant.format}
                                    formatWallTime={slot => wall.format(new Date(`${slot}:00Z`))}
                                    locked={locked}
                                    removalOpen={removalKey === row.key}
                                    onOpenRemoval={open => setRemovalKey(open ? row.key : null)}
                                    onAction={action => changeRow(row.key, action)}
                                    onRemoval={ms => {
                                        const removals = new Map(choices.removals);
                                        if (ms === undefined) removals.delete(row.key);
                                        else removals.set(row.key, ms);
                                        return onChoices({ ...choices, removals }, { key: row.key, kind: 'removal' });
                                    }}
                                />
                            ))}
                        </ol>
                        {total > 1 && (
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    disabled={index === 0}
                                    onClick={() => goToPage(index - 1)}
                                    data-testid="past-dose-prev-page"
                                >
                                    {t(past('prev_page'))}
                                </button>
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    disabled={index === total - 1}
                                    onClick={() => goToPage(index + 1)}
                                    data-testid="past-dose-next-page"
                                >
                                    {t(past('next_page'))}
                                </button>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

export default function PastDoseWizard({ actions, onCancel, onOpenHistory, onBusyChange }: PastDoseWizardProps) {
    const { t, lang } = useTranslation();
    const locale = LOCALE_MAP[lang] ?? 'en-US';
    const [step, setStep] = useState<Step>('medication');
    const [drafts, setDrafts] = useState<PeriodDraft[]>(() => [newPeriod()]);
    const [active, setActive] = useState(0);
    const [today, setToday] = useState(() => localPlanDay(Date.now()));
    const [scheduleError, setScheduleError] = useState<ScheduleError | null>(null);
    const [selection, setSelection] = useState<ReviewedSelection | null>(null);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [saved, setSaved] = useState<HistoricalDoseBatch | null>(null);
    const [operation, setOperation] = useState<'saving' | 'undoing' | null>(null);
    const busy = useRef(false);
    const prepared = useRef<{ selection: ReviewedSelection; batch: HistoricalDoseBatch } | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const errorRef = useRef<HTMLParagraphElement>(null);
    const id = useId();
    const draft = drafts[active];
    const undone = notice === 'undone';

    useLayoutEffect(() => {
        heading.current?.focus();
    }, [step, active, undone]);
    useLayoutEffect(() => {
        errorRef.current?.focus();
    }, [scheduleError, active]);

    const resetSaveAttempt = () => {
        setNotice(null);
        prepared.current = null;
    };

    const changeDraft = (patch: Partial<PeriodDraft>) => {
        setDrafts(previous => previous.map((period, index) => (index === active ? { ...period, ...patch } : period)));
        setScheduleError(null);
        resetSaveAttempt();
    };

    const back = () => {
        if (busy.current) return;
        setScheduleError(null);
        if (step === 'review') setStep('schedule');
        else if (step === 'schedule') setStep('medication');
        else if (step === 'medication' && active > 0) {
            // Only a newly added period with no confirmed medication can be dropped.
            if (!draft.medication && active === drafts.length - 1) setDrafts(drafts.slice(0, -1));
            setActive(active - 1);
            setStep('schedule');
        } else onCancel();
    };
    // Quick Log dispatches browser Back and Escape to input owners in its
    // modal scope. A picker opened later at the same rank dismisses first.
    useNativeBackOwner(back, true, BACK_PRIORITY.input);

    const addPeriod = () => {
        const period = readPeriod(draft, localPlanDay(Date.now()), locale);
        if (typeof period === 'string') {
            setScheduleError(period);
            return;
        }
        setDrafts([...drafts, newPeriod()]);
        setActive(drafts.length);
        setStep('medication');
        resetSaveAttempt();
    };

    const review = () => {
        if (busy.current) return;
        if (selection && notice === 'save_failed') {
            // Going Back and returning without edits also preserves a batch
            // whose save acknowledgement might have been lost.
            setStep('review');
            return;
        }
        const at = Date.now();
        const today = localPlanDay(at);
        const periods: HistoricalDosePeriod[] = [];
        const showError = (reason: ScheduleError, index: number) => {
            setActive(index);
            setScheduleError(reason);
            setStep('schedule');
        };
        for (const [index, input] of drafts.entries()) {
            const period = readPeriod(input, today, locale);
            if (typeof period === 'string') {
                showError(period, index);
                return;
            }
            periods.push(period);
        }
        let choices = choicesForUnchangedRows(selection, periods, at);
        let next = actions.review(periods, { omitted: choices.omitted }, at);
        if (selection && (selection.zone !== next.zone || selection.scope !== next.scope)) {
            if (choices.omitted?.size) next = actions.review(periods, {}, at);
            choices = {};
        } else if (selection && next.preview.ok && (choices.allowConflicts?.size || choices.removals?.size)) {
            choices = revalidateChoices(choices, next.preview.rows, at, sameSource(selection, next) ? selection : null);
            if (choices.allowConflicts?.size || choices.removals?.size) next = actions.review(periods, choices, at);
            if (rejectsRemoval(next.preview)) {
                ({ choices, next } = retainValidRemovals(choices, retained => actions.review(periods, retained, at)));
            }
        }
        const { preview } = next;
        if (preview.ok === false) {
            const index = periods.findIndex(period => period.id === preview.periodId);
            showError(preview.reason, index < 0 ? active : index);
            return;
        }
        const discarded = discardedChoices(selection, choices, next);
        setSelection({ ...next, preview, periods, choices, reviewedAtMs: at, discarded });
        setScheduleError(null);
        resetSaveAttempt();
        setStep('review');
    };

    const updateChoices = (requested: HistoricalDoseChoices, action: ChoiceAction): ChoiceResult => {
        if (busy.current || notice === 'changed' || notice === 'save_failed' || !selection) return 'changed';
        const { periods, reviewedAtMs } = selection;
        const reviewChoices = (choices: HistoricalDoseChoices) => actions.review(periods, choices, reviewedAtMs);
        let choices = requested;
        const omissionsChanged = action.kind !== 'include' && action.kind !== 'removal';
        const recheck = omissionsChanged && (choices.allowConflicts?.size || choices.removals?.size);
        let next = reviewChoices(recheck ? { omitted: choices.omitted } : choices);
        if (recheck && sameSource(selection, next) && next.preview.ok) {
            // Omitting or restoring a proposal can move a recorded match to another row.
            choices = revalidateChoices(choices, next.preview.rows, reviewedAtMs, selection);
            if (choices.allowConflicts?.size || choices.removals?.size) next = reviewChoices(choices);
            if (rejectsRemoval(next.preview)) ({ choices, next } = retainValidRemovals(choices, reviewChoices));
        }
        if (!sameSource(selection, next)) {
            setNotice('changed');
            return 'changed';
        }
        if (next.preview.ok === false) return next.preview.reason;
        const discarded = discardedChoices({ ...selection, choices: requested }, choices, next, action);
        setSelection({ ...selection, ...next, preview: next.preview, choices, discarded });
        setNotice(null);
        return 'applied';
    };

    const write = async (
        kind: 'saving' | 'undoing',
        run: () => Promise<WriteResult>,
        settle: (result: WriteResult) => void,
    ) => {
        if (busy.current) return;
        busy.current = true;
        setOperation(kind);
        onBusyChange(true);
        try {
            const result = await run().catch(() => 'failed' as const);
            settle(result);
        } finally {
            busy.current = false;
            setOperation(null);
            onBusyChange(false);
        }
    };

    const needsPatchEnd = selection?.preview.rows.some(needsHistoricalPatchEnd);
    const reassignsPatchRemoval = selection?.preview.reassignsPatchRemoval;
    const canSave =
        !needsPatchEnd && !reassignsPatchRemoval && selection?.preview.rows.some(row => row.status === 'ready');
    const save = () => {
        if (busy.current || !selection || notice === 'changed' || !canSave) return;
        void write(
            'saving',
            async () => {
                if (prepared.current?.selection !== selection) {
                    prepared.current = { selection, batch: prepareHistoricalBatch(selection, uuidv4, Date.now()) };
                }
                return actions.save(prepared.current.batch);
            },
            result => {
                if (result === 'saved' && prepared.current) {
                    setSaved(prepared.current.batch);
                    setNotice(null);
                    setStep('saved');
                } else {
                    setNotice(result === 'changed' ? 'changed' : 'save_failed');
                }
            },
        );
    };

    const undo = () => {
        if (!saved || undone || notice === 'undo_changed') return;
        void write(
            'undoing',
            async () => actions.undo(saved),
            result => {
                setNotice(result === 'saved' ? 'undone' : result === 'changed' ? 'undo_changed' : 'undo_failed');
            },
        );
    };

    const errorId = `${id}-error`;
    return (
        <section aria-labelledby={id} className="space-y-4" data-testid="past-dose-wizard" data-step={step}>
            <h3 id={id} ref={heading} tabIndex={-1} className="group-heading">
                {t(past(undone ? 'undone' : step))}
            </h3>
            {step === 'medication' && drafts.length > 1 && (
                <p className="field-hint">{fill(t(past('period')), { number: active + 1 })}</p>
            )}
            {step === 'medication' && (
                <DoseForm
                    key={draft.id}
                    historyMedication
                    isInline
                    hideHeader
                    eventToEdit={draft.medication}
                    onSave={async event => {
                        if (!draft.medication || !sameDose(draft.medication, event)) {
                            changeDraft({ medication: event });
                        }
                        setStep('schedule');
                        return true;
                    }}
                    onCancel={back}
                    onDelete={decline}
                    templates={[]}
                    onSaveTemplate={decline}
                    onDeleteTemplate={decline}
                />
            )}
            {step === 'schedule' && (
                <form
                    className="space-y-4"
                    noValidate
                    onFocus={() => setToday(localPlanDay(Date.now()))}
                    onSubmit={event => {
                        event.preventDefault();
                        review();
                    }}
                >
                    {drafts.length > 1 && (
                        <div className="flex flex-wrap gap-2">
                            {drafts.map((period, index) => (
                                <button
                                    key={period.id}
                                    type="button"
                                    className={index === active ? 'btn-primary' : 'btn-secondary'}
                                    data-testid="past-dose-period"
                                    aria-pressed={index === active}
                                    onClick={() => {
                                        setActive(index);
                                        setScheduleError(null);
                                    }}
                                >
                                    {fill(t(past('period')), { number: index + 1 })}
                                </button>
                            ))}
                        </div>
                    )}
                    {draft.medication && (
                        <p className="text-sm font-medium text-body">{regimenLabel(draft.medication, t)}</p>
                    )}
                    <p className="field-hint">
                        {fill(t(past('zone')), { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
                    </p>
                    <PeriodFields
                        key={draft.id}
                        draft={draft}
                        today={today}
                        locale={locale}
                        error={scheduleError}
                        errorId={errorId}
                        onChange={changeDraft}
                    />
                    {scheduleError && (
                        <p id={errorId} ref={errorRef} tabIndex={-1} className="field-hint is-error" role="alert">
                            {errorText(scheduleError, t, locale)}
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className="btn-secondary"
                            data-testid="past-dose-add-period"
                            onClick={addPeriod}
                        >
                            {t(past('add_period'))}
                        </button>
                        {drafts.length > 1 && (
                            <button
                                type="button"
                                className="btn-secondary"
                                data-testid="past-dose-remove-period"
                                onClick={() => {
                                    setDrafts(drafts.filter((_, index) => index !== active));
                                    setActive(Math.max(0, active - 1));
                                    setScheduleError(null);
                                    resetSaveAttempt();
                                    heading.current?.focus();
                                }}
                            >
                                {t(past('remove_period'))}
                            </button>
                        )}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                        <button type="button" className="btn-secondary" data-testid="past-dose-back" onClick={back}>
                            {t('nav.back')}
                        </button>
                        <button type="submit" className="btn-primary" data-testid="past-dose-review">
                            {t(past('review_button'))}
                        </button>
                    </div>
                </form>
            )}
            {step === 'review' && selection && (
                <>
                    <ReviewDetails
                        selection={selection}
                        locale={locale}
                        locked={operation !== null || notice === 'changed' || notice === 'save_failed'}
                        onChoices={updateChoices}
                    />
                    {needsPatchEnd && (
                        <p className="field-hint is-error" role="alert">
                            {t(past('patch_end_required'))}
                        </p>
                    )}
                    {reassignsPatchRemoval && (
                        <p className="field-hint is-error" role="alert">
                            {t(past('patch_reassignment'))}
                        </p>
                    )}
                    {notice && (
                        <p className="field-hint is-error" role="alert" data-testid="past-dose-notice">
                            {t(past(notice))}
                        </p>
                    )}
                    <div className="flex flex-wrap justify-between gap-2">
                        <button
                            type="button"
                            className="btn-secondary"
                            data-testid="past-dose-back"
                            disabled={operation !== null}
                            onClick={back}
                        >
                            {t('nav.back')}
                        </button>
                        <button
                            type="button"
                            className="btn-primary aria-disabled:opacity-60"
                            data-testid={notice === 'changed' ? 'past-dose-refresh' : 'past-dose-save'}
                            aria-disabled={operation !== null || (notice !== 'changed' && !canSave)}
                            onClick={notice === 'changed' ? review : save}
                        >
                            {t(
                                past(
                                    operation === 'saving'
                                        ? 'saving'
                                        : notice === 'changed'
                                          ? 'refresh'
                                          : notice === 'save_failed'
                                            ? 'retry'
                                            : 'save',
                                ),
                            )}
                        </button>
                    </div>
                </>
            )}
            {step === 'saved' && (
                <>
                    {!undone && (
                        <p className="text-sm text-muted">
                            {fill(t(past('saved_hint')), { label: t(past('reconstructed')) })}
                        </p>
                    )}
                    {notice && !undone && (
                        <p className="field-hint is-error" role="alert" data-testid="past-dose-notice">
                            {t(past(notice))}
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {!undone && (
                            <button
                                type="button"
                                className="btn-secondary aria-disabled:opacity-60"
                                data-testid="past-dose-undo"
                                aria-disabled={operation !== null || notice === 'undo_changed'}
                                onClick={undo}
                            >
                                {operation === 'undoing' ? t(past('undoing')) : t('plan.undo')}
                            </button>
                        )}
                        <button
                            type="button"
                            className="btn-primary"
                            data-testid="past-dose-view-history"
                            disabled={operation !== null}
                            onClick={() => {
                                if (!busy.current) onOpenHistory();
                            }}
                        >
                            {t(past('view_history'))}
                        </button>
                    </div>
                </>
            )}
            <p role="status" className="sr-only">
                {operation ? t(past(operation)) : ''}
            </p>
        </section>
    );
}
