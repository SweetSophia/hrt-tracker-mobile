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

async function holdQuickLogCorrection(page: Page, holdLimit = Number.POSITIVE_INFINITY) {
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await expect(sheet).toBeVisible();

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const restore = await page.evaluateHandle(limit => {
        const go = history.go;
        let heldCount = 0;
        let lastDelta = 1;
        history.go = delta => {
            if (delta > 0 && heldCount < limit) {
                heldCount += 1;
                lastDelta = delta;
            } else {
                go.call(history, delta);
            }
        };
        return (replay: boolean | number, keepHolding = false) => {
            if (!keepHolding) history.go = go;
            if (heldCount > 0 && replay) go.call(history, typeof replay === 'number' ? replay : lastDelta);
            return heldCount > 0;
        };
    }, holdLimit);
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

test('the category header Back returns to the Settings list after a held correction', async ({ page }) => {
    await openGeneral(page);
    const category = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page);
    const root = await historyEntry(page);
    expect(root).toMatchObject({ view: 'settings', depth: 0 });

    await page.getByRole('button', { name: /^General\s*, Back$/ }).click();
    const correctedEntry = await restore.evaluate(
        run =>
            new Promise(resolve => {
                window.addEventListener('popstate', event => resolve(event.state), { once: true });
                if (!run(true)) resolve(null);
            }),
    );
    expect(correctedEntry).toEqual(category);
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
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
    const restore = await holdQuickLogCorrection(page, 1);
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

test('an expired correction from Weight reconciles to General with no queued intent', async ({ page }) => {
    await openGeneral(page);
    const category = await historyEntry(page);
    await weightLink(page).click();
    await expect(weightInput(page)).toBeVisible();
    const weightEntry = await historyEntry(page);
    expect(weightEntry).toMatchObject({ view: 'settings-weight', depth: 2 });

    const restore = await holdQuickLogCorrection(page);
    expect(await historyEntry(page)).toEqual(category);
    await page.clock.fastForward(1001);

    await expect(generalHeading(page)).toBeVisible();
    await expect(weightInput(page)).toHaveCount(0);
    expect(await historyEntry(page)).toEqual(category);

    expect(await restore.evaluate(run => run(true))).toBe(true);
    await expect.poll(() => historyEntry(page)).toEqual(weightEntry);
    await expect(weightInput(page)).toBeVisible();
    await page.getByRole('button', { name: /^Weight\s*, Back$/ }).click();
    await expect(generalHeading(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(category);
    await page.clock.resume();
});

test('retrying from the Back entry restores General before replaying a queued Weight link', async ({ page }) => {
    await openGeneral(page);
    const category = await historyEntry(page);
    // Hold both the initial +1 correction from depth 0 and the reissued +2 correction from depth -1.
    const restore = await holdQuickLogCorrection(page, 2);
    expect(await historyEntry(page)).toMatchObject({ view: 'settings', depth: 0 });
    await weightLink(page).click();
    await page.goBack();
    expect(await historyEntry(page)).toMatchObject({ depth: -1 });
    await expect(weightInput(page)).toHaveCount(0);

    await page.clock.fastForward(1001);
    await expect(weightInput(page)).toBeVisible();
    expect(await restore.evaluate(run => run(false))).toBe(true);
    expect(await historyEntry(page)).toMatchObject({ view: 'settings-weight', depth: 2 });
    await page.getByRole('button', { name: /^Weight\s*, Back$/ }).click();
    await expect(generalHeading(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(category);
    await page.clock.resume();
});

test('recovering only the Settings root from depth -1 drops a queued Weight link and keeps General', async ({
    page,
}) => {
    await openGeneral(page);
    const category = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page);
    const root = await historyEntry(page);
    expect(root).toMatchObject({ view: 'settings', depth: 0 });
    await weightLink(page).click();
    await page.goBack();
    expect(await historyEntry(page)).toMatchObject({ depth: -1 });

    // First expiry retries toward General (still held). Recover only depth 0 while keeping +1 held.
    await page.clock.fastForward(1001);
    expect(await restore.evaluate(run => run(1, true))).toBe(true);
    await expect.poll(() => historyEntry(page)).toEqual(root);
    // Let the follow-up +1 from depth 0 to General expire.
    await page.clock.fastForward(1001);
    expect(await restore.evaluate(run => run(false))).toBe(true);

    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(generalHeading(page)).toHaveCount(0);
    await expect(weightInput(page)).toHaveCount(0);
    expect(await historyEntry(page)).toEqual(root);
    await page.goForward();
    await expect(generalHeading(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(category);
    await page.clock.resume();
});

test('one retry from the Back entry preserves a Settings category tap queued before expiry', async ({ page }) => {
    await openGeneral(page);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    const root = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page, 1);
    expect(await historyEntry(page)).toMatchObject({ depth: -1 });

    // Leave General in Forward and queue Data so only replaying the queued tap opens Data.
    await page.getByRole('button', { name: /^Data\b/ }).click();
    await expect(page.getByRole('heading', { name: /^Data\b/ })).toHaveCount(0);
    await page.clock.fastForward(1001);
    await expect(page.getByRole('heading', { name: /^Data\b/ })).toBeVisible();
    expect(await restore.evaluate(run => run(false))).toBe(true);
    expect(await historyEntry(page)).toMatchObject({
        view: 'settings',
        depth: 1,
        cat: 'data',
        rootBackstop: root.rootBackstop,
    });
    await page.getByRole('button', { name: /^Data management\s*, Back$/ }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(root);
    await page.clock.resume();
});

test('a Settings category tap supersedes an earlier Settings tab reselect during correction', async ({ page }) => {
    await openGeneral(page);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    const root = await historyEntry(page);
    const restore = await holdQuickLogCorrection(page);
    expect(await historyEntry(page)).toMatchObject({ depth: -1 });

    await settings(page).click();
    await page.getByRole('button', { name: /^Data\b/ }).click();
    expect(await restore.evaluate(run => run(true))).toBe(true);
    await expect(page.getByRole('heading', { name: /^Data\b/ })).toBeVisible();
    await expect
        .poll(() => historyEntry(page))
        .toMatchObject({ view: 'settings', depth: 1, cat: 'data', rootBackstop: root.rootBackstop });
    await page.getByRole('button', { name: /^Data management\s*, Back$/ }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(root);
    await page.clock.resume();
});

test('closing Quick Log after a stalled Back restores the Weight entry and draft', async ({ page }) => {
    await openGeneral(page);
    const general = await historyEntry(page);
    await weightLink(page).click();
    const weight = weightInput(page);
    await weight.fill('73.5');
    const weightEntry = await historyEntry(page);

    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'true');

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const restore = await page.evaluateHandle(() => {
        const go = history.go;
        let held = false;
        history.go = delta => {
            if (delta > 0) held = true;
            else go.call(history, delta);
        };
        return () => {
            history.go = go;
            return held;
        };
    });

    await page.goBack();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog).toBeVisible();
    await page.clock.fastForward(1001);

    await expect(dialog).toBeVisible();
    expect(await historyEntry(page)).toEqual(general);
    expect(await restore.evaluate(run => run())).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(weight).toBeVisible();
    await expect(weight).toHaveValue('73.5');
    await expect.poll(() => historyEntry(page)).toEqual(weightEntry);
    await page.getByRole('button', { name: /^Weight\s*, Back$/ }).click();
    await expect(generalHeading(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(general);
    await page.clock.resume();
});

test('a rejected page Back during an in-flight tab traversal does not discard the History tab', async ({ page }) => {
    await openGeneral(page);
    await weightLink(page).click();
    await expect(weightInput(page)).toBeVisible();

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const releaseTabStep = await page.evaluateHandle(() => {
        const go = history.go;
        let heldDelta = 0;
        history.go = delta => {
            if (delta < 0 && heldDelta === 0) heldDelta = delta;
            else go.call(history, delta);
        };
        return () => {
            history.go = go;
            if (heldDelta !== 0) go.call(history, heldDelta);
            return heldDelta;
        };
    });

    await page.getByRole('button', { name: 'History', exact: true }).click();
    // Simulate a late Back callback while the tab jump is still stepping back.
    await page.getByRole('button', { name: /^Weight\s*, Back$/ }).click();
    expect(await releaseTabStep.evaluate(run => run())).toBe(-2);

    await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();
    await expect.poll(() => historyEntry(page)).toMatchObject({ view: 'history', depth: 0 });
    await page.clock.resume();
});

test('stalling at depth -1 from Supplies opened under Overview reconciles back to Overview', async ({ page }) => {
    const startedAt = Date.now() - 86_400_000;
    await page.evaluate(
        ({ plan, supplies }) => {
            localStorage.setItem('hrt-plan', JSON.stringify(plan));
            localStorage.setItem('hrt-supplies', JSON.stringify(supplies));
        },
        {
            plan: [
                {
                    id: 'low-plan-1',
                    route: 'injection',
                    ester: 'EV',
                    doseMG: 5,
                    extras: {},
                    everyDays: 5,
                    timesPerDay: 1,
                },
            ],
            supplies: [
                {
                    id: 'low-supply-1',
                    route: 'injection',
                    ester: 'EV',
                    pack: { kind: 'vial', ml: 1, mgPerMl: 5 },
                    count: 1,
                    startedAt,
                },
            ],
        },
    );
    await page.reload();
    const lowStock = page.getByRole('button', { name: /Estradiol valerate injection runs out/i });
    await expect(lowStock).toBeVisible();
    await lowStock.click();
    await expect(page.getByRole('heading', { name: /^Supplies\b/ })).toBeVisible();
    expect(await historyEntry(page)).toMatchObject({ view: 'supplies', depth: 1, under: 'home' });

    const restore = await holdQuickLogCorrection(page);
    await page.goBack();
    expect(await historyEntry(page)).toMatchObject({ depth: -1 });
    await page.clock.fastForward(1001);

    await expect(lowStock).toBeVisible();
    await expect(page.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    expect(await restore.evaluate(run => run(false))).toBe(true);
    await page.goForward();
    await expect.poll(() => historyEntry(page)).toMatchObject({ view: 'home', depth: 0 });
    await expect(lowStock).toBeVisible();
    await page.clock.resume();
});
