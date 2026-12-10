import React from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { getAndroidDoseReminders } from '../platform/capacitor/doseReminders';
import { parseFrequency, type PlanDraft } from '../utils/plan';
import { fill } from '../utils/regimenText';
import {
    canChooseFirstPlanDay,
    followingPlanDay,
    isPlanClockTime,
    planClockCount,
    validFirstPlanDay,
    type PlanScheduleRevision,
} from '../utils/planOccurrences';
import Switch from './Switch';

interface PlanClockFieldsProps {
    draft: PlanDraft;
    onChange: (patch: Partial<PlanDraft>) => void;
    schedule?: PlanScheduleRevision[];
    today: string;
    beforeIntervals?: boolean;
}

export default function PlanClockFields({ draft, onChange, schedule, today, beforeIntervals }: PlanClockFieldsProps) {
    const { t } = useTranslation();
    const id = React.useId();
    const rhythm = parseFrequency(draft.freq);
    if (!rhythm) return null;
    const count = planClockCount(rhythm);
    if (!count) return null;
    const minDay = schedule ? followingPlanDay(today) : today;
    const chooseFirstDay = canChooseFirstPlanDay(rhythm, schedule, today);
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
    const reminderHint = getAndroidDoseReminders()
        ? fill(t('plan.clock_reminder_hint'), {
              settings: t('nav.settings'),
              general: t('settings.group.general'),
              reminders: t('doseReminder.title'),
          })
        : null;
    return (
        <fieldset
            className={`space-y-3 border-[var(--border)] ${beforeIntervals ? 'border-b-(length:--hairline) pb-3' : 'border-t-(length:--hairline) pt-3'}`}
        >
            <div className="flex items-center justify-between gap-4">
                <label htmlFor={id} className="text-sm font-medium text-body">
                    {t('plan.clock_enable')}
                    <span id={`${id}-hint`} className="mt-0.5 block text-xs font-normal text-muted">
                        {t('plan.clock_hint')}
                        {reminderHint && <span className="mt-1 block">{reminderHint}</span>}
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
                    {Array.from({ length: count }, (_, index) => {
                        const time = times[index] ?? '';
                        const error = !isPlanClockTime(time)
                            ? 'required'
                            : filled.filter(value => value === time).length > 1
                              ? 'distinct'
                              : undefined;
                        return (
                            <label key={index} className="block min-w-0">
                                <span className="field-label">{fill(t('plan.clock_slot'), { number: index + 1 })}</span>
                                <input
                                    type="time"
                                    value={time}
                                    className="input-base min-w-0 tabular-nums"
                                    style={{ fontSize: 16 }}
                                    aria-invalid={error ? true : undefined}
                                    aria-describedby={error ? `${id}-time-${error}` : undefined}
                                    onChange={event => {
                                        const next = [...times];
                                        next[index] = event.currentTarget.value;
                                        onChange({ clockTimes: next });
                                    }}
                                />
                            </label>
                        );
                    })}
                    {!Number.isInteger(rhythm.everyDays) && (
                        <p className="field-hint col-span-2">{t('plan.clock_alternating')}</p>
                    )}
                    {missing && (
                        <p id={`${id}-time-required`} className="field-hint is-error col-span-2" role="status">
                            {t('plan.clock_required')}
                        </p>
                    )}
                    {duplicates && (
                        <p id={`${id}-time-distinct`} className="field-hint is-error col-span-2" role="status">
                            {t('plan.clock_distinct')}
                        </p>
                    )}
                </div>
            )}
            {schedule && <p className="field-hint">{t('plan.clock_edit_tomorrow')}</p>}
        </fieldset>
    );
}
