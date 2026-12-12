import { expect, test } from '@playwright/test';
import { LANG_CODES } from '../../src/i18n/languages';
import { PAST_DOSES_HELP_COPY } from '../../src/i18n/pastDosesHelpCopy';
import { TRANSLATIONS } from '../../src/i18n/translations';
import { baseStorage, seedStorage } from '../helpers';

test.use({ viewport: { width: 360, height: 760 } });

for (const lang of LANG_CODES) {
    test(`opens the Add Past Doses help article in ${lang}`, async ({ context, page }) => {
        await seedStorage(context, baseStorage({ 'hrt-lang': lang }));
        const copy = TRANSLATIONS[lang];
        const title = copy['history.past.title'];
        const help = copy['help.title'];
        await page.goto('/');
        await page.getByRole('button', { name: copy['nav.settings'], exact: true }).click();
        await page.getByRole('button', { name: `${help} ${title}`, exact: true }).click();
        await page.getByRole('button', { name: title, exact: true }).click();

        const article = page.getByRole('article');
        await expect(article).toContainText(PAST_DOSES_HELP_COPY[lang]['help.past-doses.intro']);
        await expect(article.getByRole('heading', { level: 2 })).toHaveCount(6);
        const images = article.getByRole('img');
        await expect(images).toHaveCount(4);
        for (const image of await images.all()) {
            await image.scrollIntoViewIfNeeded();
            await expect(image).toHaveAttribute('src', new RegExp(`\\.${lang}(?:-[^/]+)?\\.webp$`));
            await expect(image).not.toHaveAttribute('alt', '');
            const dimensions = await image.evaluate(async (img: HTMLImageElement) => {
                await img.decode();
                return { width: img.naturalWidth, height: img.naturalHeight };
            });
            await expect(image).toHaveAttribute('width', String(dimensions.width));
            await expect(image).toHaveAttribute('height', String(dimensions.height));
        }

        const back = page.getByRole('heading', { level: 1 }).getByRole('button');
        await expect(back).toContainText(title);
        await back.click();
        await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
    });
}
