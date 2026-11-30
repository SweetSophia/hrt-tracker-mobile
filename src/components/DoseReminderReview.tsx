import { useEffect, useRef, useState } from 'react';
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
    onConfirm,
    onClose,
}: {
    match: { item: PlanItem; occurrence: PlanOccurrence } | undefined;
    plan: PlanItem[];
    onConfirm: () => Promise<boolean>;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    const review = useRef<HTMLElement>(null);
    const inFlight = useRef(false);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const close = () => {
        if (!inFlight.current) onClose();
    };
    const confirm = async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        setSaving(true);
        setFailed(false);
        try {
            setFailed(!(await onConfirm()));
        } catch {
            setFailed(true);
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    };
    useNativeBackOwner(close, true, BACK_PRIORITY.reminder);
    useEffect(() => {
        review.current?.focus();
    }, []);
    return (
        <section
            ref={review}
            tabIndex={-1}
            aria-label={t('doseReminder.title')}
            className={`${PAGE_COLUMN} border-b-(length:--hairline) border-[var(--border)] py-4 focus-visible:outline-none!`}
        >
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
            <div className="mt-2 flex flex-wrap gap-2">
                {match && (
                    <button
                        type="button"
                        className="btn-ghost btn-ghost-accent logging-touch-target h-auto min-h-9 py-1"
                        onClick={() => void confirm()}
                        disabled={saving}
                    >
                        {t(failed ? 'storage.retry_save' : `plan.done.${match.item.route}`)}
                    </button>
                )}
                <button
                    type="button"
                    className="btn-ghost logging-touch-target h-auto min-h-9 py-1"
                    onClick={close}
                    disabled={saving}
                >
                    {t(match ? 'btn.cancel' : 'btn.ok')}
                </button>
            </div>
        </section>
    );
}
