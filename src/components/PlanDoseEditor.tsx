import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { DOSE_MG_MAX } from '../domain/constants';
import { Route } from '../domain/types';
import { useEscape } from '../hooks/useEscape';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import { LOCALE_MAP } from '../utils/helpers';
import { type PlanItem, planPatchRate, validPlanDoseAmount } from '../utils/plan';
import { formatRecordDecimal, parseRecordDecimal } from '../utils/recordDecimal';
import { loggingHeaderAction, loggingHeaderActionAccent } from './PageHeader';

const secondaryAction = `${loggingHeaderAction} text-muted hover:bg-[var(--surface-hover)]`;

export function PlanDoseActions({
    item,
    description,
    editing,
    editDisabled,
    quiet,
    onEdit,
    onDone,
}: {
    item: PlanItem;
    description: string;
    editing: boolean;
    editDisabled: boolean;
    quiet?: boolean;
    onEdit: (trigger: HTMLButtonElement) => void;
    onDone: () => void;
}) {
    const { t } = useTranslation();
    return (
        <>
            {item.route !== Route.patchRemove && (
                <button
                    type="button"
                    className={`${secondaryAction} disabled:opacity-50`}
                    aria-describedby={description}
                    aria-expanded={editing}
                    disabled={editDisabled}
                    onClick={event => onEdit(event.currentTarget)}
                >
                    {t('plan.edit_dose')}
                </button>
            )}
            <button
                type="button"
                className={`${quiet ? secondaryAction : loggingHeaderActionAccent} disabled:opacity-50`}
                aria-describedby={description}
                disabled={editing}
                onClick={onDone}
            >
                {t(`plan.done.${item.route}`)}
            </button>
        </>
    );
}

export default function PlanDoseEditor({
    item,
    description,
    saving,
    saveFailed,
    onSave,
    onCancel,
}: {
    item: PlanItem;
    description: string;
    saving: boolean;
    saveFailed: boolean;
    onSave: (amount: number) => void;
    onCancel: () => void;
}) {
    const { t, lang } = useTranslation();
    const locale = LOCALE_MAP[lang] ?? 'en-US';
    const rate = planPatchRate(item);
    const [amount, setAmount] = useState(() => formatRecordDecimal(rate ?? item.doseMG, locale));
    const input = useRef<HTMLInputElement>(null);
    const id = useId();
    const parsed = parseRecordDecimal(amount, locale);
    const valid = parsed.kind === 'number' && validPlanDoseAmount(rate === undefined ? 'mg' : 'rate', parsed.value);
    const field =
        rate !== undefined
            ? 'field.patch_rate'
            : item.route === Route.patchApply
              ? 'field.patch_total'
              : 'field.dose_raw';
    const amountError =
        parsed.kind === 'invalid'
            ? t('error.decimalFormat').replace('{example}', formatRecordDecimal(1.5, locale))
            : parsed.kind === 'number' && !valid
              ? parsed.value <= 0
                  ? t('error.nonPositive')
                  : t('plan.edit_dose_limit').replace('{max}', formatRecordDecimal(DOSE_MG_MAX, locale))
              : null;

    useEscape(onCancel);
    useNativeBackOwner(onCancel);
    useEffect(() => {
        input.current?.focus({ preventScroll: true });
        input.current?.select();
        input.current?.scrollIntoView({ block: 'nearest' });
    }, []);
    useEffect(() => {
        if (saveFailed) input.current?.focus({ preventScroll: true });
    }, [saveFailed]);

    return (
        <form
            className="inline-prompt m-appear"
            aria-labelledby={`${id}-title`}
            aria-describedby={description}
            aria-busy={saving}
            onSubmit={event => {
                event.preventDefault();
                if (valid && !saving) onSave(parsed.value);
            }}
        >
            <div className="inline-prompt-text">
                <p className="inline-prompt-title" id={`${id}-title`}>
                    {t('modal.dose.edit_title')}
                </p>
                <label className="mt-1 block text-xs text-muted" htmlFor={id}>
                    {t(field)}
                </label>
                <input
                    ref={input}
                    id={id}
                    className="input-base"
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    readOnly={saving}
                    aria-invalid={amountError ? true : undefined}
                    aria-describedby={amountError ? `${id}-error` : undefined}
                    onChange={event => setAmount(event.target.value)}
                />
                {amountError && (
                    <p id={`${id}-error`} className="field-hint is-error">
                        {amountError}
                    </p>
                )}
                {saveFailed && (
                    <p role="alert" className="field-hint is-error">
                        {t('storage.save_failed')}
                    </p>
                )}
            </div>
            <div className="inline-prompt-actions max-w-full flex-wrap justify-end">
                <button
                    type="button"
                    className="btn-secondary btn-sm logging-touch-target"
                    disabled={saving}
                    onClick={onCancel}
                >
                    {t('btn.cancel')}
                </button>
                <button type="submit" className="btn-primary btn-sm logging-touch-target" disabled={!valid || saving}>
                    {t('home.empty_cta')}
                </button>
            </div>
        </form>
    );
}
