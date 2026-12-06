import { useMounted } from '../hooks/useMounted';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import React, { useState, useEffect } from 'react';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import { isPlausibleBirthYear, BIRTH_YEAR_MIN, AGE_REF_YEARS, ageModelInfo, ageNotice } from '../../logic';
import type { AgeBand } from '../../logic';
import { useTranslation } from '../contexts/LanguageContext';
import { fill } from '../utils/regimenText';

interface AgeSettingsProps {
    birthYear: number | null;
    onSave: (birthYear: number | null) => Promise<boolean>;
    onSaved: () => void;
    onBack: () => void;
}

const BAND_RANGE: Record<AgeBand, string> = {
    prepubertal: '<10',
    earlyPuberty: '10–12',
    midPuberty: '13–15',
    latePuberty: '16–18',
    adult: '19–75',
    older: '>75',
};

const NOTICE_KEY = {
    prepubertal: 'age.warning.prepubertal',
    minor: 'age.warning.minor',
    extrapolated: 'age.warning.extrapolated',
} as const;

// The year of birth rather than an age, so the value never goes stale and each
// dose is modelled at the age it was taken. Optional, so it can be removed.
const AgeSettings: React.FC<AgeSettingsProps> = ({ birthYear, onSave, onSaved, onBack }) => {
    const isMounted = useMounted();
    const { t } = useTranslation();
    const thisYear = new Date().getFullYear();
    const savedYear = birthYear === null ? '' : String(birthYear);
    const [yearStr, setYearStr] = useState(savedYear);
    useLauncherShortcutBlocker(yearStr !== savedYear);
    // Set by a Save that was turned down; the message then stays only for as
    // long as the value is still out of range.
    const [tried, setTried] = useState(false);

    useEffect(() => {
        setYearStr(savedYear);
    }, [savedYear]);

    const year = Number(yearStr);
    const valid = yearStr.trim() !== '' && isPlausibleBirthYear(year, thisYear);
    const showError = tried && !valid;

    const nowH = Date.now() / 3_600_000;
    const info = valid ? ageModelInfo(year, nowH) : null;
    const notice = info ? ageNotice(info) : null;
    const describedBy = ['age-help', info?.band ? 'age-band' : null, notice ? 'age-warning' : null]
        .filter(Boolean)
        .join(' ');

    // A form, so the keyboard's Done / Go key saves as well as the button.
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!valid) {
            setTried(true);
            return;
        }
        if ((await onSave(year)) && isMounted()) onSaved();
    };

    const handleRemove = async () => {
        if ((await onSave(null)) && isMounted()) onSaved();
    };

    const range = `${BIRTH_YEAR_MIN}–${thisYear}`;

    return (
        <div className="@container relative md:pb-32">
            <PageHeader
                onBack={onBack}
                title={t('settings.age')}
                reflow
                className="@max-[14rem]:static!"
                columnClassName={`${PAGE_COLUMN} @max-[14rem]:px-[min(1.5rem,5cqi)]!`}
            />

            <form
                onSubmit={handleSubmit}
                noValidate
                className={`${PAGE_COLUMN} mt-4 [overflow-wrap:anywhere] @max-[14rem]:px-[min(1.5rem,5cqi)]!`}
            >
                <div className="glass-lens p-5 @max-[14rem]:px-[min(1.25rem,5cqi)]!">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-full @max-[14rem]:w-full">
                            <input
                                type="number"
                                inputMode="numeric"
                                enterKeyHint="done"
                                value={yearStr}
                                onChange={e => setYearStr(e.target.value)}
                                aria-label={t('age.birth_year')}
                                aria-invalid={showError}
                                aria-describedby={describedBy}
                                className="input-base text-[1.625rem] font-light tabular-nums text-[var(--text)] w-32 min-w-0 max-w-full text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                placeholder={String(thisYear - 25)}
                                style={{ fontSize: '40px' }}
                                autoFocus
                            />
                            <p
                                id="age-help"
                                aria-live="polite"
                                className={`mt-2 text-xs ${showError ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
                            >
                                {showError
                                    ? fill(t('error.birthYearRange'), { min: BIRTH_YEAR_MIN, max: thisYear })
                                    : valid
                                      ? fill(t('age.this_year'), { n: thisYear - year })
                                      : `${t('age.birth_year')} (${range})`}
                            </p>
                        </div>
                        <p className="min-w-0 flex-1 basis-[8rem] text-xs text-[var(--text-muted)] sm:max-w-[140px] sm:text-right">
                            {t('age.desc')}
                        </p>
                    </div>
                </div>

                <p className="mt-4 text-xs leading-relaxed text-[var(--text-muted)]">
                    {fill(t('age.explain'), { ref: AGE_REF_YEARS })}
                </p>

                {info && info.band && (
                    <p id="age-band" className="mt-2 text-xs text-[var(--text-muted)]">
                        {fill(t('age.band'), { range: BAND_RANGE[info.band] })}
                    </p>
                )}
                {notice && (
                    <p id="age-warning" role="status" className="mt-3 text-xs leading-relaxed text-[var(--warning)]">
                        {t(NOTICE_KEY[notice])}
                    </p>
                )}

                <button type="submit" className="btn-primary w-full mt-6">
                    {t('btn.save')}
                </button>
                {birthYear !== null && (
                    <button type="button" onClick={handleRemove} className="btn-secondary w-full mt-3">
                        {t('age.remove')}
                    </button>
                )}
            </form>
        </div>
    );
};

export default AgeSettings;
