import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_THEMES } from '../src/constants';
import { PK_SANDBOX_MODELS } from '../src/domain/pkSandbox';
import { Route } from '../src/domain/types';
import { APPEARANCE_COPY } from '../src/i18n/appearanceCopy';
import { DOSE_WIDGET_COPY } from '../src/i18n/doseWidgetCopy';
import { HELP_COPY } from '../src/i18n/helpCopy';
import { LANG_CODES, type Lang } from '../src/i18n/languages';
import { DE } from '../src/i18n/locales/de';
import { MOBILE_CREDIT_KEYS, MOBILE_CREDITS } from '../src/i18n/mobileCredits';
import { REGIMEN_FORMS } from '../src/i18n/regimenForms';
import { REPORT_COPY, REPORT_COPY_KEYS } from '../src/i18n/reportCopy';
import { getShareCopy, type ShareCopy } from '../src/i18n/share';
import { TRANSLATIONS } from '../src/i18n/translations';
import { TR_CALIBRATION_ROUTES } from '../src/i18n/trCalibrationRoutes';

// A language pack may start from another one with a spread, but a spread
// further down overwrites every key written above it. That is how the Turkish
// strings added in 1.5.1, the F2F how-to among them, reached readers in English.
// The packs live one file per locale under src/i18n/locales now, and
// src/i18n/translations.ts composes them, so the rule is checked in the
// aggregator and in every locale file that holds a pack.

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const localeDir = 'src/i18n/locales';
const packFiles = ['src/i18n/translations.ts', ...LANG_CODES.map(code => `${localeDir}/${code}.ts`)];
const packSources = packFiles.map(packPath => ({
    path: packPath,
    lines: readFileSync(resolve(root, packPath), 'utf8').split('\n'),
}));
const packSource = (packPath: string) => packSources.find(source => source.path === packPath)?.lines.join('\n') ?? '';
const locales = Object.keys(TRANSLATIONS) as (keyof typeof TRANSLATIONS)[];
const administrationRoutes = Object.values(Route).filter(route => route !== Route.patchRemove);
const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

// Plan and Forecast show standalone route names. Drug-and-route phrases live in src/i18n/regimenForms.ts.
// After a drug name, German uses “zur Injektion” for “Injektion”, “zum Einnehmen” for “Oral”
// and “zur sublingualen Anwendung” for “Sublingual”.
// German and English share the standalone spellings “Oral”, “Sublingual”, “Gel” and “Pellet”.
const standaloneRouteLabels: Record<Lang, Record<Exclude<Route, Route.patchRemove>, string>> = {
    zh: {
        sc: '皮下注射',
        nasal: '鼻喷',
        pellet: '皮下埋植',
        injection: '肌肉注射',
        oral: '口服',
        sublingual: '舌下',
        gel: '凝胶',
        patchApply: '贴片',
    },
    'zh-TW': {
        sc: '皮下注射',
        nasal: '鼻噴',
        pellet: '皮下植入',
        injection: '肌肉注射',
        oral: '口服',
        sublingual: '舌下',
        gel: '凝膠',
        patchApply: '貼片',
    },
    yue: {
        sc: '皮下注射',
        nasal: '噴鼻劑',
        pellet: '皮下植入劑',
        injection: '肌肉注射',
        oral: '口服',
        sublingual: '舌下',
        gel: '凝膠',
        patchApply: '貼片',
    },
    en: {
        sc: 'Subcutaneous injection',
        nasal: 'Nasal spray',
        pellet: 'Pellet',
        injection: 'Injection',
        oral: 'Oral',
        sublingual: 'Sublingual',
        gel: 'Gel',
        patchApply: 'Patch',
    },
    de: {
        sc: 'Subkutane Injektion',
        nasal: 'Nasenspray',
        pellet: 'Pellet',
        injection: 'Injektion',
        oral: 'Oral',
        sublingual: 'Sublingual',
        gel: 'Gel',
        patchApply: 'Pflaster',
    },
    ja: {
        sc: '皮下注射',
        nasal: '点鼻',
        pellet: 'ペレット',
        injection: '筋注',
        oral: '経口',
        sublingual: '舌下',
        gel: 'ジェル',
        patchApply: 'パッチ',
    },
    ko: {
        sc: '피하 주사',
        nasal: '비강 스프레이',
        pellet: '펠릿',
        injection: '주사',
        oral: '경구',
        sublingual: '설하',
        gel: '젤',
        patchApply: '패치',
    },
    tr: {
        sc: 'Deri altı enjeksiyon',
        nasal: 'Burun spreyi',
        pellet: 'Pelet',
        injection: 'Enjeksiyon',
        oral: 'Ağızdan',
        sublingual: 'Dil altı',
        gel: 'Jel',
        patchApply: 'Yama',
    },
    ru: {
        sc: 'Подкожная инъекция',
        nasal: 'Назальный спрей',
        pellet: 'Имплант',
        injection: 'Инъекция',
        oral: 'Перорально',
        sublingual: 'Сублингвально',
        gel: 'Гель',
        patchApply: 'Пластырь',
    },
    uk: {
        sc: 'Підшкірна ін’єкція',
        nasal: 'Назальний спрей',
        pellet: 'Імплант',
        injection: 'Ін’єкція',
        oral: 'Перорально',
        sublingual: 'Сублінгвально',
        gel: 'Гель',
        patchApply: 'Пластир',
    },
};

describe('language packs', () => {
    it('spread a base pack only before their own strings', () => {
        const late = packSources.flatMap(({ path, lines }) =>
            lines.flatMap((line, i) => {
                if (!/^\s*\.\.\./.test(line)) return [];
                let before = i - 1;
                while (before >= 0 && lines[before].trim() === '') before--;
                const previous = lines[before].trim();
                return previous.endsWith('{') || previous.startsWith('...') ? [] : [`${path}:${i + 1}: ${line.trim()}`];
            }),
        );
        expect(late, 'a pack may only spread a base before its own strings').toEqual([]);
    });

    it('exposes the mobile credit copy in every supported locale', () => {
        for (const locale of Object.keys(MOBILE_CREDITS) as (keyof typeof MOBILE_CREDITS)[]) {
            for (const key of MOBILE_CREDIT_KEYS) {
                expect(TRANSLATIONS[locale][key]).toBe(MOBILE_CREDITS[locale][key]);
                expect(TRANSLATIONS[locale][key].trim()).toBeTruthy();
            }
        }
    });

    it('has a label for every display mode in each supported locale', () => {
        for (const locale of locales) {
            for (const mode of APP_THEMES) {
                const key = `theme.${mode}` as const;
                expect(TRANSLATIONS[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
            }
        }
    });

    it('labels every route in the dose form and History in every supported language', () => {
        for (const locale of locales) {
            const pack: Record<string, string> = TRANSLATIONS[locale];
            for (const route of Object.values(Route)) {
                const key = `route.${route}`;
                expect(pack[key]?.trim(), `${locale} ${key}`).toBeTruthy();
                expect(pack[key]).not.toBe(key);
            }
        }
    });

    it('labels every route that can have a per-route calibration factor', () => {
        for (const locale of locales) {
            const pack: Record<string, string> = TRANSLATIONS[locale];
            for (const route of administrationRoutes) {
                const key = `cal.route.${route}`;
                expect(pack[key]?.trim(), `${locale} ${key}`).toBeTruthy();
                expect(pack[key]).not.toBe(key);
            }
        }
    });

    it.each(locales)('names every administration route on its own in %s', locale => {
        const pack: Record<string, string> = TRANSLATIONS[locale];
        for (const route of administrationRoutes) {
            const key = `regimen.route.${route}`;
            expect(pack[key], `${locale} standalone ${key}`).toBe(standaloneRouteLabels[locale][route]);
        }
    });

    it('ships a complete drug-and-dose phrase for every administration route in every language', () => {
        const en: Record<string, string> = TRANSLATIONS.en;
        for (const lang of locales) {
            const pack: Record<string, string> = TRANSLATIONS[lang];
            for (const route of administrationRoutes) {
                const key = `regimen.form.${route}`;
                const slots = pack[key]?.match(/\{(?:drug|dose)\}|[{}]/g);
                expect(slots, `${lang} ${key}`).toEqual(['{drug}', '{dose}']);
                if (lang !== 'en') expect(pack[key], `${lang} ${key}`).not.toBe(en[key]);
            }
        }
    });

    it('keeps Turkish route labels in dose entry, the PK calculator, and Calibration', () => {
        const doseKeys = Object.values(Route).map(route => `route.${route}`);
        const calculatorKeys = PK_SANDBOX_MODELS.map(model => `pk_calc.route.${model.route}`);
        const calibrationKeys = administrationRoutes.map(route => `cal.route.${route}`);
        const tr: Record<string, string> = TRANSLATIONS.tr;
        const en: Record<string, string> = TRANSLATIONS.en;
        const displayedCalibration = Object.fromEntries(calibrationKeys.map(key => [key, tr[key]]));
        expect(displayedCalibration).toStrictEqual(TR_CALIBRATION_ROUTES);
        for (const key of new Set([...doseKeys, ...calculatorKeys, ...calibrationKeys])) {
            const label = tr[key]?.trim();
            expect(label, `tr ${key}`).toBeTruthy();
            expect(label, `tr ${key}`).not.toBe(key);
            // The Turkish translator can choose the same word as English for the oral calibration factor.
            if (key !== 'cal.route.oral') expect(label, `tr ${key}`).not.toBe(en[key]);
        }
    });

    it('keep the Turkish strings written for the F2F how-to', () => {
        const tr = TRANSLATIONS.tr as Record<string, string>;
        const en = TRANSLATIONS.en as Record<string, string>;
        expect(tr['f2f.guide']).toBe('Nasıl kullanılır');
        for (const key of ['f2f.step_export_desc', 'f2f.step_import_hint', 'f2f.step_encrypt_hint']) {
            expect(tr[key]).not.toBe(en[key]);
        }
    });
});

describe('loading copy', () => {
    for (const lang of locales) {
        it(`${lang} has a loading label`, () => {
            const pack = TRANSLATIONS[lang] as Record<string, string>;
            expect(pack['common.loading']).toBeTruthy();
        });
    }
});

describe('age model copy', () => {
    for (const lang of locales) {
        it(`${lang} has age band and warning copy`, () => {
            const pack = TRANSLATIONS[lang] as Record<string, string>;
            expect(pack['age.band']).toContain('{range}');
            expect(pack['age.warning.minor']).toBeTruthy();
            expect(pack['age.warning.prepubertal']).toBeTruthy();
            if (lang === 'en') {
                expect(pack['age.warning.prepubertal']).toContain('not a dosing recommendation');
            }
            expect(pack['age.warning.extrapolated']).toBeTruthy();
            expect(pack['age.explain']).toContain('{ref}');
        });
    }
});

describe('complete language packs', () => {
    const en = TRANSLATIONS.en as Record<string, string>;
    const authored = {
        de: {
            ...DE,
            ...MOBILE_CREDITS.de,
            ...APPEARANCE_COPY.de,
            ...REGIMEN_FORMS.de,
            ...REPORT_COPY.de,
            ...HELP_COPY.de,
            ...DOSE_WIDGET_COPY.de,
        },
        ru: TRANSLATIONS.ru,
        uk: TRANSLATIONS.uk,
    };

    for (const [lang, directCopy] of Object.entries(authored)) {
        const pack: Record<string, string> = directCopy;

        it(`${lang} authors nonempty text for every English key and no others`, () => {
            expect(Object.keys(en).filter(k => !pack[k]?.trim())).toEqual([]);
            expect(Object.keys(pack).filter(k => !(k in en))).toEqual([]);
        });

        it(`${lang} keeps each string's placeholders`, () => {
            const off = Object.keys(en).filter(k => placeholders(en[k]).join() !== placeholders(pack[k] ?? '').join());
            expect(off).toEqual([]);
        });
    }

    it('ships the German pack exactly as authored', () => {
        expect(TRANSLATIONS.de).toEqual(authored.de);
    });
});

describe('dose reminder copy', () => {
    // Check these explicitly because some locales inherit keys from English.
    // Every pack has to author them itself: `yue` spreads ZH_TW and `tr`
    // spreads EN_BASE, so a key a pack only inherits would reach its reader
    // in the other language. The wording stays the translator's — two
    // languages may well choose the same words — but the ownership is not
    // optional.
    const reminderCopy = [
        'storage.save_failed',
        'storage.retry_save',
        'storage.retry',
        'doseReminder.title',
        'doseReminder.description',
        'doseReminder.blocked',
        'doseReminder.approximate',
        'doseReminder.allowExact',
        'doseReminder.notificationsSettings',
        'doseReminder.settingsUnavailable',
        'doseReminder.retry',
        'doseReminder.cleanupRetry',
        'doseReminder.partialSchedule',
        'doseReminder.notificationTitle',
        'doseReminder.notificationBody',
        'doseReminder.channel',
        'doseReminder.confirm',
        'doseReminder.stale',
        'doseReminder.pending',
        'doseReminder.cleanupPending',
    ];

    it.each(locales)('authors the reminder copy in %s', locale => {
        const pack: Record<string, string> = TRANSLATIONS[locale];
        const source = packSource(`${localeDir}/${locale}.ts`);
        for (const key of reminderCopy) {
            expect(pack[key]?.trim(), `${locale} ${key}`).toBeTruthy();
            expect(source, `${locale} ${key} is inherited, not authored`).toContain(`'${key}':`);
        }
    });

    it('keeps each reminder string’s placeholders', () => {
        const english: Record<string, string> = TRANSLATIONS.en;
        for (const locale of locales) {
            const pack: Record<string, string> = TRANSLATIONS[locale];
            for (const key of reminderCopy) {
                expect(placeholders(pack[key] ?? ''), `${locale} ${key}`).toEqual(placeholders(english[key] ?? ''));
            }
        }
    });

    it('names the cleanup action in English', () => {
        expect(TRANSLATIONS.en['doseReminder.cleanupRetry']).toBe('Retry cleanup');
    });
});

describe('report copy', () => {
    const reportLocales = Object.keys(REPORT_COPY) as (keyof typeof REPORT_COPY)[];

    it('ships every report string in every supported locale', () => {
        expect(reportLocales.sort()).toEqual([...locales].sort());
        for (const locale of reportLocales) {
            for (const key of REPORT_COPY_KEYS) {
                expect(REPORT_COPY[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
            }
        }
    });

    it('keeps each report string’s placeholders', () => {
        const en = REPORT_COPY.en;
        for (const locale of reportLocales) {
            const off = REPORT_COPY_KEYS.filter(
                key => placeholders(en[key]).join() !== placeholders(REPORT_COPY[locale][key]).join(),
            );
            expect(off, `${locale} placeholders`).toEqual([]);
        }
    });

    it('merges into the language packs the interface reads', () => {
        for (const locale of reportLocales) {
            for (const key of REPORT_COPY_KEYS) {
                expect(TRANSLATIONS[locale][key], `${locale} ${key}`).toBe(REPORT_COPY[locale][key]);
            }
        }
    });

    it.each(['zh-TW', 'yue'] as const)('uses the Overview tab name in the %s estimate hint', locale => {
        const pack = TRANSLATIONS[locale];
        expect(pack['report.estimate_hint']).toContain(pack['nav.home']);
    });

    it('does not leave a locale reading as English', () => {
        for (const locale of reportLocales) {
            if (locale === 'en') continue;
            const identical = REPORT_COPY_KEYS.filter(key => REPORT_COPY[locale][key] === REPORT_COPY.en[key]);
            expect(identical.length, `${locale} reuses ${identical.join(', ')}`).toBeLessThan(
                REPORT_COPY_KEYS.length / 2,
            );
        }
    });

    it('counts without a plural noun after the number', () => {
        for (const locale of reportLocales) {
            expect(REPORT_COPY[locale]['report.counts'], locale).toContain('{doses}');
            expect(REPORT_COPY[locale]['report.counts'], locale).toContain('{labs}');
        }
    });
});

it('German share copy stays distinct from English and keeps every placeholder', () => {
    const en = getShareCopy('en');
    const de = getShareCopy('de');
    // 'Live' is the same badge word in both languages.
    const sharedBadge = new Set<keyof ShareCopy>(['liveBadge']);
    for (const key of Object.keys(en) as (keyof ShareCopy)[]) {
        expect(de[key].trim(), key).toBeTruthy();
        expect(placeholders(de[key]), key).toEqual(placeholders(en[key]));
        if (!sharedBadge.has(key)) expect(de[key], key).not.toBe(en[key]);
    }
});
