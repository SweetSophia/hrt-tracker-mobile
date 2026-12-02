export interface HelpAsset {
    topic: string;
    lang: string;
    src: string;
}

/** widgets.zh-TW.png stays zh-TW. widgets.zh-CN.png is the Simplified Chinese crop. */
export function parseHelpAssetPath(path: string): { topic: string; lang: string } | null {
    const file = path.split('/').pop() ?? '';
    const match = /^(.+)\.([A-Za-z]{2}(?:-[A-Za-z0-9]+)?)\.(png|webp|jpe?g)$/i.exec(file);
    if (!match) return null;
    const lang = match[2] === 'zh-CN' ? 'zh' : match[2];
    return { topic: match[1], lang };
}

/** Exact language, then the Simplified Chinese crop for Chinese languages, then English. */
export function screenshotLangFallbacks(lang: string): string[] {
    const chain = [lang];
    if (lang !== 'zh' && (lang === 'zh-TW' || lang === 'yue')) chain.push('zh');
    if (!chain.includes('en')) chain.push('en');
    return chain;
}

export function selectHelpScreenshot(assets: readonly HelpAsset[], topic: string, lang: string): string | null {
    const mine = assets.filter(asset => asset.topic === topic);
    for (const code of screenshotLangFallbacks(lang)) {
        const found = mine.find(asset => asset.lang === code);
        if (found) return found.src;
    }
    return null;
}
