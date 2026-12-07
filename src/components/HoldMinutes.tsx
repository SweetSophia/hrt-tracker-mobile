import React, { useId, useState } from 'react';
import { sublingualThetaFromHold } from '../../logic';
import { useTranslation } from '../contexts/LanguageContext';
import { LOCALE_MAP } from '../utils/helpers';
import { SL_HOLD_MAX, SL_HOLD_MIN } from '../utils/plan';
import { formatRecordDecimal, recordDecimalValue } from '../utils/recordDecimal';
import Stepper from './Stepper';

const HoldMinutes: React.FC<{ value: number; onChange: (minutes: number) => void }> = ({ value, onChange }) => {
    const { lang, t } = useTranslation();
    const locale = LOCALE_MAP[lang];
    const hintId = useId();
    const [text, setText] = useState(() => (Number.isFinite(value) ? formatRecordDecimal(value, locale) : ''));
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
                descriptionId={hintId}
                onChange={next => {
                    setText(next);
                    onChange(recordDecimalValue(next, locale));
                }}
            />
            <div id={hintId} className="field-hint">
                <p>
                    {t('plan.hold_range').replace('{min}', String(SL_HOLD_MIN)).replace('{max}', String(SL_HOLD_MAX))}
                </p>
                {Number.isFinite(value) && value >= SL_HOLD_MIN && value <= SL_HOLD_MAX && (
                    <p>
                        {t('sl.theta_approx')} {formatRecordDecimal(sublingualThetaFromHold(value).toFixed(3), locale)}
                    </p>
                )}
            </div>
        </div>
    );
};

export default HoldMinutes;
