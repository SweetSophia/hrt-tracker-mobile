import { expect, test } from '@playwright/test';
import { baseStorage, seedStorage } from '../helpers';

test('Escape can dismiss Quick Log before the dose form finishes loading', async ({ context, page }) => {
    let releaseChunk!: () => void;
    const pendingChunk = new Promise<void>(resolve => {
        releaseChunk = resolve;
    });
    await page.route('**/assets/DoseForm-*.js', async route => {
        await pendingChunk;
        await route.continue();
    });
    await seedStorage(context, baseStorage());
    await page.goto('/');
    const open = page.getByRole('button', { name: 'Quick log dose', exact: true });
    await open.click();

    try {
        const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
        await expect(form.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible({ timeout: 3000 });
        await page.keyboard.press('Escape');
        await expect(form).toHaveCount(0);
        await expect(open).toBeFocused();
    } finally {
        releaseChunk();
    }

    await open.click();
    await expect(
        page
            .getByRole('dialog', { name: 'Add dose', exact: true })
            .getByRole('textbox', { name: 'Dose (mg)', exact: true }),
    ).toBeVisible();
});

test('Escape can dismiss the wizard while its code loads and keep the Quick Log draft', async ({ context, page }) => {
    let releaseChunk!: () => void;
    const pendingChunk = new Promise<void>(resolve => {
        releaseChunk = resolve;
    });
    await page.route('**/assets/PastDoseWizard-*.js', async route => {
        await pendingChunk;
        await route.continue();
    });
    await seedStorage(context, baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const dose = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await dose.fill('1.75');
    const launch = form.getByRole('button', { name: 'Add past doses', exact: true });
    await launch.click();

    try {
        const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
        await expect(wizard.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible({ timeout: 3000 });
        await page.keyboard.press('Escape');
        await expect(dose).toHaveValue('1.75');
        await expect(launch).toBeFocused();
    } finally {
        releaseChunk();
    }

    await launch.click();
    await expect(page.getByTestId('past-dose-wizard')).toHaveAttribute('data-step', 'medication');
});
