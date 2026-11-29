import React from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { parseFrequency, type PlanDraft } from '../utils/plan';
import { fill } from '../utils/regimenText';
import { followingPlanDay, localPlanDay, planClockCount } from '../utils/planOccurrences';
import Switch from './Switch';

interface PlanClockFieldsProps {
    draft: PlanDraft;
    onChange: (patch: Partial<PlanDraft>) => void;
    startsTomorrow?: boolean;
    hasTimedRhythm?: boolean;
}

export default function PlanClockFields({ draft, onChange, startsTomorrow, hasTimedRhythm }: PlanClockFieldsProps) {
    const { t } = useTranslation();
    const id = React.useId();
    const [openedAt] = React.useState(() => Date.now());
    const rhythm = parseFrequency(draft.freq);
    if (!rhythm) return null;
    const count = planClockCount(rhythm);
    if (!count) return null;
    const today = localPlanDay(openedAt);
    const minDay = startsTomorrow ? followingPlanDay(today) : today;
    const times = draft.clockTimes;
    const distinctTimes = new Set(times?.filter(Boolean));
    const duplicates = distinctTimes.size < (times?.filter(Boolean).length ?? 0);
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
                    {rhythm.everyDays > 1 && !hasTimedRhythm && (
                        <label className="col-span-2 block min-w-0">
                            <span className="field-label">{t('plan.clock_first_day')}</span>
                            <input
                                type="date"
                                min={minDay}
                                value={draft.firstDay ?? minDay}
                                className="input-base min-w-0"
                                style={{ fontSize: 16 }}
                                onChange={event => onChange({ firstDay: event.currentTarget.value })}
                            />
                        </label>
                    )}
                    {Array.from({ length: count }, (_, index) => (
                        <label key={index} className="block min-w-0">
                            <span className="field-label">{fill(t('plan.clock_slot'), { number: index + 1 })}</span>
                            <input
                                type="time"
                                value={times[index] ?? ''}
                                className="input-base min-w-0 tabular-nums"
                                style={{ fontSize: 16 }}
                                aria-invalid={duplicates || undefined}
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
                    {duplicates && (
                        <p className="field-hint is-error col-span-2" role="status">
                            {t('plan.clock_distinct')}
                        </p>
                    )}
                </div>
            )}
            {startsTomorrow && <p className="field-hint">{t('plan.clock_edit_tomorrow')}</p>}
        </fieldset>
    );
}
