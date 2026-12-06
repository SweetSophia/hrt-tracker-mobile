import { useEffect, useRef } from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import type { PlanItem } from '../utils/plan';
import type { PlanOccurrence } from '../utils/planOccurrences';
import { fill, planItemLabel } from '../utils/regimenText';
import { PAGE_COLUMN } from './PageHeader';

export default function DoseReminderReview({
    match,
    plan,
    saving,
    failed,
    onConfirm,
    onClose,
}: {
    match: { item: PlanItem; occurrence: PlanOccurrence } | undefined;
    plan: PlanItem[];
    saving: boolean;
    failed: boolean;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const review = useRef<HTMLElement>(null);
    useNativeBackOwner(onClose, true, BACK_PRIORITY.reminder);
    useEffect(() => {
        review.current?.focus();
    }, []);
    return (
        <section
            ref={review}
            tabIndex={-1}
            aria-label={t('doseReminder.title')}
            className={`${PAGE_COLUMN} py-3 focus-visible:outline-none!`}
        >
            <div className="glass-lens p-4">
                <p className="text-(length:--text-body-size) leading-(--text-body-leading) text-body">
                    {match
                        ? fill(t('doseReminder.confirm'), {
                              name: planItemLabel(match.item, plan, t),
                              time: match.occurrence.time,
                          })
                        : t('doseReminder.stale')}
                </p>
                {match && failed && (
                    <p role="alert" className="field-hint is-error mt-1">
                        {t('storage.save_failed')}
                    </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                    {match && (
                        <button
                            type="button"
                            className="btn-primary btn-sm logging-touch-target h-auto min-h-9 py-1"
                            onClick={onConfirm}
                            disabled={saving}
                        >
                            {t(failed ? 'storage.retry_save' : `plan.done.${match.item.route}`)}
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn-secondary btn-sm logging-touch-target h-auto min-h-9 py-1"
                        onClick={onClose}
                        disabled={saving}
                    >
                        {t(match ? 'btn.cancel' : 'btn.ok')}
                    </button>
                </div>
            </div>
        </section>
    );
}
