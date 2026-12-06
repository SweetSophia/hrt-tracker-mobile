import { describe, expect, it } from 'vitest';
import { resolveConfig } from 'vite';
import { LANG_CODES } from '../../src/i18n/languages';
import { getShareCopy } from '../../src/i18n/share';
import { TRANSLATIONS } from '../../src/i18n/translations';
import { createAppConfig } from '../../vite.config';

describe('installed app branding', () => {
    it.each(LANG_CODES)('uses the localized app name in update, calendar, and sharing text in %s', lang => {
        const copy = TRANSLATIONS[lang];
        for (const key of ['androidUpdate.available', 'androidUpdate.downloading', 'androidUpdate.saved'] as const) {
            expect(copy[key], key).toContain(copy['app.title']);
            expect(copy[key], key).toContain('{version}');
        }
        expect(copy['plan.calendar_note']).toContain(copy['app.title']);
        expect(getShareCopy(lang).liveSnapshotNote).toContain(copy['app.title']);
    });

    it.each(['zh', 'zh-TW', 'yue'] as const)('keeps Chinese brand spacing natural in %s', lang => {
        const copy = TRANSLATIONS[lang];
        const updates = [
            copy['androidUpdate.available'],
            copy['androidUpdate.downloading'],
            copy['androidUpdate.saved'],
        ];
        for (const text of updates) expect(text).toContain('喵值 {version}');
        for (const text of [...updates, copy['plan.calendar_note'], getShareCopy(lang).liveSnapshotNote]) {
            expect(text).not.toMatch(/\p{Script=Han}\s+喵值|喵值\s+\p{Script=Han}/u);
        }
    });

    it.each(['/', '/tracker/'])('emits localized install names and updated icons under %s', async base => {
        const web = createAppConfig('web')({ command: 'build', mode: 'production' });
        const config = await resolveConfig({ ...web, configFile: false, base }, 'build');
        const pwa = config.plugins.find(plugin => plugin.name === 'vite-plugin-pwa')!;
        const bundle: Record<string, { source: string }> = {};
        pwa.api.generateBundle(bundle);
        const manifest = JSON.parse(bundle['manifest.webmanifest'].source);
        expect(manifest.id ?? manifest.start_url).toBe(base);
        expect(manifest.scope).toBe(base);
        expect(manifest.name).toBe('MiaoTracker');
        expect(manifest.short_name).toBe('MiaoTracker');
        for (const lang of ['zh', 'zh-TW', 'yue']) {
            expect(manifest.name_localized?.[lang], lang).toBe('喵值');
            expect(manifest.short_name_localized?.[lang], lang).toBe('喵值');
        }
        // Chromium compares icon URLs when updating an existing installation.
        const oldIcons = ['pwa-192x192.png', 'pwa-512x512.png'];
        expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(
            expect.arrayContaining(['192x192', '512x512']),
        );
        for (const icon of manifest.icons) expect(oldIcons).not.toContain(icon.src);
    });
});
