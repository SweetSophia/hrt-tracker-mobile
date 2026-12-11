import { expect, test } from '@playwright/test';
import { baseStorage, gotoApp, nowHours, registerUser, seedStorage, signedInStorage } from './helpers';

test('a live share keeps tracking-only doses at recorded precision after its last modeled dose is deleted', async ({
    page,
    context,
    request,
    browser,
}) => {
    const user = await registerUser(request, 'live-share');
    const events = [
        { id: 'modeled-dose', route: 'oral', ester: 'E2', doseMG: 2, timeH: nowHours() - 1, extras: {} },
        {
            id: 'nasal-dose',
            route: 'nasal',
            ester: 'E2',
            doseMG: 0.0125,
            timeH: nowHours() - 2,
            extras: {},
            reconstructedBatchId: 'synthetic-batch',
        },
        { id: 'sc-dose', route: 'sc', ester: 'E2', doseMG: 1.2, timeH: nowHours() - 3, extras: {} },
    ];
    await seedStorage(
        context,
        signedInStorage(user, {
            enc_key: Buffer.alloc(32, 1).toString('base64'),
            [`hrt-u${user.user.id}-events`]: JSON.stringify(events),
        }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('switch', { name: 'Keep this link updated', exact: true }).click();
    const nextSync = () =>
        page.waitForResponse(response => response.url().endsWith('/api/shares/live') && response.ok(), {
            timeout: 15_000,
        });
    const initialSync = nextSync();
    await page.getByRole('button', { name: 'Create link', exact: true }).click();
    const link = new URL(await page.locator('#created-share-link').inputValue());
    expect((await (await initialSync).json()).updated).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="modeled-dose"]');
    await row.getByRole('button', { name: /Estradiol/ }).click();
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    const finalSync = nextSync();
    await page.getByRole('group', { name: 'Delete this record?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
    expect((await (await finalSync).json()).updated).toBeGreaterThan(0);

    const viewer = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
        await seedStorage(viewer, baseStorage());
        const viewingPage = await viewer.newPage();
        await viewingPage.goto(`${link.pathname}${link.search}${link.hash}`);
        await expect(viewingPage.getByRole('heading', { name: 'Dosage history', exact: true })).toBeVisible();
        await expect(viewingPage.getByText('0.0125 mg', { exact: true })).toBeVisible();
        await expect(viewingPage.getByText('1.20 mg', { exact: true })).toBeVisible();
        await expect(viewingPage.getByText('Reconstructed', { exact: true })).toHaveCount(1);
        await expect(viewingPage.getByText('2.00 mg', { exact: true })).toHaveCount(0);
        await expect(
            viewingPage.getByText('Hormone estimates exclude doses without a model', { exact: true }),
        ).toBeVisible();
        await expect(viewingPage.getByText('Estradiol pg/mL', { exact: true })).toHaveCount(0);
    } finally {
        await viewer.close();
    }
});
