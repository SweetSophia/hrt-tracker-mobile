import { parseHelpAssetPath, selectHelpScreenshot, type HelpAsset } from './screenshots';

const files = import.meta.glob('../../assets/help/*.{png,webp,jpg,jpeg}', {
    eager: true,
    query: '?url',
    import: 'default',
}) as Record<string, string>;

const assets: HelpAsset[] = Object.entries(files).flatMap(([path, src]) => {
    const parsed = parseHelpAssetPath(path);
    return parsed ? [{ ...parsed, src }] : [];
});

export function helpTopicImage(topic: string, lang: string): string | null {
    return selectHelpScreenshot(assets, topic, lang);
}
