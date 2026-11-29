import { useEffect, useRef } from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import type { PlanItem } from '../utils/plan';
import type { PlanOccurrence } from '../utils/planOccurrences';
import { fill, planItemLabel } from '../utils/regimenText';
import { headerAction, headerActionAccent } from './PageHeader';

export default function DoseReminderReview({
    match,
    plan,
    onConfirm,
    onClose,
}: {
    match: { item: PlanItem; occurrence: PlanOccurrence } | undefined;
    plan: PlanItem[];
    onConfirm: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const review = useRef<HTMLElement>(null);
    useNativeBackOwner(onClose, true, BACK_PRIORITY.prompt);
    useEffect(() => {
        review.current?.focus();
    }, []);
    return (
        <section
            ref={review}
            tabIndex={-1}
            aria-label={t('doseReminder.title')}
            className="mx-4 border-b-(length:--hairline) border-[var(--border)] px-2 py-4"
        >
            <p className="text-sm text-body">
                {match
                    ? fill(t('doseReminder.confirm'), {
                          name: planItemLabel(match.item, plan, t),
                          time: match.occurrence.time,
                      })
                    : t('doseReminder.stale')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
                {match && (
                    <button type="button" className={headerActionAccent} onClick={onConfirm}>
                        {t(`plan.done.${match.item.route}`)}
                    </button>
                )}
                <button type="button" className={headerAction} onClick={onClose}>
                    {t(match ? 'btn.cancel' : 'btn.ok')}
                </button>
            </div>
        </section>
    );
}
