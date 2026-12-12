import type { HelpCopyKey } from '../../i18n/helpCopy';
import type { Lang } from '../../i18n/languages';
import type { PastDosesHelpCopyKey } from '../../i18n/pastDosesHelpCopy';
import type { TRANSLATIONS } from '../../i18n/translations';

export type HelpTextKey = HelpCopyKey | PastDosesHelpCopyKey;

/** Where a help category is allowed to appear. */
export type HelpAudience = 'android-widgets' | 'everyone';

export interface HelpSection {
    id: string;
    titleKey: HelpTextKey;
    bodyKeys: readonly HelpTextKey[];
    screenshot?: HelpScreenshot;
}

export interface HelpScreenshot {
    /** Crop name under src/assets/help, without the language or file extension. */
    topic: string;
    altKey: HelpTextKey;
    width: number;
    height: number;
    heightByLanguage?: Partial<Record<Lang, number>>;
}

export interface HelpCategory {
    id: string;
    audience: HelpAudience;
    titleKey: keyof typeof TRANSLATIONS.en;
    introKey: HelpTextKey;
    screenshot: HelpScreenshot | null;
    sections: readonly HelpSection[];
}

export interface HelpPlatform {
    androidWidgets: boolean;
}

export const WIDGET_SECTION_IDS = ['add', 'medication-time', 'morning-evening', 'log', 'review'] as const;

/** English and Simplified Chinese crops live in src/assets/help as widgets.en.png and widgets.zh.png. */
export const WIDGET_HELP_SCREENSHOT: HelpScreenshot = {
    topic: 'widgets',
    altKey: 'help.widgets.screenshot.alt',
    width: 800,
    height: 601,
};

export const HELP_CATEGORIES: readonly HelpCategory[] = [
    {
        id: 'widgets',
        audience: 'android-widgets',
        titleKey: 'help.widgets.title',
        introKey: 'help.widgets.intro',
        screenshot: WIDGET_HELP_SCREENSHOT,
        sections: [
            {
                id: 'add',
                titleKey: 'help.widgets.add.title',
                bodyKeys: ['help.widgets.add.body'],
            },
            {
                id: 'medication-time',
                titleKey: 'help.widgets.medication-time.title',
                bodyKeys: ['help.widgets.medication-time.body'],
            },
            {
                id: 'morning-evening',
                titleKey: 'help.widgets.morning-evening.title',
                bodyKeys: ['help.widgets.morning-evening.body'],
            },
            {
                id: 'log',
                titleKey: 'help.widgets.log.title',
                bodyKeys: ['help.widgets.log.body'],
            },
            {
                id: 'review',
                titleKey: 'help.widgets.review.title',
                bodyKeys: ['help.widgets.review.body'],
            },
        ],
    },
    {
        id: 'past-doses',
        audience: 'everyone',
        titleKey: 'history.past.title',
        introKey: 'help.past-doses.intro',
        screenshot: null,
        sections: [
            {
                id: 'past-doses-open',
                titleKey: 'help.past-doses.open.title',
                bodyKeys: ['help.past-doses.open.body'],
                screenshot: {
                    topic: 'past-doses-open',
                    altKey: 'help.past-doses.open.alt',
                    width: 780,
                    height: 740,
                    heightByLanguage: { de: 888, ru: 776, uk: 776, yue: 704, zh: 704, 'zh-TW': 704 },
                },
            },
            {
                id: 'past-doses-medication',
                titleKey: 'help.past-doses.medication.title',
                bodyKeys: ['help.past-doses.medication.body'],
            },
            {
                id: 'past-doses-schedule',
                titleKey: 'help.past-doses.schedule.title',
                bodyKeys: [
                    'help.past-doses.schedule.dates',
                    'help.past-doses.schedule.frequency',
                    'help.past-doses.schedule.periods',
                ],
                screenshot: {
                    topic: 'past-doses-schedule',
                    altKey: 'help.past-doses.schedule.alt',
                    width: 736,
                    height: 1644,
                    heightByLanguage: { de: 1680, ja: 1680, ko: 1680, ru: 1724, uk: 1724 },
                },
            },
            {
                id: 'past-doses-review',
                titleKey: 'help.past-doses.review.title',
                bodyKeys: [
                    'help.past-doses.review.occurrences',
                    'help.past-doses.review.overlaps',
                    'help.past-doses.review.patches',
                ],
                screenshot: {
                    topic: 'past-doses-review',
                    altKey: 'help.past-doses.review.alt',
                    width: 736,
                    height: 1264,
                    heightByLanguage: { ru: 1396, uk: 1396 },
                },
            },
            {
                id: 'past-doses-save',
                titleKey: 'help.past-doses.save.title',
                bodyKeys: ['help.past-doses.save.body', 'help.past-doses.save.undo'],
                screenshot: {
                    topic: 'past-doses-save',
                    altKey: 'help.past-doses.save.alt',
                    width: 736,
                    height: 544,
                    heightByLanguage: { ko: 500, yue: 500, zh: 500, 'zh-TW': 500 },
                },
            },
            {
                id: 'past-doses-reference',
                titleKey: 'help.past-doses.reference.title',
                bodyKeys: ['help.past-doses.reference.today', 'help.past-doses.reference.troubleshoot'],
            },
        ],
    },
];

export function visibleHelpCategories(
    categories: readonly HelpCategory[],
    platform: HelpPlatform,
): readonly HelpCategory[] {
    return categories.filter(
        category =>
            category.audience === 'everyone' || (category.audience === 'android-widgets' && platform.androidWidgets),
    );
}

/** Native Android app builds only. A mobile page opened in a browser does not count. */
export function helpPlatformFromRuntime(input: {
    buildTarget: 'web' | 'mobile';
    nativePlatform: boolean;
    os: string;
    widgetPlugin: boolean;
}): HelpPlatform {
    return {
        androidWidgets:
            input.buildTarget === 'mobile' && input.nativePlatform && input.os === 'android' && input.widgetPlugin,
    };
}
