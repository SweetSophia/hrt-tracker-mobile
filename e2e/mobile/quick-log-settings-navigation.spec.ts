import { expect, test, type Page } from '@playwright/test';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { baseStorage, seedStorage } from '../helpers';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test.beforeEach(async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await page.goto('/');
});

const settings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true });
const generalLink = (page: Page) => page.getByRole('button', { name: /^General/ });
const generalHeading = (page: Page) => page.getByRole('heading', { name: /^General\b/ });
const weightLink = (page: Page) => page.getByRole('button', { name: /^Weight\b/ });
const weightInput = (page: Page) => page.getByRole('spinbutton', { name: 'Weight', exact: true });
const historyEntry = (page: Page) => page.evaluate(() => history.state);

async function openGeneral(page: Page) {
    await settings(page).click();
    await generalLink(page).click();
    await expect(generalHeading(page)).toBeVisible();
}

async function holdQuickLogCorrection(page: Page, firstOnly = false) {
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await expect(sheet).toBeVisible();

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const restore = await page.evaluateHandle(once => {
        const go = history.go;
        let held = false;
        history.go = delta => {
            if (delta === 1 && (!once || !held)) held = true;
            else go.call(history, delta);
        };
        return (replay: boolean) => {
            history.go = go;
            if (held && replay) go.call(history, 1);
            return held;
        };
    }, firstOnly);
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    return restore;
}

async function holdRecordStore(page: Page) {
    return page.evaluateHandle(async lock => {
        let release!: () => void;
        const held = new Promise<void>(resolve => {
            release = resolve;
        });
        await new Promise<void>(ready => {
            void navigator.locks.request(lock, async () => {
                ready();
                await held;
            });
        });
        return release;
    }, WEB_STORE_LOCK);
}

test('reopening a Settings category from the first browser entry restores the Settings root', async ({ page }) => {
    const driver = await page.context().newCDPSession(page);
    await driver.send('Page.resetNavigationHistory');
    expect(await page.evaluate(() => history.length)).toBe(1);
    await openGeneral(page);
    await page.goBack();
    await expect(generalLink(page)).toBeVisible();
    const root = await historyEntry(page);
    expect(root).toMatchObject({ view: 'settings', depth: 0, rootBackstop: 'first' });
    await page.goBack();
    expect(await historyEntry(page)).toMatchObject({ view: 'settings', depth: -1 });

    await generalLink(page).click();
    await expect(generalHeading(page)).toBeVisible();
    const category = await historyEntry(page);
    expect(category).toMatchObject({ view: 'settings', depth: 1, cat: 'general', rootBackstop: root.rootBackstop });
    await page.getByRole('button', { name: /^General\s*, Back$/ }).click();
    await expect(generalLink(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(root);
    await page.goForward();
    await expect(generalHeading(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(category);
});

test('an expired correction leaves the Settings category history intact', async ({ page }) => {
    await openGeneral(page);
    const category = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page);
    const root = await historyEntry(page);
    expect(root).toMatchObject({ view: 'settings', depth: 0 });
    await weightLink(page).click();
    await page.clock.fastForward(1001);

    expect(await historyEntry(page)).toEqual(root);
    await expect(generalLink(page)).toBeVisible();
    expect(await restore.evaluate(run => run(true))).toBe(true);
    await expect.poll(() => historyEntry(page)).toEqual(category);
    await expect(generalHeading(page)).toBeVisible();
    await expect(weightInput(page)).toHaveCount(0);

    await weightLink(page).click();
    await expect(weightInput(page)).toBeVisible();
    expect(await historyEntry(page)).toMatchObject({ view: 'settings-weight', depth: 2 });
    await page.getByRole('button', { name: /^Weight\s*, Back$/ }).click();
    await expect(generalHeading(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(category);
    await page.clock.resume();
});

test('one retry from the Back entry preserves a Plan link queued before expiry', async ({ page }) => {
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(wizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();
    const root = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page, true);
    expect(await historyEntry(page)).toMatchObject({ view: 'home', depth: -1 });

    await plan.click();
    await expect(wizard).toHaveCount(0);
    await page.clock.fastForward(1001);
    await expect(wizard).toBeVisible();
    expect(await restore.evaluate(run => run(false))).toBe(true);
    expect(await historyEntry(page)).toMatchObject({ view: 'plan', depth: 1, rootBackstop: root.rootBackstop });
    await page.getByRole('button', { name: /^Add a drug\s*, Back$/ }).click();
    await expect(plan).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(root);
    await page.clock.resume();
});

test('a delayed Weight save keeps the History tab selected during correction', async ({ page }) => {
    await openGeneral(page);
    await weightLink(page).click();
    const weight = weightInput(page);
    await weight.fill('73.5');
    const unlock = await holdRecordStore(page);
    try {
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        const restore = await holdQuickLogCorrection(page);
        expect(await historyEntry(page)).toMatchObject({ view: 'settings', depth: 1, cat: 'general' });
        await page.getByRole('button', { name: 'History', exact: true }).click();
        await expect(weight).toBeVisible();

        await unlock.evaluate(release => release());
        await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('73.5');
        expect(await restore.evaluate(run => run(true))).toBe(true);
        await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();
        await expect.poll(() => historyEntry(page)).toMatchObject({ view: 'history', depth: 0 });
        await page.clock.resume();
    } finally {
        await unlock.evaluate(release => release());
    }
});
