import { useEffect, useId, useRef, useState } from 'react';
import { PromptPlace, useInlineHost } from '../contexts/DialogContext';
import { useTranslation } from '../contexts/LanguageContext';
import { Route } from '../domain/types';
import { useEscape } from '../hooks/useEscape';
import { useNativeBackOwner } from '../hooks/useNativeBackOwner';
import { LOCALE_MAP } from '../utils/helpers';
import { type PlanItem, planPatchRate } from '../utils/plan';
import { formatRecordDecimal, parseRecordDecimal } from '../utils/recordDecimal';
import { loggingHeaderAction, loggingHeaderActionAccent } from './PageHeader';

const secondaryAction = `${loggingHeaderAction} text-muted hover:bg-[var(--surface-hover)]`;

export function PlanDoseActions({
    item,
    description,
    editing,
    quiet,
    onEdit,
    onDone,
}: {
    item: PlanItem;
    description: string;
    editing: boolean;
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
                    className={secondaryAction}
                    aria-describedby={description}
                    aria-expanded={editing}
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
    trigger,
    onSave,
    onClose,
}: {
    item: PlanItem;
    trigger: HTMLButtonElement;
    onSave: (amount: number) => Promise<boolean>;
    onClose: () => void;
}) {
    const { t, lang } = useTranslation();
    const locale = LOCALE_MAP[lang] ?? 'en-US';
    const rate = planPatchRate(item);
    const [amount, setAmount] = useState(() => formatRecordDecimal(rate ?? item.doseMG, locale));
    const [saving, setSaving] = useState(false);
    const [saveFailed, setSaveFailed] = useState(false);
    const busy = useRef(false);
    const input = useRef<HTMLInputElement>(null);
    const host = useInlineHost(true, undefined, trigger);
    const id = useId();
    const parsed = parseRecordDecimal(amount, locale);
    const valid = parsed.kind === 'number' && parsed.value > 0;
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
              ? t('error.nonPositive')
              : null;
    const cancel = () => {
        if (busy.current) return;
        if (trigger.isConnected) trigger.focus({ preventScroll: true });
        onClose();
    };

    useEscape(cancel);
    useNativeBackOwner(cancel);
    useEffect(() => {
        if (host === undefined) return;
        input.current?.focus({ preventScroll: true });
        input.current?.select();
        input.current?.scrollIntoView({ block: 'nearest' });
    }, [host]);

    const save = async () => {
        if (busy.current || !valid) return;
        busy.current = true;
        setSaving(true);
        setSaveFailed(false);
        try {
            if (await onSave(parsed.value)) {
                onClose();
                return;
            }
        } catch {
            // Keep the draft available after a failed write.
        } finally {
            busy.current = false;
            setSaving(false);
        }
        setSaveFailed(true);
        input.current?.focus();
    };

    return (
        <PromptPlace host={host}>
            <form
                className="inline-prompt m-appear"
                aria-labelledby={`${id}-title`}
                aria-busy={saving}
                onSubmit={event => {
                    event.preventDefault();
                    void save();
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
                        onChange={event => {
                            setAmount(event.target.value);
                            setSaveFailed(false);
                        }}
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
                        onClick={cancel}
                    >
                        {t('btn.cancel')}
                    </button>
                    <button
                        type="submit"
                        className="btn-primary btn-sm logging-touch-target"
                        disabled={!valid || saving}
                    >
                        {t('btn.save')}
                    </button>
                </div>
            </form>
        </PromptPlace>
    );
}
