import { useMounted } from '../hooks/useMounted';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import React, { useState, useEffect } from 'react';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import { isPlausibleBodyWeightKG, BODY_WEIGHT_KG_MIN, BODY_WEIGHT_KG_MAX } from '../../logic';

import { useTranslation } from '../contexts/LanguageContext';

interface WeightSettingsProps {
    weight: number;
    onSave: (weight: number) => Promise<boolean>;
    onBack: () => void;
}

const WeightSettings: React.FC<WeightSettingsProps> = ({ weight, onSave, onBack }) => {
    const isMounted = useMounted();
    const { t } = useTranslation();
    const savedWeight = String(weight);
    const [weightStr, setWeightStr] = useState(savedWeight);
    useLauncherShortcutBlocker(weightStr !== savedWeight);
    // Set by a Save that was turned down; the message then stays only for as
    // long as the value is still out of range.
    const [tried, setTried] = useState(false);

    useEffect(() => {
        setWeightStr(savedWeight);
    }, [savedWeight]);

    const valid = isPlausibleBodyWeightKG(parseFloat(weightStr));
    const showError = tried && !valid;

    // A form, so the keyboard's Done / Go key saves as well as the button.
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!valid) {
            setTried(true);
            return;
        }
        if ((await onSave(parseFloat(weightStr))) && isMounted()) onBack();
    };

    return (
        <div className="relative md:pb-32">
            <PageHeader onBack={onBack} title={t('status.weight')} />

            <form onSubmit={handleSubmit} noValidate className={`${PAGE_COLUMN} mt-4`}>
                <div className="glass-lens p-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-full">
                            <div className="flex items-end gap-2">
                                <input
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

                <button type="submit" className="btn-primary w-full mt-5">
                    {t('btn.save')}
                </button>
            </form>
        </div>
    );
};

export default WeightSettings;
