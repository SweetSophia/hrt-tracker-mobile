import { expect, test } from '@playwright/test';
import { baseStorage, nowHours, seedStorage, type DoseEventFixture } from '../helpers';

test('History reveals a saved dose when its route differs from the active filter', async ({ page, context }) => {
    const oral = { id: 'existing-oral', route: 'oral', ester: 'EV', timeH: nowHours() - 1, doseMG: 1, extras: {} };
    const sublingual = { ...oral, id: 'existing-sublingual', route: 'sublingual', timeH: nowHours() - 2 };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([oral, sublingual]) }));
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByRole('button', { name: 'Sublingual', exact: true }).click();
    await expect(page.locator('[data-event-id="existing-oral"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Add dose', exact: true }).click();
    const form = page.locator('.disclosure[data-open="true"] form');
    await expect(form.getByRole('button', { name: 'Route Oral', exact: true })).toBeVisible();
    await form.getByLabel('Dose (mg)', { exact: true }).fill('2');
    await form.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const stored: DoseEventFixture[] = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('hrt-events') ?? '[]'),
    );
    const saved = stored.find(event => event.doseMG === 2);
    expect(saved).toMatchObject({ route: 'oral' });
    await expect(page.locator(`[data-event-id="${saved!.id}"] > button`)).toBeFocused();
});

test('switching route filters keeps an actively edited History row and its draft alive', async ({ page, context }) => {
    const oral = { id: 'existing-oral', route: 'oral', ester: 'EV', timeH: nowHours() - 1, doseMG: 1, extras: {} };
    const sublingual = { ...oral, id: 'existing-sublingual', route: 'sublingual', timeH: nowHours() - 2 };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([oral, sublingual]) }));
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();

    const oralRow = page.locator('[data-event-id="existing-oral"]');
    await oralRow.locator('> button').click();
    const amount = oralRow.getByLabel('Dose (mg)', { exact: true });
    await expect(amount).toHaveValue('1');
    await amount.fill('7');

    // Switching away to Sublingual and back to All preserves the mounted editor and draft.
    await page.getByRole('button', { name: 'Sublingual', exact: true }).click();
    await expect(amount).toBeVisible();
    await expect(amount).toHaveValue('7');
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(amount).toHaveValue('7');

    // Cancelling while filtered to Sublingual cleanly hides the oral row again.
    await page.getByRole('button', { name: 'Sublingual', exact: true }).click();
    await oralRow.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await expect(oralRow).toHaveCount(0);
    const stored: DoseEventFixture[] = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('hrt-events') ?? '[]'),
    );
    expect(stored.find(event => event.id === 'existing-oral')?.doseMG).toBe(1);
});

test('unchecked History selection control meets 3:1 non-text contrast on the light glass lens', async ({
    page,
    context,
}) => {
    const oral = { id: 'existing-oral', route: 'oral', ester: 'EV', timeH: nowHours() - 1, doseMG: 1, extras: {} };
    await seedStorage(context, baseStorage({ 'app-theme': 'light', 'hrt-events': JSON.stringify([oral]) }));
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByRole('button', { name: 'Select', exact: true }).click();

    const ratio = await page.locator('[data-event-id="existing-oral"] .check-dot').evaluate(el => {
        const tokens = getComputedStyle(document.documentElement);
        const ctx = document.createElement('canvas').getContext('2d')!;
        const paint = (color: string) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
        };
        const luminance = () => {
            const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
            const [r, g, b] = rgb.map(byte => {
                const c = byte / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        for (const token of ['--bg-canvas', '--orb-1', '--glass-lens']) paint(tokens.getPropertyValue(token));
        const bg = luminance();
        paint(getComputedStyle(el).borderTopColor);
        const border = luminance();
        return (Math.max(bg, border) + 0.05) / (Math.min(bg, border) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(3);
});
