import { useMounted } from '../hooks/useMounted';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BOTTOM_NAV_RETRACT } from '../components/BottomNav';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import { isPlausibleBodyWeightKG, BODY_WEIGHT_KG_MIN, BODY_WEIGHT_KG_MAX } from '../../logic';

import { useTranslation } from '../contexts/LanguageContext';

interface WeightSettingsProps {
    weight: number;
    onSave: (weight: number) => Promise<boolean>;
    onSaved: () => void;
    onBack: () => void;
}

const WeightSettings: React.FC<WeightSettingsProps> = ({ weight, onSave, onSaved, onBack }) => {
    const isMounted = useMounted();
    const { t } = useTranslation();
    const savedWeight = String(weight);
    const [weightStr, setWeightStr] = useState(savedWeight);
    useLauncherShortcutBlocker(weightStr !== savedWeight);
    const [invalidSubmission, setInvalidSubmission] = useState<{ keepInputFocus: boolean } | null>(null);
    const pointerSave = useRef(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const helpRef = useRef<HTMLParagraphElement>(null);

    useEffect(() => {
        setWeightStr(savedWeight);
    }, [savedWeight]);

    const valid = isPlausibleBodyWeightKG(parseFloat(weightStr));
    const showError = invalidSubmission !== null && !valid;

    useLayoutEffect(() => {
        const help = helpRef.current;
        if (!invalidSubmission || !help) return;

        const input = invalidSubmission.keepInputFocus ? inputRef.current : null;
        const target = input ?? help;
        if (!input) help.focus({ preventScroll: true });
        const scroller = target.closest('main');
        if (!scroller) {
            target.scrollIntoView({ block: 'start' });
            return;
        }

        // When the field keeps focus, reveal the group starting at the field.
        const pane = scroller.getBoundingClientRect();
        const top = target.getBoundingClientRect().top;
        const error = help.getBoundingClientRect();
        const header = scroller.querySelector('.glass-bar');
        const stickyHeight =
            header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
        const clearance = parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0;
        const clearBottom = pane.bottom - clearance;
        const clearTop = pane.top + stickyHeight;

        if (top < clearTop || error.bottom > clearBottom) {
            scroller.scrollBy({ top: top - clearTop });
        }
        // In a short pane at enlarged text, scrolling up to the error can exceed
        // the dock's reveal threshold; keep the dock retracted when the message
        // needs that space.
        if (clearance > 0 && help.getBoundingClientRect().bottom > clearBottom) {
            window.dispatchEvent(new CustomEvent(BOTTOM_NAV_RETRACT, { detail: { scroller } }));
        }
    }, [invalidSubmission]);

    // A form, so the keyboard's Done / Go key saves as well as the button.
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const keepInputFocus = !pointerSave.current && document.activeElement === inputRef.current;
        pointerSave.current = false;
        if (!valid) {
            setInvalidSubmission({ keepInputFocus });
            return;
        }
        if ((await onSave(parseFloat(weightStr))) && isMounted()) onSaved();
    };

    return (
        <div className="@container relative md:pb-32">
            <PageHeader
                onBack={onBack}
                title={t('status.weight')}
                reflow
                className="@max-[14rem]:static!"
                columnClassName={`${PAGE_COLUMN} @max-[14rem]:px-[min(1.5rem,5cqi)]!`}
            />

            <form
                onSubmit={handleSubmit}
                noValidate
                className={`${PAGE_COLUMN} mt-4 @max-[14rem]:px-[min(1.5rem,5cqi)]!`}
            >
                <div className="glass-lens p-5 @max-[14rem]:px-[min(1.25rem,5cqi)]!">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-full @max-[14rem]:w-full">
                            <div className="flex items-end gap-2">
                                <input
                                    ref={inputRef}
                                    type="number"
                                    inputMode="decimal"
                                    enterKeyHint="done"
                                    value={weightStr}
                                    onChange={e => setWeightStr(e.target.value)}
                                    aria-label={t('status.weight')}
                                    aria-invalid={showError}
                                    aria-describedby="weight-help"
                                    className="input-base text-[1.625rem] font-light tabular-nums text-[var(--text)] w-28 min-w-0 max-w-full text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                    placeholder="0.0"
                                    style={{ fontSize: '40px' }}
                                    autoFocus
                                />
                                <span className="shrink-0 text-sm font-medium text-[var(--text-muted)] pb-1">kg</span>
                            </div>
                            <p
                                id="weight-help"
                                ref={helpRef}
                                tabIndex={-1}
                                aria-live="polite"
                                className={`mt-2 text-xs leading-snug [overflow-wrap:anywhere] ${showError ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
                            >
                                {showError ? t('error.weightRange') : `${BODY_WEIGHT_KG_MIN}–${BODY_WEIGHT_KG_MAX} kg`}
                            </p>
                        </div>
                        <p className="min-w-0 flex-1 basis-[10rem] text-xs leading-relaxed text-[var(--text-muted)] [overflow-wrap:anywhere] sm:max-w-[14rem] sm:text-right">
                            {t('modal.weight.desc')}
                        </p>
                    </div>
                </div>

                <button
                    type="submit"
                    className="btn-primary w-full mt-5"
                    onClick={event => {
                        // Enter can also activate Save, with a click count of zero.
                        pointerSave.current = event.detail > 0;
                    }}
                >
                    {t('btn.save')}
                </button>
            </form>
        </div>
    );
};

export default WeightSettings;
