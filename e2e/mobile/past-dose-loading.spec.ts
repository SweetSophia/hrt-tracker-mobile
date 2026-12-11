import { expect, test, type Page } from '@playwright/test';
import { baseStorage, seedStorage } from '../helpers';

const doseFormChunk = '**/assets/DoseForm-*.js';
const wizardChunk = '**/assets/PastDoseWizard-*.js';
const loadError = 'The app hit an unexpected error. Try reloading the page.';

async function delayChunk(page: Page, pattern: string) {
    let releaseChunk!: (fail?: boolean) => void;
    const pendingChunk = new Promise<boolean | undefined>(resolve => {
        releaseChunk = resolve;
    });
    await page.route(pattern, async route => {
        if (await pendingChunk) await route.abort();
        else await route.continue();
    });
    return releaseChunk;
}

test.beforeEach(async ({ context }) => {
    await seedStorage(context, baseStorage());
});

test('Escape can dismiss Quick Log before the dose form finishes loading', async ({ page }) => {
    const releaseChunk = await delayChunk(page, doseFormChunk);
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

test('Escape can dismiss the wizard while its code loads and keep the Quick Log draft', async ({ page }) => {
    const releaseChunk = await delayChunk(page, wizardChunk);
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

test('a late dose-form failure leaves the page intact and Quick Log can recover with Reload', async ({ page }) => {
    const releaseChunk = await delayChunk(page, doseFormChunk);
    await page.goto('/');
    const documentStart = await page.evaluate(() => performance.timeOrigin);
    const open = page.getByRole('button', { name: 'Quick log dose', exact: true });
    const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await open.click();
    const failure = page.waitForEvent('requestfailed', request => /\/assets\/DoseForm-.*\.js$/.test(request.url()));
    try {
        await expect(form.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(form).toHaveCount(0);
    } finally {
        releaseChunk(true);
    }
    await failure;

    await open.click();
    await expect(form.getByRole('alert')).toHaveText(loadError);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);

    await page.goBack();
    await expect(form).toHaveCount(0);
    await expect(open).toBeFocused();
    await open.click();
    await expect(form.getByRole('alert')).toHaveText(loadError);

    await page.unroute(doseFormChunk);
    await Promise.all([
        page.waitForEvent('domcontentloaded'),
        form.getByRole('button', { name: 'Reload', exact: true }).click(),
    ]);
    expect(await page.evaluate(() => performance.timeOrigin)).toBeGreaterThan(documentStart);
    await open.click();
    await expect(form.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toBeVisible();
});

test('a late wizard failure after Escape preserves the inline History draft', async ({ page }) => {
    const releaseChunk = await delayChunk(page, wizardChunk);
    await page.goto('/');
    const documentStart = await page.evaluate(() => performance.timeOrigin);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    const batch = main.getByRole('switch', { name: 'Batch add' });
    await batch.click();
    const dose = main.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await dose.fill('1.75');
    const launch = main.getByRole('button', { name: 'Add past doses', exact: true });
    await launch.click();

    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    const failure = page.waitForEvent('requestfailed', request =>
        /\/assets\/PastDoseWizard-.*\.js$/.test(request.url()),
    );
    try {
        await expect(wizard.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(wizard).toHaveCount(0);
        await expect(launch).toBeFocused();
    } finally {
        releaseChunk(true);
    }
    await failure;

    await expect(dose).toHaveValue('1.75');
    await launch.click();
    await expect(wizard.getByRole('alert')).toHaveText(loadError);
    await page.goBack();
    await expect(wizard).toHaveCount(0);
    await expect(dose).toHaveValue('1.75');
    await expect(batch).toBeChecked();
    await expect(launch).toBeFocused();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
});

test('a mounted wizard failure is dismissible and declining Reload preserves the Quick Log draft', async ({ page }) => {
    await page.route(wizardChunk, route => route.abort());
    const dialogs: string[] = [];
    page.on('dialog', async dialog => {
        dialogs.push(dialog.type());
        await dialog.dismiss();
    });
    await page.goto('/');
    const documentStart = await page.evaluate(() => performance.timeOrigin);
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const dose = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await dose.fill('1.75');
    const launch = form.getByRole('button', { name: 'Add past doses', exact: true });
    await launch.click();
    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    await expect(wizard.getByRole('alert')).toHaveText(loadError);
    expect(dialogs).toEqual([]);

    await wizard.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect.poll(() => dialogs).toEqual(['beforeunload']);
    await expect(wizard.getByRole('alert')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dose).toHaveValue('1.75');
    await expect(launch).toBeFocused();
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
});
