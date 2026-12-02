import type { HelpCopyKey } from '../../i18n/helpCopy';

/** Where a help category is allowed to appear. */
export type HelpAudience = 'android-widgets' | 'everyone';

export interface HelpSection {
    id: string;
    titleKey: HelpCopyKey;
    bodyKey: HelpCopyKey;
}

/**
 * Crop name under src/assets/help, without a language or extension.
 * widgets.en.png and widgets.zh.png are the English and Simplified Chinese crops.
 */
export interface HelpScreenshot {
    topic: string;
    altKey: HelpCopyKey;
}

export interface HelpCategory {
    id: string;
    audience: HelpAudience;
    titleKey: HelpCopyKey;
    introKey: HelpCopyKey;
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
                bodyKey: 'help.widgets.add.body',
            },
            {
                id: 'medication-time',
                titleKey: 'help.widgets.medication-time.title',
                bodyKey: 'help.widgets.medication-time.body',
            },
            {
                id: 'morning-evening',
                titleKey: 'help.widgets.morning-evening.title',
                bodyKey: 'help.widgets.morning-evening.body',
            },
            {
                id: 'log',
                titleKey: 'help.widgets.log.title',
                bodyKey: 'help.widgets.log.body',
            },
            {
                id: 'review',
                titleKey: 'help.widgets.review.title',
                bodyKey: 'help.widgets.review.body',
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
