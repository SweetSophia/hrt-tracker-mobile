import { useEffect, useId, useRef, useState } from 'react';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useTranslation } from '../contexts/LanguageContext';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import type { DoseWidgetController } from '../hooks/useDoseWidgets';
import type { DoseWidgetReviewModel } from '../platform/doseWidgetSession';
import { createDayLabelFormatter } from '../utils/helpers';
import { fill } from '../utils/regimenText';
import { PAGE_COLUMN } from './PageHeader';

function localDay(day: string) {
    const [year, month, date] = day.split('-').map(Number);
    return new Date(year, (month || 1) - 1, date || 1);
}

export default function DoseWidgetReview({ review, notice, ...actions }: DoseWidgetController) {
    const { t } = useTranslation();
    const status = !review && notice?.kind !== 'failed' ? notice : null;
    const noticeClassName = `${PAGE_COLUMN} py-2`;

    return (
        <>
            <div role="status" aria-atomic="true">
                {status && (
                    <div key={status.id} className={noticeClassName}>
                        <p className="glass-lens px-4 py-2.5 text-sm text-body">
                            {status.kind === 'blocked'
                                ? fill(t('launcher.finish_current'), { action: t('doseWidget.log') })
                                : t(`doseWidget.${status.kind}`)}
                        </p>
                    </div>
                )}
            </div>
            <div role="alert" aria-atomic="true">
                {notice?.kind === 'failed' && (
                    <div key={notice.id} className={noticeClassName}>
                        <p className="glass-lens px-4 py-2.5 text-sm text-[var(--danger)]">
                            {t('storage.save_failed')}
                        </p>
                    </div>
                )}
            </div>
            {review && <DoseWidgetReviewForm key={review.token} review={review} {...actions} />}
        </>
    );
}

function DoseWidgetReviewForm({
    review,
    saving,
    record: onRecord,
    skip: onSkip,
    close: onClose,
}: Pick<DoseWidgetController, 'saving' | 'record' | 'skip' | 'close'> & { review: DoseWidgetReviewModel }) {
    const { t, lang } = useTranslation();
    const fieldId = useId();
    const section = useRef<HTMLElement>(null);
    const timeInput = useRef<HTMLInputElement>(null);
    useEffect(() => {
        section.current?.focus();
    }, [review.token]);
    const [time, setTime] = useState(review.defaultTime);
    const [invalid, setInvalid] = useState(false);
    useLauncherShortcutBlocker(true);
    useNativeBackOwner(onClose, true, BACK_PRIORITY.reminder);

    const day = createDayLabelFormatter(lang)(localDay(review.day));
    const submit = () => {
        if (onRecord(time) === 'invalid') {
            setInvalid(true);
            timeInput.current?.focus();
        }
    };
    return (
        <section ref={section} tabIndex={-1} aria-label={t('doseWidget.review')} className={`${PAGE_COLUMN} py-3`}>
            <form
                className="glass-lens p-4"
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
                        ref={timeInput}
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
                <div id={`${fieldId}-error`} role="alert" aria-atomic="true">
                    {invalid && <p className="field-hint is-error">{fill(t('doseWidget.time_invalid'), { day })}</p>}
                </div>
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
