import React from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { parseFrequency, type PlanDraft } from '../utils/plan';
import { fill } from '../utils/regimenText';
import {
    canChooseFirstPlanDay,
    followingPlanDay,
    isPlanClockTime,
    localPlanDay,
    planClockCount,
    validFirstPlanDay,
    type PlanScheduleRevision,
} from '../utils/planOccurrences';
import Switch from './Switch';

interface PlanClockFieldsProps {
    draft: PlanDraft;
    onChange: (patch: Partial<PlanDraft>) => void;
    schedule?: PlanScheduleRevision[];
    today?: string;
}

export default function PlanClockFields({ draft, onChange, schedule, today }: PlanClockFieldsProps) {
    const { t } = useTranslation();
    const id = React.useId();
    const [openedDay] = React.useState(() => localPlanDay(Date.now()));
    const rhythm = parseFrequency(draft.freq);
    if (!rhythm) return null;
    const count = planClockCount(rhythm);
    if (!count) return null;
    const day = today ?? openedDay;
    const minDay = schedule ? followingPlanDay(day) : day;
    const chooseFirstDay = canChooseFirstPlanDay(rhythm, schedule, day);
    const latest = schedule?.[schedule.length - 1];
    const defaultDay =
        latest?.clockTimes.length && latest.everyDays === rhythm.everyDays && validFirstPlanDay(latest.firstDay, minDay)
            ? latest.firstDay
            : minDay;
    const firstDay = draft.firstDay ?? defaultDay;
    const invalidFirstDay = chooseFirstDay && !validFirstPlanDay(firstDay, minDay);
    const times = draft.clockTimes;
    const filled = times?.filter(isPlanClockTime) ?? [];
    const missing = !!times && filled.length < count;
    const duplicates = new Set(filled).size < filled.length;
    return (
        <fieldset className="space-y-3 border-t-(length:--hairline) border-[var(--border)] pt-3">
            <div className="flex items-center justify-between gap-4">
                <label htmlFor={id} className="text-sm text-body">
                    {t('plan.clock_enable')}
                    <span id={`${id}-hint`} className="mt-0.5 block text-xs text-muted">
                        {t('plan.clock_hint')}
                    </span>
                </label>
                <Switch
                    id={id}
                    checked={!!times}
                    onChange={checked =>
                        onChange({ clockTimes: checked ? Array.from({ length: count }, () => '') : undefined })
                    }
                    label={t('plan.clock_enable')}
                    describedBy={`${id}-hint`}
                />
            </div>
            {times && (
                <div className="grid grid-cols-2 gap-3">
                    {chooseFirstDay && (
                        <div className="col-span-2 min-w-0">
                            <label className="block">
                                <span className="field-label">{t('plan.clock_first_day')}</span>
                                <input
                                    type="date"
                                    min={minDay}
                                    value={firstDay}
                                    className="input-base min-w-0"
                                    style={{ fontSize: 16 }}
                                    aria-invalid={invalidFirstDay || undefined}
                                    aria-describedby={invalidFirstDay ? `${id}-date-error` : undefined}
                                    onChange={event => onChange({ firstDay: event.currentTarget.value })}
                                />
                            </label>
                            {invalidFirstDay && (
                                <p id={`${id}-date-error`} className="field-hint is-error" role="status">
                                    {t('plan.clock_date_required')}
                                </p>
                            )}
                        </div>
                    )}
                    {Array.from({ length: count }, (_, index) => (
                        <label key={index} className="block min-w-0">
                            <span className="field-label">{fill(t('plan.clock_slot'), { number: index + 1 })}</span>
                            <input
                                type="time"
                                value={times[index] ?? ''}
                                className="input-base min-w-0 tabular-nums"
                                style={{ fontSize: 16 }}
                                aria-invalid={
                                    !isPlanClockTime(times[index]) ||
                                    filled.filter(time => time === times[index]).length > 1 ||
                                    undefined
                                }
                                aria-describedby={missing || duplicates ? `${id}-time-error` : undefined}
                                onChange={event => {
                                    const next = [...times];
                                    next[index] = event.currentTarget.value;
                                    onChange({ clockTimes: next });
                                }}
                            />
                        </label>
                    ))}
                    {!Number.isInteger(rhythm.everyDays) && (
                        <p className="field-hint col-span-2">{t('plan.clock_alternating')}</p>
                    )}
                    {(missing || duplicates) && (
                        <p id={`${id}-time-error`} className="field-hint is-error col-span-2" role="status">
                            {t(missing ? 'plan.clock_required' : 'plan.clock_distinct')}
                        </p>
                    )}
                </div>
            )}
            {schedule && <p className="field-hint">{t('plan.clock_edit_tomorrow')}</p>}
        </fieldset>
    );
}
