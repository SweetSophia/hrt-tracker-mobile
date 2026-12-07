import { expect, test } from '@playwright/test';
import { baseStorage, gotoApp, registerUser, seedStorage, signedInStorage } from './helpers';

function patchChangeAtSameTime() {
    const timeH = Math.floor(Date.now() / 3_600_000) - 1;
    const previous = {
        id: 'old-patch',
        route: 'patchApply',
        ester: 'E2',
        doseMG: 0,
        timeH,
        extras: { releaseRateUGPerDay: 50 },
    };
    const replacement = { ...previous, id: 'new-patch', extras: { releaseRateUGPerDay: 100 } };
    const removal = {
        ...previous,
        id: 'removed-old-patch',
        route: 'patchRemove',
        extras: {},
        patchApplicationId: previous.id,
    };
    return { previous, replacement, removal };
}

test('Overview logs a patch change at the tap time and undo restores the previous patch', async ({ page, context }) => {
    const prior = {
        id: 'previous',
        route: 'patchApply',
        ester: 'E2',
        doseMG: 0,
        extras: { releaseRateUGPerDay: 100 },
        timeH: Date.now() / 3_600_000 - 72,
    };
    const plan = {
        id: 'rotation',
        route: prior.route,
        ester: prior.ester,
        doseMG: 0,
        extras: prior.extras,
        everyDays: 3,
        timesPerDay: 1,
    };
    await seedStorage(
        context,
        baseStorage({ 'hrt-events': JSON.stringify([prior]), 'hrt-plan': JSON.stringify([plan]) }),
    );
    await gotoApp(page);
    const events = () => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events')!) as (typeof prior)[]);
    const done = page.getByRole('button', { name: 'Done', exact: true });
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await done.click();
    await expect.poll(async () => (await events()).map(e => e.route)).toEqual(['patchApply', 'patchApply']);
    await undo.click();
    await expect.poll(events).toEqual([prior]);

    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await page.getByRole('button', { name: /patch/i, expanded: false }).click();
    const replace = page.getByRole('switch', { name: 'Replace previous patch' });
    await expect(replace).not.toBeChecked();
    await replace.click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan')!)[0]))
        .toEqual({
            ...plan,
            replacePreviousPatch: true,
        });
    await page.getByRole('button', { name: /Medication plan.*Back/ }).click();
    await page.reload();
    await done.click();
    await expect.poll(async () => (await events()).length).toBe(3);
    const records = await events();
    const replacement = records.find(e => e.route === 'patchApply' && e.id !== prior.id)!;
    expect(records.map(e => e.route)).toEqual(['patchApply', 'patchRemove', 'patchApply']);
    expect(records.find(e => e.route === 'patchRemove')).toMatchObject({
        timeH: replacement.timeH,
        patchApplicationId: prior.id,
    });
    await undo.click();
    await expect.poll(events).toEqual([prior]);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    expect(await events()).toEqual([prior]);
});

test('History shows the previous patch removal before a same-time replacement regardless of stored order', async ({
    page,
    context,
}) => {
    const { previous, replacement, removal } = patchChangeAtSameTime();
    const earlier = { ...previous, timeH: previous.timeH - 72 };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([earlier, replacement, removal]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const rows = page.locator('[data-event-id]');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('data-event-id', removal.id);
    await expect(rows.nth(0)).toContainText('worn 3');
    await expect(rows.nth(1)).toHaveAttribute('data-event-id', replacement.id);
});

test('History keeps the linked application before its removal when all patch records share a time', async ({
    page,
    context,
}) => {
    const { previous, replacement, removal } = patchChangeAtSameTime();
    const last = { ...replacement, id: 'last-patch' };
    const secondRemoval = { ...removal, id: 'removed-new-patch', patchApplicationId: replacement.id };
    await seedStorage(
        context,
        baseStorage({ 'hrt-events': JSON.stringify([last, removal, replacement, secondRemoval, previous]) }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const rows = page.locator('[data-event-id]');
    await expect(rows).toHaveCount(5);
    expect(await rows.evaluateAll(elements => elements.map(element => element.getAttribute('data-event-id')))).toEqual([
        previous.id,
        removal.id,
        replacement.id,
        secondRemoval.id,
        last.id,
    ]);
});

test('shared History uses the linked prior patch when the recipient opens a same-time patch change', async ({
    page,
    context,
    request,
    browser,
}) => {
    const { previous, replacement, removal } = patchChangeAtSameTime();
    const older = { ...previous, id: 'older-patch', timeH: previous.timeH - 72 };
    const user = await registerUser(request, 'shared-patch');
    await seedStorage(
        context,
        signedInStorage(user, {
            [`hrt-u${user.user.id}-events`]: JSON.stringify([older, replacement, removal, previous]),
        }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Create link', exact: true }).click();
    await expect(page.getByText('Your share link is ready')).toBeVisible();
    const link = new URL(await page.locator('#created-share-link').inputValue());
    const viewer = await browser.newContext();
    try {
        await seedStorage(viewer, baseStorage());
        const viewerPage = await viewer.newPage();
        await viewerPage.goto(new URL(`${link.pathname}${link.search}${link.hash}`, page.url()).href);
        const day = viewerPage.getByRole('region', { name: 'Dosage history' }).getByRole('listitem').first();
        const rows = day.locator(':scope > div > div');
        await expect(rows).toHaveCount(3);
        expect(await rows.allTextContents()).toEqual([
            expect.stringContaining('50 µg/d'),
            expect.stringContaining('Patch remove'),
            expect.stringContaining('100 µg/d'),
        ]);
        await expect(rows.nth(1).getByText('worn 0 d', { exact: true })).toBeVisible();
    } finally {
        await viewer.close();
    }
});

test('History can edit a removal logged by a testosterone patch plan', async ({ page, context }) => {
    const timeH = Math.floor(Date.now() / 3_600_000) - 1;
    const previous = {
        id: 'old-t',
        route: 'patchApply',
        ester: 'T',
        doseMG: 0,
        timeH: timeH - 72,
        extras: { releaseRateUGPerDay: 100 },
    };
    const removal = {
        id: 'removed-t',
        route: 'patchRemove',
        ester: 'T',
        doseMG: 0,
        timeH,
        extras: {},
        patchApplicationId: previous.id,
    };
    await seedStorage(
        context,
        baseStorage({ 'hrt-mode': 'transmasc', 'hrt-masc-events': JSON.stringify([previous, removal]) }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="removed-t"]');
    await row.getByRole('button', { name: /Patch remove/i }).click();
    await expect(row.getByRole('button', { name: 'Route Patch remove', exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    const events = await page.evaluate(
        () => JSON.parse(localStorage.getItem('hrt-masc-events')!) as (typeof removal)[],
    );
    expect(events.find(e => e.id === removal.id)).toMatchObject(removal);
});
