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
