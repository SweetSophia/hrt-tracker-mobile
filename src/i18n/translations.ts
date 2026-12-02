/**
 * Assemble the language modules and their shared mobile copy.
 * LanguageContext owns the lookup fallback order.
 */
import type { Lang } from './languages';
import { APPEARANCE_COPY } from './appearanceCopy';
import { HELP_COPY } from './helpCopy';
import { DOSE_WIDGET_COPY } from './doseWidgetCopy';
import { MOBILE_CREDITS } from './mobileCredits';
import { REGIMEN_FORMS } from './regimenForms';
import { REPORT_COPY } from './reportCopy';
import { DE } from './locales/de';
import { EN, EN_BASE } from './locales/en';
import { JA } from './locales/ja';
import { KO } from './locales/ko';
import { RU } from './locales/ru';
import { TR } from './locales/tr';
import { UK } from './locales/uk';
import { YUE } from './locales/yue';
import { ZH } from './locales/zh';
import { ZH_TW } from './locales/zh-TW';

export type { Lang };

export const TRANSLATIONS_BASE = {
    zh: ZH,
    en: EN_BASE,
} as const;

export const TRANSLATIONS = {
    zh: {
        ...TRANSLATIONS_BASE.zh,
        ...MOBILE_CREDITS.zh,
        ...APPEARANCE_COPY.zh,
        ...REGIMEN_FORMS.zh,
        ...REPORT_COPY.zh,
        ...HELP_COPY.zh,
        ...DOSE_WIDGET_COPY.zh,
    },
    'zh-TW': {
        ...ZH_TW,
        ...MOBILE_CREDITS['zh-TW'],
        ...APPEARANCE_COPY['zh-TW'],
        ...REGIMEN_FORMS['zh-TW'],
        ...REPORT_COPY['zh-TW'],
        ...HELP_COPY['zh-TW'],
        ...DOSE_WIDGET_COPY['zh-TW'],
    },
    yue: YUE,
    en: EN,
    de: {
        ...DE,
        ...MOBILE_CREDITS.de,
        ...APPEARANCE_COPY.de,
        ...REGIMEN_FORMS.de,
        ...REPORT_COPY.de,
        ...HELP_COPY.de,
        ...DOSE_WIDGET_COPY.de,
    },
    ja: JA,
    ko: KO,
    tr: TR,
    ru: {
        ...RU,
        ...MOBILE_CREDITS.ru,
        ...APPEARANCE_COPY.ru,
        ...REGIMEN_FORMS.ru,
        ...REPORT_COPY.ru,
        ...HELP_COPY.ru,
        ...DOSE_WIDGET_COPY.ru,
    },
    uk: {
        ...UK,
        ...MOBILE_CREDITS.uk,
        ...APPEARANCE_COPY.uk,
        ...REGIMEN_FORMS.uk,
        ...REPORT_COPY.uk,
        ...HELP_COPY.uk,
        ...DOSE_WIDGET_COPY.uk,
    },
} as const satisfies Record<Lang, Record<string, string>>;
