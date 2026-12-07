import React, { useId, useState } from 'react';
import Segmented from './Segmented';
import Stepper from './Stepper';
import { MAX_EVERY_DAYS, MAX_TIMES_PER_DAY, parseFrequency } from '../utils/plan';
import { useTranslation } from '../contexts/LanguageContext';
import { LOCALE_MAP } from '../utils/helpers';
import { formatRecordDecimal, recordDecimalValue } from '../utils/recordDecimal';
import { Warning } from './icons';

type Kind = 'every' | 'daily';

/** What a half-typed custom field leaves in the draft: no rhythm, so the step's Next and the row's Save wait. */
export const UNSET_RHYTHM = 'custom';

/**
 * A rhythm the list doesn't have, typed in: every so many days, or so many
 * times a day. Day intervals are editable in half-day steps. It starts from the key it's given and
 * reports every change as a key (parseFrequency), or UNSET_RHYTHM while what's
 * typed isn't one yet, which the hint under it explains. Nothing here changes
 * the draft except typing, stepping, or switching the kind: focusing a field
 * leaves the rhythm as it was.
 */
const CustomRhythm: React.FC<{
    freq: string;
    onChange: (key: string) => void;
    announceError: (message: string) => void;
    t: (key: string) => string;
}> = ({ freq, onChange, announceError, t }) => {
    const hintId = useId();
    const { lang } = useTranslation();
    const locale = LOCALE_MAP[lang];
    const start = parseFrequency(freq);
    const [kind, setKind] = useState<Kind>(start && start.timesPerDay > 1 ? 'daily' : 'every');
    // Back from a later step, an unset rhythm comes back empty, with the hint
    // saying why, rather than showing a number the draft doesn't have.
    const [text, setText] = useState(() =>
        start ? formatRecordDecimal(start.timesPerDay > 1 ? start.timesPerDay : start.everyDays, locale) : '',
    );
    const [invalidAfterBlur, setInvalidAfterBlur] = useState(false);

    const max = kind === 'daily' ? MAX_TIMES_PER_DAY : MAX_EVERY_DAYS;
    const min = kind === 'daily' ? 2 : 1.5;
    const increment = kind === 'daily' ? 1 : 0.5;
    const keyFor = (k: Kind, value: string): string => {
        const n = recordDecimalValue(value, locale);
        const top = k === 'daily' ? MAX_TIMES_PER_DAY : MAX_EVERY_DAYS;
        const valid = k === 'daily' ? Number.isInteger(n) && n >= 2 : Number.isInteger(n * 2) && n >= 1.5;
        return valid && n <= top ? `${k === 'daily' ? 'd' : 'e'}${n}` : UNSET_RHYTHM;
    };
    const hint = t(kind === 'daily' ? 'plan.freq_range_daily' : 'plan.freq_range_every').replace('{max}', String(max));
    const invalid = invalidAfterBlur && freq === UNSET_RHYTHM;
    const changeRhythm = (k: Kind, value: string) => {
        const key = keyFor(k, value);
        setText(value);
        onChange(key);
        if (key !== UNSET_RHYTHM) setInvalidAfterBlur(false);
        announceError('');
    };

    return (
        <div className="space-y-3">
            <Segmented
                aria-label={t('plan.freq')}
                options={[
                    { id: 'every', label: t('plan.freq_kind_every') },
                    { id: 'daily', label: t('plan.freq_kind_daily') },
                ]}
                value={kind}
                onChange={next => {
                    // A number that fits both kinds carries over; one that
                    // doesn't (every 30 days, as doses a day) is brought into
                    // range rather than left invalid by a switch.
                    const top = next === 'daily' ? MAX_TIMES_PER_DAY : MAX_EVERY_DAYS;
                    const n = Math.min(top, Math.max(2, Math.round(recordDecimalValue(text, locale)) || 2));
                    setKind(next);
                    changeRhythm(next, String(n));
                }}
            />
            <Stepper
                label={kind === 'daily' ? t('plan.freq_daily_label') : t('plan.freq_every_label')}
                value={text}
                min={min}
                max={max}
                step={(current, dir) => {
                    const units = current / increment;
                    if (Number.isInteger(units)) return increment;
                    const target = (dir === 1 ? Math.ceil(units) : Math.floor(units)) * increment;
                    return Math.abs(target - current);
                }}
                inputStep={String(increment)}
                decimalLocale={locale}
                announceBounds
                descriptionId={hintId}
                invalid={invalid}
                onChange={value => changeRhythm(kind, value)}
                onBlur={() => {
                    // Legacy rhythms still have a valid key until the user edits them.
                    const showError = freq === UNSET_RHYTHM;
                    setInvalidAfterBlur(showError);
                    announceError(showError ? hint : '');
                }}
            />
            <p id={hintId} className={invalid ? 'field-hint is-error' : 'field-hint'}>
                {invalid && <Warning size={13} className="me-1 inline-block align-text-bottom" />}
                {hint}
            </p>
        </div>
    );
};

export default CustomRhythm;
