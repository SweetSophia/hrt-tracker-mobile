import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    HELP_CATEGORIES,
    WIDGET_HELP_SCREENSHOT,
    WIDGET_SECTION_IDS,
    helpPlatformFromRuntime,
    visibleHelpCategories,
} from '../src/content/help/catalog';
import { parseHelpAssetPath, selectHelpScreenshot } from '../src/content/help/screenshots';
import { HELP_COPY, HELP_COPY_KEYS } from '../src/i18n/helpCopy';
import { LANG_CODES } from '../src/i18n/languages';
import { PAST_DOSES_HELP_COPY } from '../src/i18n/pastDosesHelpCopy';
import { TRANSLATIONS } from '../src/i18n/translations';

const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

describe('widget help', () => {
    const widgets = HELP_CATEGORIES.find(category => category.id === 'widgets');

    it('explains the widget as its own native category', () => {
        expect(widgets).toBeTruthy();
        expect(widgets?.audience).toBe('android-widgets');
        expect(widgets?.sections.map(section => section.id)).toEqual([...WIDGET_SECTION_IDS]);
        expect(widgets?.screenshot).toBe(WIDGET_HELP_SCREENSHOT);
    });

    it('shows widget help only in the native Android app', () => {
        expect(
            helpPlatformFromRuntime({ buildTarget: 'mobile', nativePlatform: true, os: 'android', widgetPlugin: true }),
        ).toEqual({
            androidWidgets: true,
        });
        expect(
            helpPlatformFromRuntime({ buildTarget: 'web', nativePlatform: true, os: 'android', widgetPlugin: true })
                .androidWidgets,
        ).toBe(false);
        expect(
            helpPlatformFromRuntime({ buildTarget: 'mobile', nativePlatform: false, os: 'android', widgetPlugin: true })
                .androidWidgets,
        ).toBe(false);
        expect(
            helpPlatformFromRuntime({ buildTarget: 'mobile', nativePlatform: true, os: 'ios', widgetPlugin: true })
                .androidWidgets,
        ).toBe(false);
        expect(
            helpPlatformFromRuntime({ buildTarget: 'mobile', nativePlatform: true, os: 'android', widgetPlugin: false })
                .androidWidgets,
        ).toBe(false);
        expect(visibleHelpCategories(HELP_CATEGORIES, { androidWidgets: false }).map(category => category.id)).toEqual([
            'past-doses',
        ]);
        expect(visibleHelpCategories(HELP_CATEGORIES, { androidWidgets: true }).map(category => category.id)).toEqual([
            'widgets',
            'past-doses',
        ]);
    });

    it('can add a later category without showing Android widget help on the web', () => {
        const later = {
            id: 'later',
            audience: 'everyone' as const,
            titleKey: 'help.title' as const,
            introKey: 'help.title' as const,
            screenshot: null,
            sections: [],
        };
        expect(
            visibleHelpCategories([...HELP_CATEGORIES, later], { androidWidgets: false }).map(category => category.id),
        ).toEqual(['past-doses', 'later']);
        expect(
            visibleHelpCategories([...HELP_CATEGORIES, later], { androidWidgets: true }).map(category => category.id),
        ).toEqual(['widgets', 'past-doses', 'later']);
    });

    it('chooses an English or Simplified Chinese crop and falls back to English', () => {
        expect(WIDGET_HELP_SCREENSHOT.topic).toBe('widgets');
        expect(WIDGET_HELP_SCREENSHOT.altKey).toBe('help.widgets.screenshot.alt');
        const assets = [
            { topic: 'widgets', lang: 'en', src: 'widgets.en.png' },
            { topic: 'widgets', lang: 'zh', src: 'widgets.zh.png' },
        ];
        expect(parseHelpAssetPath('src/assets/help/widgets.en.png')).toEqual({ topic: 'widgets', lang: 'en' });
        expect(parseHelpAssetPath('src/assets/help/widgets.zh-CN.png')).toEqual({ topic: 'widgets', lang: 'zh' });
        expect(parseHelpAssetPath('src/assets/help/widgets.zh-TW.png')).toEqual({ topic: 'widgets', lang: 'zh-TW' });
        expect(parseHelpAssetPath('guide.widgets.zh-CN.png')).toEqual({ topic: 'guide.widgets', lang: 'zh' });
        expect(parseHelpAssetPath('.zh-CN.png')).toBeNull();
        expect(parseHelpAssetPath('src/assets/help/widgets.png')).toBeNull();
        expect(selectHelpScreenshot(assets, 'widgets', 'en')).toBe('widgets.en.png');
        expect(selectHelpScreenshot(assets, 'widgets', 'zh')).toBe('widgets.zh.png');
        expect(selectHelpScreenshot(assets, 'widgets', 'zh-TW')).toBe('widgets.zh.png');
        expect(selectHelpScreenshot(assets, 'widgets', 'yue')).toBe('widgets.zh.png');
        expect(selectHelpScreenshot(assets, 'widgets', 'ja')).toBe('widgets.en.png');
        expect(
            selectHelpScreenshot([{ topic: 'widgets', lang: 'zh', src: 'widgets.zh.png' }], 'widgets', 'de'),
        ).toBeNull();
        expect(
            selectHelpScreenshot(
                [...assets, { topic: 'widgets', lang: 'zh-TW', src: 'widgets.zh-TW.png' }],
                'widgets',
                'zh-TW',
            ),
        ).toBe('widgets.zh-TW.png');
    });

    it('uses every help string from the catalog or the page title', () => {
        const used = new Set<string>(['help.title']);
        for (const category of HELP_CATEGORIES) {
            used.add(category.titleKey);
            used.add(category.introKey);
            if (category.screenshot) used.add(category.screenshot.altKey);
            for (const section of category.sections) {
                used.add(section.titleKey);
                for (const bodyKey of section.bodyKeys) used.add(bodyKey);
                if (section.screenshot) used.add(section.screenshot.altKey);
            }
        }
        expect(HELP_COPY_KEYS.filter(key => !used.has(key))).toEqual([]);
    });

    it.each(LANG_CODES)('uses the medication plan screen title in %s', locale => {
        expect(HELP_COPY[locale]['help.widgets.medication-time.body']).toContain(TRANSLATIONS[locale]['plan.title']);
    });

    it('authors natural help copy in every language and merges it into the packs', () => {
        expect(Object.keys(HELP_COPY).sort()).toEqual([...LANG_CODES].sort());
        const english = HELP_COPY.en;
        for (const locale of LANG_CODES) {
            for (const key of HELP_COPY_KEYS) {
                const value = HELP_COPY[locale][key];
                expect(value.trim(), locale + ' ' + key).toBeTruthy();
                expect(placeholders(value), locale + ' ' + key).toEqual(placeholders(english[key]));
                expect(value, locale + ' ' + key).not.toMatch(/[·•]/);
                expect(TRANSLATIONS[locale][key], locale + ' ' + key).toBe(value);
                if (locale !== 'en') expect(value, locale + ' ' + key).not.toBe(english[key]);
                if (key.endsWith('.title') || key === 'help.title') {
                    expect(value, locale + ' ' + key).not.toMatch(/[.。！!？?]$/);
                }
            }
        }
    });
});

describe('Add Past Doses help', () => {
    const article = HELP_CATEGORIES.find(category => category.id === 'past-doses')!;

    it('uses the wizard’s title and provides a translated article in every supported language', () => {
        expect(article.titleKey).toBe('history.past.title');
        const used = new Set([
            article.introKey,
            ...article.sections.flatMap(section => [
                section.titleKey,
                ...section.bodyKeys,
                ...(section.screenshot ? [section.screenshot.altKey] : []),
            ]),
        ]);
        const english = PAST_DOSES_HELP_COPY.en;
        const keys = Object.keys(english) as (keyof typeof english)[];
        expect([...used].sort()).toEqual([...keys].sort());
        for (const lang of LANG_CODES) {
            const copy = PAST_DOSES_HELP_COPY[lang];
            expect(Object.keys(copy).sort()).toEqual([...used].sort());
            for (const key of keys) {
                const value = copy[key];
                const label = `${lang} ${key}`;
                expect(value.trim(), label).toBeTruthy();
                if (lang !== 'en') expect(value, label).not.toBe(english[key]);
                if (key.endsWith('.title')) expect(value, label).not.toMatch(/[.。！!？?]$/);
            }
        }
    });

    it('provides a screenshot for each featured step in every supported language', () => {
        const assets = readdirSync('src/assets/help').flatMap(src => {
            const parsed = parseHelpAssetPath(src);
            return parsed ? [{ ...parsed, src }] : [];
        });
        const topics = article.sections.flatMap(section => (section.screenshot ? [section.screenshot.topic] : []));
        expect(topics).toEqual(['past-doses-open', 'past-doses-schedule', 'past-doses-review', 'past-doses-save']);
        for (const topic of topics) {
            for (const lang of LANG_CODES) {
                expect(selectHelpScreenshot(assets, topic, lang)).toBe(`${topic}.${lang}.webp`);
            }
        }
    });

    it.each(LANG_CODES)('names the controls that users see in %s', lang => {
        const labels = [
            [
                'help.past-doses.open.body',
                'nav.history',
                'btn.add',
                'history.past.title',
                'field.time',
                'quick_log.aria',
            ],
            ['help.past-doses.medication.body', 'onboarding.next'],
            ['help.past-doses.schedule.dates', 'history.past.start', 'history.past.end'],
            ['help.past-doses.schedule.frequency', 'history.past.interval'],
            ['help.past-doses.schedule.periods', 'history.past.add_period'],
            ['help.past-doses.review.occurrences', 'history.past.review_button', 'history.past.occurrences'],
            [
                'help.past-doses.review.overlaps',
                'history.past.conflict',
                'history.past.include',
                'history.past.skip_conflict',
                'history.past.omit',
            ],
            ['help.past-doses.review.patches', 'history.past.set_removal'],
            [
                'help.past-doses.save.body',
                'history.past.save',
                'history.past.view_history',
                'history.past.reconstructed',
            ],
            ['help.past-doses.save.undo', 'plan.undo'],
            ['help.past-doses.reference.troubleshoot', 'history.past.refresh'],
        ] as const;
        // Cantonese shares some controls with the Traditional Chinese pack.
        const pack: Record<string, string> = TRANSLATIONS[lang];
        const fallback: Record<string, string> = lang === 'yue' ? TRANSLATIONS['zh-TW'] : TRANSLATIONS.en;
        for (const [key, ...controls] of labels) {
            for (const control of controls) {
                expect(PAST_DOSES_HELP_COPY[lang][key], key).toContain(pack[control] ?? fallback[control]);
            }
        }
    });
});
