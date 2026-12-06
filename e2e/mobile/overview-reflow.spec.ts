import { expect, test } from '@playwright/test';
import { baseStorage, nowHours, seedStorage } from '../helpers';

for (const [lang, all, e2Label, cpaLabel, labCta] of [
    ['en', 'All', 'Estradiol', 'CPA', 'Add a blood test'],
    ['zh', '全部', '雌二醇', '醋酸环丙孕酮', '添加血检结果'],
]) {
    test(`Overview readings, lab action, and chart range fit without collision at enlarged ${lang} text`, async ({
        page,
        context,
    }) => {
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

        // Verify the two readings stack cleanly instead of colliding and the lab action stays usable.
        const hero = main.locator('.glass-lens-hero');
        const primaryLabel = hero.locator('p', { hasText: e2Label }).first();
        const companionLabel = hero.locator('p', { hasText: cpaLabel }).first();
        const labButton = hero.getByRole('button', { name: labCta });
        await expect(labButton).toBeVisible();
        const [pBox, cBox, lBox] = await Promise.all([
            primaryLabel.boundingBox(),
            companionLabel.boundingBox(),
            labButton.boundingBox(),
        ]);
        expect(pBox!.width).toBeGreaterThanOrEqual(40);
        expect(cBox!.width).toBeGreaterThanOrEqual(24);
        expect(lBox!.width).toBeGreaterThanOrEqual(40);
        expect(lBox!.height).toBeGreaterThanOrEqual(16);
        const overlaps =
            pBox!.x < cBox!.x + cBox!.width &&
            pBox!.x + pBox!.width > cBox!.x &&
            pBox!.y < cBox!.y + cBox!.height &&
            pBox!.y + pBox!.height > cBox!.y;
        expect(overlaps).toBe(false);
        await labButton.click({ trial: true });

        await entireRange.click();
        await expect(entireRange).toHaveAttribute('aria-selected', 'true');
    });
}

test('Overview header stays pinned at the top of the scroller', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const dose = { id: 'primary', ester: 'E2', route: 'oral', timeH: nowHours() - 1, doseMG: 2, extras: {} };
    await seedStorage(
        context,
        baseStorage({
            'hrt-weight': '70',
            'hrt-events': JSON.stringify([dose, { ...dose, id: 'secondary', ester: 'CPA', doseMG: 12.5 }]),
        }),
    );
    await page.goto('/');
    const main = page.getByRole('main');
    const header = main.locator('.glass-bar').first();
    await expect(header).toBeVisible();
    await main.evaluate(el => {
        el.scrollTop = 160;
    });
    const scrolledTop = await main.evaluate(el => el.scrollTop);
    expect(scrolledTop).toBeGreaterThan(80);
    const [mainTop, headerTop] = await Promise.all([
        main.evaluate(el => el.getBoundingClientRect().top),
        header.evaluate(el => el.getBoundingClientRect().top),
    ]);
    expect(Math.abs(headerTop - mainTop)).toBeLessThanOrEqual(2);
});
