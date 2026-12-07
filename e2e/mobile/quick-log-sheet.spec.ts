import { expect, test, type Page } from '@playwright/test';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { baseStorage, seedStorage, type DoseEventFixture } from '../helpers';

const template = {
    id: 'synthetic-quick-log-template',
    name: 'Synthetic oral template',
    route: 'oral',
    ester: 'EV',
    doseMG: 2,
    extras: {},
    createdAt: 1700000000000,
};
const launcher = (page: Page) => page.getByRole('button', { name: 'Quick log dose', exact: true });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Add dose', exact: true });
const events = (page: Page): Promise<DoseEventFixture[]> =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]'));

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ context }) => {
    await seedStorage(context, baseStorage({ 'hrt-dose-templates': JSON.stringify([template]) }));
});

async function openSheet(page: Page) {
    await page.goto('/');
    await launcher(page).click();
    await expect(sheet(page).getByRole('heading', { name: 'Add dose' })).toBeFocused();
    return sheet(page);
}

// Only the native App and launcher transport is mocked. The release bundle
// parses the shortcut and dispatches Back through its normal interaction owners.
async function installBridge(page: Page) {
    await page.addInitScript(() => {
        const listeners = new Map<string, { event: string; callback: (payload: object) => void }>();
        let nextId = 0;
        Object.assign(window, {
            androidBridge: {},
            Capacitor: {
                PluginHeaders: [
                    {
                        name: 'App',
                        methods: [
                            { name: 'addListener', rtype: 'callback' },
                            { name: 'removeListener', rtype: 'promise' },
                            { name: 'minimizeApp', rtype: 'promise' },
                        ],
                    },
                    { name: 'HrtLauncherShortcut', methods: [{ name: 'publishAddDose', rtype: 'promise' }] },
                ],
                nativeCallback(
                    plugin: string,
                    method: string,
                    options: { eventName: string },
                    callback: (payload: object) => void,
                ) {
                    if (plugin !== 'App' || method !== 'addListener') throw new Error('Unexpected bridge call');
                    const id = String(++nextId);
                    listeners.set(id, { event: options.eventName, callback });
                    return id;
                },
                async nativePromise(plugin: string, method: string, options: { callbackId: string }) {
                    if (plugin === 'App' && method === 'removeListener') listeners.delete(options.callbackId);
                    else if (plugin !== 'HrtLauncherShortcut' || method !== 'publishAddDose')
                        throw new Error('Unexpected bridge call');
                },
            },
        });
        document.addEventListener('synthetic-app-event', event => {
            const { name, payload } = (event as CustomEvent).detail;
            for (const listener of listeners.values()) if (listener.event === name) listener.callback(payload);
        });
    });
}

const nativeEvent = (page: Page, name: 'appUrlOpen' | 'backButton') =>
    page.evaluate(name => {
        const payload = name === 'appUrlOpen' ? { url: 'hrttracker://add-dose' } : { canGoBack: true };
        document.dispatchEvent(new CustomEvent('synthetic-app-event', { detail: { name, payload } }));
    }, name);

test('the reference confirmation takes focus and Escape returns to its link without losing the sheet', async ({
    page,
}) => {
    const dialog = await openSheet(page);
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await dialog.getByRole('option', { name: 'Injection', exact: true }).click();
    await route.click();
    await dialog.getByRole('button', { name: /^Usage & dosage/ }).click();
    const reference = dialog.getByRole('link', { name: 'Injectable E2 simulator (English)' });
    await reference.click();
    const question = dialog.getByRole('group', { name: /transfemscience\.org/ });
    await expect(question.getByRole('button', { name: 'OK' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(reference).toBeFocused();
    await reference.click();
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(reference).toBeFocused();
    await reference.click();
    await expect(question).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(launcher(page)).toBeFocused();
    await expect(page.getByRole('group', { name: /transfemscience\.org/ })).toHaveCount(0);
    expect(await events(page)).toEqual([]);
});

test('native Back cancels the template confirmation, then the menu, then the sheet', async ({ page }) => {
    await installBridge(page);
    const dialog = await openSheet(page);
    const load = dialog.getByRole('button', { name: 'Load template' });
    await load.click();
    const remove = dialog.getByRole('button', { name: 'Delete ' + template.name });
    await remove.click();
    const question = dialog.getByRole('group', { name: 'Delete this template?' });
    const keep = question.getByRole('button', { name: 'Keep it' });
    await expect(keep).toBeFocused();
    await keep.click({ trial: true });
    await nativeEvent(page, 'backButton');
    await expect(remove).toBeFocused();
    await expect(question).toHaveCount(0);
    await remove.click();
    await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
    // Android can deliver another Back before the previous React render paints.
    await page.evaluate(() => {
        for (let i = 0; i < 2; i++) {
            document.dispatchEvent(
                new CustomEvent('synthetic-app-event', {
                    detail: { name: 'backButton', payload: { canGoBack: true } },
                }),
            );
        }
    });
    await expect(load).toBeFocused();
    await expect(load).toHaveAttribute('aria-expanded', 'false');
    await nativeEvent(page, 'backButton');
    await expect(launcher(page)).toBeFocused();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hrt-dose-templates') ?? '[]'))).toEqual([
        template,
    ]);
});

test('desktop Quick Log cancels from the keyboard and saves one record without changing the page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await launcher(page).click();
    const dialog = sheet(page);
    await expect(dialog.getByRole('heading', { name: 'Add dose' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true }).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(launcher(page)).toBeFocused();
    expect(await events(page)).toEqual([]);
    await launcher(page).click();
    await dialog.getByRole('button', { name: 'Load template' }).click();
    await dialog
        .getByRole('button', { name: new RegExp(template.name) })
        .filter({ hasText: template.name })
        .click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(launcher(page)).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    expect(await events(page)).toMatchObject([{ doseMG: 2, route: 'oral', ester: 'EV' }]);
});

test('a shortcut reports the blocked action in the sheet and opens History after cancellation', async ({ page }) => {
    await installBridge(page);
    const dialog = await openSheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');
    await nativeEvent(page, 'appUrlOpen');
    await expect(dialog.getByRole('status').filter({ hasText: 'Finish the current step' })).toBeInViewport();
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue('3');
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await page.keyboard.press('Escape');
    await expect(route).toBeFocused();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await nativeEvent(page, 'backButton');
    await expect(launcher(page)).toBeFocused();
    await nativeEvent(page, 'appUrlOpen');
    await expect(page.getByRole('main').getByRole('textbox', { name: 'Dose (mg)', exact: true })).toBeVisible();
    expect(await events(page)).toEqual([]);
});

test('Back leaves an underlying History selector and its draft intact', async ({ page }) => {
    await installBridge(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByRole('main').getByRole('button', { name: 'Add dose', exact: true }).first().click();
    const form = page.getByRole('main').locator('form');
    const amount = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('4');
    const route = form.getByRole('button', { name: /^Route / });
    await route.click();
    await launcher(page).focus();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await nativeEvent(page, 'backButton');
    await expect(launcher(page)).toBeFocused();
    await expect(route).toHaveAttribute('aria-expanded', 'true');
    await expect(amount).toHaveValue('4');
    expect(await events(page)).toEqual([]);
});

test('Escape with body focus closes Quick Log and leaves the background confirmation', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    await main.getByRole('button', { name: 'Load template' }).click();
    await main.getByRole('button', { name: 'Delete ' + template.name }).click();
    const keep = main.getByRole('button', { name: 'Keep it', exact: true });
    await expect(keep).toBeFocused();
    await launcher(page).focus();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
    await page.keyboard.press('Escape');
    await expect(launcher(page)).toBeFocused();
    await expect(keep).toBeVisible();
    await keep.click();
    expect(await events(page)).toEqual([]);
});

test('closing Quick Log after a resize moves focus to the visible page', async ({ page }) => {
    await page.goto('/');
    const mobileLauncher = launcher(page);
    await mobileLauncher.click();
    await expect(sheet(page)).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.locator('.bottom-fab')).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
});

test('a pending save survives Back and Escape, and a failed write keeps a retryable draft', async ({ page }) => {
    await installBridge(page);
    const dialog = await openSheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');
    const release = await page.evaluateHandle(async lock => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'hrt-events') {
                Storage.prototype.setItem = write;
                throw new DOMException('Synthetic Quick Log write failure', 'AbortError');
            }
            write.call(this, key, value);
        };
        let finish!: () => void;
        const held = new Promise<void>(resolve => {
            finish = resolve;
        });
        await new Promise<void>(ready => {
            void navigator.locks.request(lock, async () => {
                ready();
                await held;
            });
        });
        return finish;
    }, WEB_STORE_LOCK);
    const submit = dialog.locator('button[type="submit"]');
    try {
        await submit.click();
        await expect(submit).toBeDisabled();
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true }).first()).toBeDisabled();
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true }).last()).toBeDisabled();
        await page.mouse.click(1, 1);
        await nativeEvent(page, 'backButton');
        await page.keyboard.press('Escape');
        await expect(amount).toHaveValue('3');
    } finally {
        await release.evaluate(unlock => unlock());
    }
    const failure = dialog.getByRole('alert').filter({ hasText: 'Changes could not be saved' });
    await expect(failure).toBeInViewport();
    const refresh = failure.getByRole('button', { name: 'Refresh records' });
    await refresh.click({ trial: true });
    await refresh.focus();
    await expect(refresh).toBeFocused();
    await expect(amount).toHaveValue('3');
    expect(await events(page)).toEqual([]);
    await submit.click();
    await expect(launcher(page)).toBeFocused();
    expect(await events(page)).toMatchObject([{ doseMG: 3 }]);
});

test('without showModal the launcher opens the existing dose form', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined });
    });
    await page.goto('/');
    await launcher(page).click();
    const form = page.getByRole('main').locator('form');
    await expect(form.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
    const amount = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');
    await launcher(page).focus();
    await launcher(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'Finish the current step' })).toBeVisible();
    await expect(amount).toHaveValue('3');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => events(page)).toMatchObject([{ doseMG: 3 }]);
});

test('browser Back dismisses Quick Log while preserving an underlying Weight draft, blocks during pending save, and still navigates back afterward', async ({
    page,
}) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    const weightInput = page.getByRole('spinbutton', { name: 'Weight', exact: true });
    await expect(weightInput).toHaveValue('70');
    await weightInput.fill('73.5');

    // Open Quick Log over Weight and press browser Back once.
    await launcher(page).click();
    const dialog = sheet(page);
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(weightInput).toBeVisible();
    await expect(weightInput).toHaveValue('73.5');

    // Reopen Quick Log, pause a Save, and confirm browser Back does not dismiss or drop the underlying draft.
    await launcher(page).click();
    await expect(dialog).toBeVisible();
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');
    const release = await page.evaluateHandle(async lock => {
        let finish!: () => void;
        const held = new Promise<void>(resolve => {
            finish = resolve;
        });
        await new Promise<void>(ready => {
            void navigator.locks.request(lock, async () => {
                ready();
                await held;
            });
        });
        return finish;
    }, WEB_STORE_LOCK);
    try {
        await dialog.locator('button[type="submit"]').click();
        await expect(dialog.locator('button[type="submit"]')).toBeDisabled();
        await page.goBack();
        await expect(dialog).toBeVisible();
        await expect(amount).toHaveValue('3');
    } finally {
        await release.evaluate(unlock => unlock());
    }
    await expect(dialog).toHaveCount(0);
    await expect(weightInput).toBeVisible();
    await expect(weightInput).toHaveValue('73.5');
    expect(await events(page)).toMatchObject([{ doseMG: 3 }]);

    // Ordinary browser Back after Quick Log closes navigates Weight -> General Settings.
    await page.goBack();
    await expect(page.getByRole('heading', { name: /^General\b/ })).toBeVisible();
});

test('scrolling Quick Log leaves the underlying mobile dock visible and tappable', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 555 });
    const dialog = await openSheet(page);
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await dialog.getByRole('option', { name: 'Injection', exact: true }).click();
    await route.click();
    await dialog.getByRole('button', { name: /^Usage & dosage/ }).click();
    const scroller = dialog.locator('[data-prompt-area]');
    // Drive two distinct scroll positions >24px apart away from top/bottom bounds
    // so a global scroll listener would have hidden the underlying dock.
    for (const top of [100, 220]) {
        await scroller.evaluate((el, y) => {
            el.scrollTop = y;
            el.dispatchEvent(new Event('scroll'));
        }, top);
        await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThanOrEqual(top - 2);
    }
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).first().click();
    await expect(dialog).toHaveCount(0);

    const dock = page.locator('nav.bottom-nav');
    await expect(dock).not.toHaveAttribute('data-hidden', '');
    await expect(dock).not.toHaveCSS('pointer-events', 'none');
    const historyTab = dock.getByRole('button', { name: 'History', exact: true });
    await historyTab.click({ trial: true });
    const hitInsideDock = await historyTab.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !!hit && el.contains(hit);
    });
    expect(hitInsideDock).toBe(true);
});

test('dragging from inside Quick Log to the backdrop does not close it or discard the draft', async ({ page }) => {
    const dialog = await openSheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('8');
    const cancelBtn = dialog.getByRole('button', { name: 'Cancel', exact: true }).first();
    const box = (await cancelBtn.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(2, 2);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await expect(amount).toHaveValue('8');

    // A genuine backdrop click starting and ending outside still dismisses.
    await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
});

test('enlarged text in a short viewport keeps the Quick Log external-reference prompt scrollable and both buttons clickable', async ({
    page,
}) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const dialog = await openSheet(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await dialog.getByRole('option', { name: 'Injection', exact: true }).click();
    await route.click();
    await dialog.getByRole('button', { name: /^Usage & dosage/ }).click();
    const reference = dialog.getByRole('link', { name: 'Injectable E2 simulator (English)' });
    await reference.scrollIntoViewIfNeeded();
    await reference.click();

    const question = dialog.locator('[data-prompt-area]').getByRole('group', { name: /transfemscience\.org/ });
    await expect(question).toBeVisible();
    const okBtn = question.getByRole('button', { name: 'OK', exact: true });
    const cancelBtn = question.getByRole('button', { name: 'Cancel', exact: true });
    await okBtn.scrollIntoViewIfNeeded();
    await okBtn.click({ trial: true });
    await cancelBtn.scrollIntoViewIfNeeded();
    await cancelBtn.click({ trial: true });
    await cancelBtn.click();
    await expect(question).toHaveCount(0);
    await expect(dialog).toBeVisible();
});

test('Escape returns focus to the FAB even when pointer activation did not move focus onto it', async ({ page }) => {
    await page.goto('/');
    const fab = launcher(page);
    const otherButton = page.getByRole('button', { name: 'History', exact: true });
    await otherButton.focus();
    await expect(otherButton).toBeFocused();
    await fab.evaluate(el => {
        el.addEventListener('mousedown', e => e.preventDefault(), { once: true });
    });
    await fab.click();
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(fab).toBeFocused();
});

test('a completed mobile Weight save returns to General before Quick Log closes', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    const weightInput = page.getByRole('spinbutton', { name: 'Weight', exact: true });
    await weightInput.fill('73.5');

    const release = await holdRecordStore(page);
    const dialog = sheet(page);
    try {
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await launcher(page).click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('8');
    } finally {
        await release.evaluate(unlock => unlock());
    }

    // Weight saved and navigated back to General while Quick Log kept its draft intact.
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('73.5');
    await expect(dialog).toBeVisible();
    await expect(page.locator('main h1').filter({ hasText: /^General\b/ })).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toHaveValue('8');
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^General\b/ })).toBeVisible();
    expect(await events(page)).toMatchObject([{ doseMG: 8 }]);
});

test('a completed desktop Weight save returns to the Settings root while Quick Log stays open', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'General', exact: true }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    await page.getByRole('spinbutton', { name: 'Weight', exact: true }).fill('73.5');
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'settings-weight', depth: 1 });

    const release = await holdRecordStore(page);
    const dialog = sheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    try {
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await launcher(page).click();
        await amount.fill('8');
    } finally {
        await release.evaluate(unlock => unlock());
    }

    await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('73.5');
    await expect(page.locator('main h1:visible').filter({ hasText: /^Settings$/ })).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(amount).toHaveValue('8');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'settings', depth: 0 });
});

function holdRecordStore(page: Page) {
    return page.evaluateHandle(async lock => {
        let finish!: () => void;
        const held = new Promise<void>(resolve => {
            finish = resolve;
        });
        await new Promise<void>(ready => {
            void navigator.locks.request(lock, async () => {
                ready();
                await held;
            });
        });
        return finish;
    }, WEB_STORE_LOCK);
}

function trackHistory(page: Page) {
    return page.evaluateHandle(() => {
        const entries: unknown[] = [];
        window.addEventListener('popstate', event => entries.push(event.state));
        return entries;
    });
}

test('a rejected two-entry Back during a Quick Log save keeps Weight and its draft intact', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    const weightInput = page.getByRole('spinbutton', { name: 'Weight', exact: true });
    await weightInput.fill('73.5');

    await launcher(page).click();
    const dialog = sheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');
    const release = await holdRecordStore(page);
    const historyEntries = await trackHistory(page);
    try {
        await dialog.locator('button[type="submit"]').click();
        await expect(dialog.locator('button[type="submit"]')).toBeDisabled();
        await page.evaluate(() => window.history.go(-2));
        await expect
            .poll(() => historyEntries.jsonValue())
            .toMatchObject([
                { view: 'settings', depth: 0 },
                { view: 'settings-weight', depth: 2 },
            ]);
        await expect(dialog).toBeVisible();
        await expect(amount).toHaveValue('3');
    } finally {
        await release.evaluate(unlock => unlock());
    }
    await expect(dialog).toHaveCount(0);
    await expect(weightInput).toBeVisible();
    await expect(weightInput).toHaveValue('73.5');
    expect(await events(page)).toMatchObject([{ doseMG: 3 }]);
});

test('a tab selected during Quick Log Back opens when the history bounce finishes', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    const historyEntries = await trackHistory(page);
    // Keep the traversal watchdog from expiring while Playwright holds Forward.
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));

    // Hold the corrective Forward until the tab click has reached the router.
    const releaseBounce = await page.evaluateHandle(() => {
        const go = history.go;
        let deferred: number | undefined;
        history.go = delta => {
            if (delta === 1) deferred = delta;
            else go.call(history, delta);
        };
        return () => {
            history.go = go;
            if (deferred !== undefined) go.call(history, deferred);
            return deferred;
        };
    });
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'settings', depth: 0 });
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^General\b/ })).toBeVisible();
    expect(await releaseBounce.evaluate(release => release())).toBe(1);

    await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();
    await expect
        .poll(() => historyEntries.jsonValue())
        .toMatchObject([
            { view: 'settings', depth: 0 },
            { view: 'settings', depth: 1, cat: 'general' },
            { view: 'settings', depth: 0 },
        ]);
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'history', depth: 0 });
    await page.clock.resume();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('browser Back closes an open Quick Log selector during a pending save', async ({ page }) => {
    const dialog = await openSheet(page);
    await dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');
    const submit = dialog.locator('button[type="submit"]');
    const route = dialog.getByRole('button', { name: /^Route / });
    const release = await holdRecordStore(page);
    try {
        await submit.click();
        await expect(submit).toBeDisabled();
        await route.click();
        await expect(route).toHaveAttribute('aria-expanded', 'true');
        await page.goBack();
        await expect(route).toHaveAttribute('aria-expanded', 'false');
        await expect(dialog).toBeVisible();
        await expect(submit).toBeDisabled();
    } finally {
        await release.evaluate(unlock => unlock());
    }
    await expect(dialog).toHaveCount(0);
    expect(await events(page)).toMatchObject([{ doseMG: 3 }]);
});

test('browser Back dismisses a Quick Log nested confirmation and menu before closing the sheet', async ({ page }) => {
    const dialog = await openSheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('8');
    const load = dialog.getByRole('button', { name: 'Load template' });
    await load.click();
    await dialog.getByRole('button', { name: 'Delete ' + template.name }).click();
    const question = dialog.getByRole('group', { name: 'Delete this template?' });
    await expect(question).toBeVisible();

    await page.goBack();
    await expect(question).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(amount).toHaveValue('8');

    await page.goBack();
    await expect(load).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog).toBeVisible();
    await expect(amount).toHaveValue('8');

    await page.goBack();
    await expect(dialog).toHaveCount(0);
});

test('opening and canceling Quick Log preserves Forward from a nested page', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    await expect(page.getByRole('spinbutton', { name: 'Weight', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: /^General\b/ })).toBeVisible();

    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Cancel', exact: true }).first().click();
    await expect(sheet(page)).toHaveCount(0);
    await page.goForward();
    await expect(page.getByRole('spinbutton', { name: 'Weight', exact: true })).toBeVisible();
});

test('opening and canceling Quick Log preserves Forward from a tab root, including after reload', async ({ page }) => {
    await page.goto('/');
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const planWizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(planWizard).toBeVisible();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'plan', depth: 1 });
    await page.goBack();
    await expect(plan).toBeVisible();

    for (const reload of [false, true]) {
        if (reload) await page.reload();
        await launcher(page).click();
        await expect(sheet(page)).toBeVisible();
        await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
        await page.evaluate(() => history.forward());
        await expect(planWizard).toBeVisible();
        await page.goBack();
        await expect(plan).toBeVisible();
    }
});

test('opening Quick Log preserves Forward from a history stack created by the previous web version', async ({
    page,
}) => {
    await page.goto('/');
    await page.evaluate(() => {
        history.replaceState({ hrtNav: 1, view: 'home', depth: 0 }, '');
        history.pushState({ hrtNav: 1, view: 'plan', depth: 1 }, '');
    });
    await page.goBack();
    await page.reload();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await page.goForward();
    await expect(page.getByRole('region', { name: 'Add a drug', exact: true })).toBeVisible();
});

for (const reloadAt of ['child', 'root'] as const) {
    test(`legacy Forward survives Quick Log without the Navigation API after reloading the ${reloadAt}`, async ({
        page,
    }) => {
        await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }));
        await page.goto('/');
        await page.evaluate(() => {
            history.replaceState({ hrtNav: 1, view: 'home', depth: 0 }, '');
            history.pushState({ hrtNav: 1, view: 'plan', depth: 1 }, '');
        });
        if (reloadAt === 'root') await page.goBack();
        await page.reload();
        // Loading inside the child allows startup Back to observe the old app entry.
        await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
        await launcher(page).click();
        await expect(sheet(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
        await page.goForward();
        await expect(page.getByRole('region', { name: 'Add a drug', exact: true })).toBeVisible();
    });
}

test('browser Back closes Quick Log when reopened before visiting any child page', async ({ page }) => {
    const previousUrl = 'http://previous.example.test/';
    await page.route(previousUrl, route =>
        route.fulfill({ contentType: 'text/html', body: '<title>Previous document</title><p>Previous document</p>' }),
    );
    await page.goto(previousUrl);
    await page.goto('/');
    const appUrl = page.url();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    await launcher(page).click();
    await sheet(page).getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');

    let warned = false;
    page.once('dialog', dialog => {
        warned = true;
        void dialog.accept();
    });
    await page.goBack();
    expect(warned).toBe(false);
    await expect(page).toHaveURL(appUrl);
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    expect(await events(page)).toHaveLength(0);
});

test('browser Back at a revisited root closes Quick Log before it can leave the app', async ({ page }) => {
    const previousUrl = 'http://previous.example.test/';
    await page.route(previousUrl, route =>
        route.fulfill({ contentType: 'text/html', body: '<title>Previous document</title><p>Previous document</p>' }),
    );
    await page.goto(previousUrl);
    await page.goto('/');
    const appUrl = page.url();
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const planWizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(planWizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();

    await launcher(page).click();
    const dialog = sheet(page);
    await dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await page.goBack();
    await expect(page).toHaveURL(appUrl);
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toHaveValue('3');
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    await page.goBack();
    await expect(page).toHaveURL(appUrl);
    await expect(dialog).toHaveCount(0);
    await expect(plan).toBeVisible();

    await page.goForward();
    await expect(planWizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(previousUrl);
    await page.goForward();
    await expect(plan).toBeVisible();
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
});

test('a reloaded root protects a pending Quick Log save without the Navigation API', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }));
    await page.goto('/');
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const planWizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(planWizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();
    await page.reload();
    await expect(plan).toBeVisible();
    await launcher(page).click();

    const dialog = sheet(page);
    const submit = dialog.locator('button[type="submit"]');
    await dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    const release = await holdRecordStore(page);
    const historyEntries = await trackHistory(page);
    try {
        await submit.click();
        await expect(submit).toBeDisabled();
        await page.goBack();
        await expect
            .poll(() => historyEntries.jsonValue())
            .toMatchObject([
                { view: 'home', depth: -1 },
                { view: 'home', depth: 0 },
            ]);
        await expect(dialog).toBeVisible();
    } finally {
        await release.evaluate(unlock => unlock());
    }

    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    expect(await events(page)).toMatchObject([{ doseMG: 3 }]);
    await page.goForward();
    await expect(planWizard).toBeVisible();
});

test('Forward while Quick Log is open stays in the app even with another document beyond Plan', async ({ page }) => {
    const futureUrl = 'http://future.example.test/';
    await page.route(futureUrl, route =>
        route.fulfill({ contentType: 'text/html', body: '<title>Future document</title><p>Future document</p>' }),
    );
    await page.goto('/');
    const appUrl = page.url();
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const planWizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(planWizard).toBeVisible();
    await page.goto(futureUrl);
    await page.goBack();
    // A cached document can still be on Plan. A fresh document resumes at its root.
    await expect(plan.or(planWizard)).toBeVisible();
    if (await planWizard.isVisible()) await page.goBack();
    await expect(plan).toBeVisible();
    await launcher(page).click();
    const dialog = sheet(page);
    const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('3');

    const historyEntries = await trackHistory(page);
    await page.goForward();
    await expect(page).toHaveURL(appUrl);
    await expect
        .poll(() => historyEntries.jsonValue())
        .toMatchObject([
            { view: 'plan', depth: 1 },
            { view: 'home', depth: 0 },
        ]);
    await expect(amount).toHaveValue('3');

    // Let a second traversal land one entry below the expected root.
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const releaseCorrection = await page.evaluateHandle(() => {
        const go = history.go;
        let held = false;
        history.go = delta => {
            if (delta === -1) held = true;
            else go.call(history, delta);
        };
        return () => {
            history.go = go;
            go.call(history, -2);
            return held;
        };
    });
    await page.goForward();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'plan', depth: 1 });
    expect(await releaseCorrection.evaluate(release => release())).toBe(true);
    await expect
        .poll(() => historyEntries.jsonValue())
        .toMatchObject([
            { view: 'plan', depth: 1 },
            { view: 'home', depth: 0 },
            { view: 'plan', depth: 1 },
            { view: 'home', depth: -1 },
            { view: 'home', depth: 0 },
        ]);
    await expect(dialog).toBeVisible();
    await expect(amount).toHaveValue('3');
    await page.clock.resume();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.goForward();
    await expect(planWizard).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(futureUrl);
});

for (const draft of ['an entered dose', 'a retained patch rate', 'an uncommitted time digit'] as const) {
    test(`Forward directly to another document warns while Quick Log has ${draft}`, async ({ page }) => {
        const futureUrl = 'http://future.example.test/';
        await page.route(futureUrl, route =>
            route.fulfill({ contentType: 'text/html', body: '<title>Future document</title><p>Future document</p>' }),
        );
        await page.goto('/');
        const appUrl = page.url();
        const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
        await plan.click();
        await expect(page.getByRole('region', { name: 'Add a drug', exact: true })).toBeVisible();
        await page.goBack();
        await expect(plan).toBeVisible();
        await page.goto(futureUrl);
        await page.goBack();
        await expect(plan).toBeVisible();
        await launcher(page).click();
        const dialog = sheet(page);
        const amount = dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true });
        const rate = dialog.getByRole('textbox', { name: /^Rate / });
        const hour = dialog.getByRole('textbox', { name: 'Hour', exact: true });
        const timeButton = dialog.getByRole('button', { name: /^Time / });
        let initialHour = '';
        if (draft === 'a retained patch rate') {
            // Return route and compound to the baseline so patchRate is the only change.
            const route = dialog.getByRole('button', { name: /^Route / });
            await route.click();
            await dialog.getByRole('option', { name: 'Patch apply', exact: true }).click();
            await route.click();
            await rate.fill('50');
            await route.click();
            await dialog.getByRole('option', { name: 'Sublingual', exact: true }).click();
            await route.click();
            const compound = dialog.getByRole('button', { name: /^Compound / });
            await compound.click();
            await dialog.getByRole('option', { name: /^Estradiol valerate \(EV\)/ }).click();
            await compound.click();
            await expect(amount).toHaveValue('');
        } else if (draft === 'an uncommitted time digit') {
            const initialTimeLabel = (await timeButton.textContent()) ?? '';
            await timeButton.click();
            initialHour = await hour.inputValue();
            await hour.click();
            await page.keyboard.type('1');
            await expect(hour).toBeFocused();
            await expect(hour).toHaveValue('1');
            await expect(timeButton).toHaveText(initialTimeLabel);
        } else {
            await amount.fill('3');
        }

        const warning = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
            expect(dialog.type()).toBe('beforeunload');
            await dialog.dismiss();
        });
        // The canceled traversal never commits a new document.
        await page.evaluate(() => history.forward());
        await warning;
        await expect(page).toHaveURL(appUrl);
        if (draft === 'a retained patch rate') {
            const route = dialog.getByRole('button', { name: /^Route / });
            await route.click();
            await dialog.getByRole('option', { name: 'Patch apply', exact: true }).click();
            await route.click();
            await expect(rate).toHaveValue('50');
        } else if (draft === 'an uncommitted time digit') {
            await expect(hour).toHaveValue('1');
            // Restoring the original two-digit hour clears the pending draft while the sheet stays open.
            await hour.fill(initialHour);
            await expect(hour).toHaveValue(initialHour);
            await expect(timeButton).toHaveAccessibleName('Time Now');
            let warningAfterRestore: string | undefined;
            page.once('dialog', async d => {
                warningAfterRestore = d.type();
                await d.accept();
            });
            await page.goForward();
            await expect(page).toHaveURL(futureUrl);
            expect(warningAfterRestore).toBeUndefined();
            return;
        } else {
            await expect(amount).toHaveValue('3');
        }
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);

        let warningAfterClose: string | undefined;
        page.once('dialog', async dialog => {
            warningAfterClose = dialog.type();
            await dialog.accept();
        });
        await page.goForward();
        await expect(page).toHaveURL(futureUrl);
        expect(warningAfterClose).toBeUndefined();
    });
}

test('a stalled Forward correction while Quick Log is open does not render an orphaned Plan branch', async ({
    page,
}) => {
    await page.goto('/');
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(wizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();

    const historyTab = page.getByRole('button', { name: 'History', exact: true });
    await historyTab.click();
    await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();

    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const restore = await page.evaluateHandle(() => {
        const go = history.go;
        let held = false;
        history.go = delta => {
            if (delta < 0) held = true;
            else go.call(history, delta);
        };
        return (replay: boolean) => {
            history.go = go;
            if (held && replay) go.call(history, -1);
            return held;
        };
    });

    await page.goForward();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'plan', depth: 1 });
    await page.clock.fastForward(1001);

    await expect(sheet(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();
    await expect(historyTab).toHaveAttribute('aria-current', 'page');
    await expect(wizard).toHaveCount(0);

    expect(await restore.evaluate(run => run(true))).toBe(true);
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'history', depth: 0 });
    await expect(sheet(page)).toBeVisible();
    await page.clock.resume();
});

for (const timing of ['on close', 'before close'] as const) {
    test(`a stalled Forward correction that returns ${timing} restores Overview without duplicating Plan`, async ({
        page,
    }) => {
        await page.goto('/');
        const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
        const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
        const historyEntry = () => page.evaluate(() => history.state);
        await plan.click();
        await expect(wizard).toBeVisible();
        const originalPlan = await historyEntry();
        expect(originalPlan).toMatchObject({ view: 'plan', depth: 1 });
        const historyLength = await page.evaluate(() => history.length);
        await page.goBack();
        await expect(plan).toBeVisible();
        const overview = await historyEntry();

        await launcher(page).click();
        await expect(sheet(page)).toBeVisible();
        await page.clock.install();
        await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
        const restore = await page.evaluateHandle(() => {
            const go = history.go;
            const held: number[] = [];
            history.go = delta => {
                if (delta === -1) held.push(delta);
                else go.call(history, delta);
            };
            return (release: boolean) => {
                history.go = go;
                if (release && held.length === 1) go.call(history, held[0]);
                return held;
            };
        });

        await page.goForward();
        await expect.poll(historyEntry).toEqual(originalPlan);
        await page.clock.fastForward(1001);
        await expect(sheet(page)).toBeVisible();
        await expect(wizard).toHaveCount(0);
        expect(await restore.evaluate((run, release) => run(release), timing === 'before close')).toEqual([-1]);
        if (timing === 'before close') {
            await expect.poll(historyEntry).toEqual(overview);
            await expect(sheet(page)).toBeVisible();
        }

        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
        await expect.poll(historyEntry).toEqual(overview);
        await plan.click();
        await expect(wizard).toBeVisible();
        expect(await historyEntry()).toEqual(originalPlan);
        expect(await page.evaluate(() => history.length)).toBe(historyLength);
        await page.getByRole('button', { name: /^Add a drug\s*, Back$/ }).click();
        await expect(plan).toBeVisible();
        await expect.poll(historyEntry).toEqual(overview);
        await page.clock.resume();
    });
}

test('a Quick Log retry without a browser destination does not block the next tab tap', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight\b/ }).click();
    const weight = page.getByRole('spinbutton', { name: 'Weight', exact: true });
    await expect(weight).toBeVisible();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'settings-weight', depth: 2 });
    await launcher(page).click();
    const dialog = sheet(page);
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'true');

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const makeDestinationUnavailable = await page.evaluateHandle(() => {
        const go = history.go;
        const held: number[] = [];
        history.go = delta => {
            if (delta === 1) held.push(delta);
            else go.call(history, delta);
        };
        return () => {
            history.go = go;
            const navigation = (
                window as Window & { navigation: { currentEntry: { index: number }; entries: () => unknown[] } }
            ).navigation;
            const entries = navigation.entries.bind(navigation);
            navigation.entries = () => entries().slice(0, navigation.currentEntry.index + 1);
            return held;
        };
    });
    await page.goBack();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'settings', cat: 'general', depth: 1 });
    await page.clock.fastForward(1001);
    expect(await makeDestinationUnavailable.evaluate(run => run())).toEqual([1]);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    // The clock is still paused. A phantom retry watchdog cannot rescue this tap.
    await expect(page.getByRole('heading', { name: 'Dose history', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'history', depth: 0 });
    await page.clock.resume();
});

test('a stalled Back consumed by a Quick Log selector on a legacy stack arms the unload guard', async ({ page }) => {
    const previousUrl = 'http://previous.example.test/';
    await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }));
    await page.route(previousUrl, route =>
        route.fulfill({ contentType: 'text/html', body: '<title>Previous document</title><p>Previous document</p>' }),
    );
    await page.goto(previousUrl);
    await page.goto('/');
    const appUrl = page.url();
    await page.evaluate(() => {
        history.replaceState({ hrtNav: 1, view: 'home', depth: 0 }, '');
        history.pushState({ hrtNav: 1, view: 'plan', depth: 1 }, '');
    });
    await page.goBack();
    await page.goForward();
    await expect(page.getByRole('region', { name: 'Add a drug', exact: true })).toBeVisible();
    expect(await page.evaluate(() => history.state)).toEqual({ hrtNav: 1, view: 'plan', depth: 1 });

    await launcher(page).click();
    const dialog = sheet(page);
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
    expect(await page.evaluate(() => history.state)).toEqual({ hrtNav: 1, view: 'home', depth: 0 });
    await page.clock.fastForward(1001);
    expect(await restore.evaluate(run => run())).toBe(true);

    const warning = page.waitForEvent('dialog', { timeout: 5000 }).then(async d => {
        expect(d.type()).toBe('beforeunload');
        await d.dismiss();
    });
    await page.evaluate(() => history.back());
    await warning;
    await expect(page).toHaveURL(appUrl);
    await expect(dialog).toBeVisible();

    await page.clock.resume();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toEqual({ hrtNav: 1, view: 'plan', depth: 1 });
    let warningAfterClose: string | undefined;
    page.once('dialog', async d => {
        warningAfterClose = d.type();
        await d.accept();
    });
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Medication plan', exact: true })).toBeVisible();
    expect(await page.evaluate(() => history.state)).toEqual({ hrtNav: 1, view: 'home', depth: 0 });
    await page.goBack();
    await expect(page).toHaveURL(previousUrl);
    expect(warningAfterClose).toBeUndefined();
});

test('Back warns on an unguarded legacy root while Quick Log is untouched and keeps Plan reachable', async ({
    page,
}) => {
    const previousUrl = 'http://previous.example.test/';
    await page.route(previousUrl, route =>
        route.fulfill({ contentType: 'text/html', body: '<title>Previous document</title><p>Previous document</p>' }),
    );
    await page.goto(previousUrl);
    await page.goto('/');
    const appUrl = page.url();
    await page.evaluate(() => {
        history.replaceState({ hrtNav: 1, view: 'home', depth: 0 }, '');
        history.pushState({ hrtNav: 1, view: 'plan', depth: 1 }, '');
    });
    await page.goBack();
    await expect.poll(() => page.evaluate(() => history.state)).toEqual({ hrtNav: 1, view: 'home', depth: 0 });

    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();

    const warning = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
        expect(dialog.type()).toBe('beforeunload');
        await dialog.dismiss();
    });
    await page.evaluate(() => history.back());
    await warning;
    await expect(page).toHaveURL(appUrl);
    await expect(sheet(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);

    await page.goForward();
    await expect(page.getByRole('region', { name: 'Add a drug', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Medication plan', exact: true })).toBeVisible();

    let warningAfterClose: string | undefined;
    page.once('dialog', async dialog => {
        warningAfterClose = dialog.type();
        await dialog.accept();
    });
    await page.goBack();
    await expect(page).toHaveURL(previousUrl);
    expect(warningAfterClose).toBeUndefined();
});

test('ordinary Back can reach the first browser entry when Quick Log is closed', async ({ page }) => {
    await page.goto('/');
    const driver = await page.context().newCDPSession(page);
    await driver.send('Page.resetNavigationHistory');
    expect(await page.evaluate(() => history.length)).toBe(1);
    const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    await plan.click();
    await expect(wizard).toBeVisible();
    await page.goBack();
    await expect(plan).toBeVisible();
    await page.goBack();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: -1 });
    await expect(plan).toBeVisible();

    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
});

test('retapping Settings after canceling Quick Log keeps the Settings list and its Forward category', async ({
    page,
}) => {
    await page.goto('/');
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    const general = page.getByRole('button', { name: /^General/ });
    const category = page.getByRole('heading', { name: /^General\b/ });
    await settings.click();
    await general.click();
    await expect(category).toBeVisible();
    await page.goBack();
    await expect(general).toBeVisible();
    await launcher(page).click();
    await expect(sheet(page)).toBeVisible();
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'settings', depth: 0 });
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await settings.click();
    await expect(general).toBeVisible();
    await page.goForward();
    await expect(category).toBeVisible();
});

test('a stale Quick Log Forward entry leaves an active page confirmation intact', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    // Earlier versions stored closed sheets as separate browser history entries.
    await page.evaluate(() => history.pushState({ hrtNav: 1, view: 'history', depth: 1, overlay: 'quick-log' }, ''));
    await page.goBack();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    await main.getByRole('button', { name: 'Load template' }).click();
    await main.getByRole('button', { name: 'Delete ' + template.name }).click();
    const pagePrompt = main.getByRole('group', { name: 'Delete this template?' });
    await expect(pagePrompt).toBeVisible();

    await expect.poll(() => page.evaluate(() => history.state)).toMatchObject({ view: 'history', depth: 0 });

    const historyEntries = await trackHistory(page);
    await page.goForward();
    await expect
        .poll(() => historyEntries.jsonValue())
        .toMatchObject([
            { view: 'history', depth: 1, overlay: 'quick-log' },
            { view: 'history', depth: 0 },
        ]);
    await expect(sheet(page)).toHaveCount(0);
    await expect(pagePrompt).toBeVisible();
});

test('enlarged Quick Log prompt in a very short viewport reveals the initially focused action inside the scroll pane', async ({
    page,
}) => {
    await page.setViewportSize({ width: 320, height: 420 });
    const dialog = await openSheet(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await dialog.getByRole('option', { name: 'Injection', exact: true }).click();
    await route.click();
    await dialog.getByRole('button', { name: /^Usage & dosage/ }).click();
    const reference = dialog.getByRole('link', { name: 'Injectable E2 simulator (English)' });
    await reference.scrollIntoViewIfNeeded();
    await reference.click();

    const scroller = dialog.locator('[data-prompt-area]');
    const okBtn = scroller.getByRole('group', { name: /transfemscience\.org/ }).getByRole('button', {
        name: 'OK',
        exact: true,
    });
    await expect(okBtn).toBeFocused();
    await expect
        .poll(async () => {
            const [sBox, bBox] = await Promise.all([scroller.boundingBox(), okBtn.boundingBox()]);
            return !!sBox && !!bBox && bBox.y >= sBox.y - 2 && bBox.y + bBox.height <= sBox.y + sBox.height + 2;
        })
        .toBe(true);
});
