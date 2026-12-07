import React, { useId, useState } from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { LOCALE_MAP } from '../utils/helpers';
import { SL_HOLD_MAX, SL_HOLD_MIN } from '../utils/plan';
import { formatRecordDecimal, recordDecimalValue } from '../utils/recordDecimal';
import { Warning } from './icons';
import Stepper from './Stepper';

const holdInRange = (value: number) => value >= SL_HOLD_MIN && value <= SL_HOLD_MAX;

const HoldMinutes: React.FC<{
    value: number;
    theta?: number;
    onChange: (minutes: number) => void;
    announceError: (message: string) => void;
}> = ({ value, theta, onChange, announceError }) => {
    const { lang, t } = useTranslation();
    const locale = LOCALE_MAP[lang];
    const hintId = useId();
    const [text, setText] = useState(() => (Number.isFinite(value) ? formatRecordDecimal(value, locale) : ''));
    const [invalidAfterBlur, setInvalidAfterBlur] = useState(false);
    const hint = t('plan.hold_range').replace('{min}', String(SL_HOLD_MIN)).replace('{max}', String(SL_HOLD_MAX));
    const valid = holdInRange(value);
    const invalid = invalidAfterBlur && !valid;
    return (
        <div className="space-y-2">
            <Stepper
                label={t('sl.hold_time_min')}
                value={text}
                min={SL_HOLD_MIN}
                max={SL_HOLD_MAX}
                step={() => 1}
                inputStep="any"
                decimalLocale={locale}
                announceBounds
                descriptionId={hintId}
                invalid={invalid}
                onChange={next => {
                    const minutes = recordDecimalValue(next, locale);
                    setText(next);
                    onChange(minutes);
                    if (holdInRange(minutes)) setInvalidAfterBlur(false);
                    announceError('');
                }}
                onBlur={() => {
                    setInvalidAfterBlur(!valid);
                    announceError(valid ? '' : hint);
                }}
            />
            <div id={hintId} className={invalid ? 'field-hint is-error' : 'field-hint'}>
                <p>
                    {invalid && <Warning size={13} className="me-1 inline-block align-text-bottom" />}
                    {hint}
                </p>
                {valid && theta !== undefined && (
                    <p>
                        {t('sl.theta_approx')} {formatRecordDecimal(theta.toFixed(3), locale)}
                    </p>
                )}
            </div>
        </div>
    );
};

export default HoldMinutes;
