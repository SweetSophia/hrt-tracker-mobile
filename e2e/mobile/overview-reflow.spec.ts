import { expect, test } from '@playwright/test';
import { baseStorage, nowHours, seedStorage } from '../helpers';

for (const [lang, all] of [
    ['en', 'All'],
    ['zh', '全部'],
]) {
    test(`Overview readings and chart range fit with enlarged ${lang} text`, async ({ page, context }) => {
        await page.setViewportSize({ width: 360, height: 800 });
        const dose = { id: 'primary', ester: 'E2', route: 'oral', timeH: nowHours() - 1, doseMG: 2, extras: {} };
        await seedStorage(
            context,
            baseStorage({
                'hrt-lang': lang,
                'hrt-weight': '70',
                'hrt-events': JSON.stringify([dose, { ...dose, id: 'secondary', ester: 'CPA', doseMG: 12.5 }]),
            }),
        );
        await page.goto('/');
        const main = page.getByRole('main');
        const entireRange = main.getByRole('tab', { name: all, exact: true });
        await expect(entireRange).toBeVisible();
        await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await entireRange.click();
        await expect(entireRange).toHaveAttribute('aria-selected', 'true');
    });
}
