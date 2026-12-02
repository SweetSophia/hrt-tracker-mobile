import { useId, useState } from 'react';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useTranslation } from '../contexts/LanguageContext';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import type { DoseWidgetNotice, DoseWidgetReviewModel } from '../platform/doseWidgetSession';
import { createDayLabelFormatter } from '../utils/helpers';
import { fill } from '../utils/regimenText';
import { PAGE_COLUMN } from './PageHeader';

function localDay(day: string) {
    const [year, month, date] = day.split('-').map(Number);
    return new Date(year, (month || 1) - 1, date || 1);
}

export default function DoseWidgetReview({
    review,
    notice,
    saving,
    onRecord,
    onSkip,
    onClose,
}: {
    review: DoseWidgetReviewModel | null;
    notice: DoseWidgetNotice | null;
    saving: boolean;
    onRecord: (time: string) => boolean;
    onSkip: () => void;
    onClose: () => void;
}) {
    const { t, lang } = useTranslation();
    const fieldId = useId();
    const [time, setTime] = useState(review?.defaultTime ?? '');
    const [invalid, setInvalid] = useState(false);
    useLauncherShortcutBlocker(review !== null);
    useNativeBackOwner(onClose, review !== null, BACK_PRIORITY.reminder);

    if (!review && !notice) return null;
    if (!review) {
        const message =
            notice === 'blocked'
                ? fill(t('launcher.finish_current'), { action: t('doseWidget.log') })
                : notice === 'failed'
                  ? t('storage.save_failed')
                  : t(`doseWidget.${notice}`);
        return (
            <p role={notice === 'failed' ? 'alert' : 'status'} className={`${PAGE_COLUMN} py-3 text-sm text-body`}>
                {message}
            </p>
        );
    }

    const day = createDayLabelFormatter(lang)(localDay(review.day));
    const submit = () => {
        if (!onRecord(time)) setInvalid(true);
    };
    return (
        <section
            aria-label={t('doseWidget.review')}
            className={`${PAGE_COLUMN} border-b-(length:--hairline) border-[var(--border)] py-4`}
        >
            <form
                onSubmit={event => {
                    event.preventDefault();
                    submit();
                }}
            >
                <p className="text-(length:--text-body-size) leading-(--text-body-leading) text-body">
                    {fill(t('doseWidget.prompt'), { name: review.name, day })}
                </p>
                <label className="mt-3 block min-w-0" htmlFor={fieldId}>
                    <span className="field-label">{t('doseWidget.time')}</span>
                    <input
                        id={fieldId}
                        type="time"
                        step={60}
                        value={time}
                        disabled={saving}
                        className="input-base min-w-0 tabular-nums"
                        style={{ fontSize: 16 }}
                        aria-invalid={invalid || undefined}
                        aria-describedby={invalid ? `${fieldId}-error` : undefined}
                        onChange={event => {
                            setTime(event.currentTarget.value);
                            setInvalid(false);
                        }}
                    />
                </label>
                {invalid && (
                    <p id={`${fieldId}-error`} className="field-hint is-error" role="alert">
                        {fill(t('doseWidget.time_invalid'), { day })}
                    </p>
                )}
                {notice === 'failed' && (
                    <p role="alert" className="field-hint is-error mt-2">
                        {t('storage.save_failed')}
                    </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                    <button
                        type="submit"
                        className="btn-ghost btn-ghost-accent logging-touch-target h-auto min-h-9 py-1"
                        disabled={saving}
                    >
                        {t('doseWidget.log')}
                    </button>
                    <button
                        type="button"
                        className="btn-ghost logging-touch-target h-auto min-h-9 py-1"
                        onClick={onSkip}
                        disabled={saving}
                    >
                        {t('plan.clock_skip')}
                    </button>
                    <button
                        type="button"
                        className="btn-ghost logging-touch-target h-auto min-h-9 py-1"
                        onClick={onClose}
                        disabled={saving}
                    >
                        {t('btn.cancel')}
                    </button>
                </div>
            </form>
        </section>
    );
}
