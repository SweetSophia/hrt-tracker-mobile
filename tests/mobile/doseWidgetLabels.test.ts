import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANG_CODES, type Lang } from '../../src/i18n/languages';
import { TRANSLATIONS } from '../../src/i18n/translations';
import { doseWidgetLabels } from '../../src/platform/contracts/doseWidgets';

const ANDROID_VALUES: Record<Lang, string> = {
    en: 'values',
    zh: 'values-zh-rCN',
    'zh-TW': 'values-zh-rTW',
    yue: 'values-b+yue',
    de: 'values-de',
    ja: 'values-ja',
    ko: 'values-ko',
    tr: 'values-tr',
    ru: 'values-ru',
    uk: 'values-uk',
};

describe('widget setup labels', () => {
    it.each(LANG_CODES)('matches the Android fallbacks and names the medication plan screen in %s', locale => {
        const pack: Record<string, string> = TRANSLATIONS[locale];
        const labels = doseWidgetLabels(key => pack[key]);
        for (const [label, value] of Object.entries(labels)) expect(value, label).toMatch(/\S/);
        const path = new URL(
            `../../android/app/src/main/res/${ANDROID_VALUES[locale]}/dose_widget_strings.xml`,
            import.meta.url,
        );
        const resources = readFileSync(path, 'utf8');

        expect(labels.configure).toBe(resources.match(/<string name="widget_configure">([^<]+)<\/string>/)?.[1]);
        expect(labels.emptyHint).toBe(resources.match(/<string name="widget_empty">([^<]+)<\/string>/)?.[1]);
        expect(labels.emptyHint).toContain(pack['plan.title']);
        expect(labels.choose).toBe(resources.match(/<string name="widget_choose">([^<]+)<\/string>/)?.[1]);
        expect(labels.quickLog).toBe(resources.match(/<string name="widget_quick_log">([^<]+)<\/string>/)?.[1]);
        expect(labels.logNext).toBe(resources.match(/<string name="widget_log_next">([^<]+)<\/string>/)?.[1]);
        expect(labels.quickRest).toBe(resources.match(/<string name="widget_quick_rest">([^<]+)<\/string>/)?.[1]);
    });
});
