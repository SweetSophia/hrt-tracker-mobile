import { expect, test, type Page } from '@playwright/test';
import { baseStorage, seedStorage } from './helpers';

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 900 };
test.use({ viewport: phone, reducedMotion: 'reduce', serviceWorkers: 'block' });

test.beforeEach(async ({ baseURL, context, page }) => {
    await seedStorage(
        context,
        baseStorage({
            auth_token: 'SYNTHETIC-E2E-TOKEN',
            auth_user: JSON.stringify({ id: 'synthetic-admin', username: 'synthetic-admin', isAdmin: true }),
        }),
    );
    const origin = new URL('/', baseURL).origin;
    await context.route('**/*', async route => {
        const { origin: requestOrigin, pathname } = new URL(route.request().url());
        if (requestOrigin !== origin) return route.abort();
        if (!pathname.startsWith('/api/')) return route.continue();
        if (route.request().method() === 'GET') {
            if (pathname === '/api/admin/users') return route.fulfill({ json: { users: [], total: 0 } });
            if (pathname === '/api/notice' || pathname === '/api/admin/notice') {
                return route.fulfill({ json: { notice: null } });
            }
        }
        return route.fulfill({ status: 404, json: {} });
    });
    await page.goto('/');
});

const historyEntry = (page: Page) => page.evaluate(() => history.state);
const usersLink = (page: Page) => page.getByRole('button', { name: /^Users Accounts/ });
const generalBack = (page: Page) => page.getByRole('button', { name: /^General\s*, Back$/ });
const usersBack = (page: Page) => page.getByRole('button', { name: /^Users\s*, Back$/ });

async function openAdminFromSettings(page: Page) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    const general = await historyEntry(page);
    expect(general).toMatchObject({ view: 'settings', depth: 1, cat: 'general' });
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(usersLink(page)).toBeVisible();
    const admin = await historyEntry(page);
    expect(admin).toMatchObject({ view: 'admin', depth: 2 });
    return { admin, general };
}

async function holdQuickLogCorrection(page: Page) {
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await expect(sheet).toBeVisible();

    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    const restore = await page.evaluateHandle(() => {
        const go = history.go;
        let correction = 0;
        history.go = (delta = 0) => {
            if (delta > 0) correction = delta;
            else go.call(history, delta);
        };
        return () =>
            new Promise(resolve => {
                history.go = go;
                if (!correction) {
                    resolve(null);
                    return;
                }
                window.addEventListener('popstate', event => resolve(event.state), { once: true });
                go.call(history, correction);
            });
    });
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    return restore;
}

test('an Admin category tap during Quick Log correction drills down from the Admin list', async ({ page }) => {
    const { admin, general } = await openAdminFromSettings(page);
    const restore = await holdQuickLogCorrection(page);
    expect(await historyEntry(page)).toEqual(general);

    await usersLink(page).click();
    expect(await historyEntry(page)).toEqual(general);
    expect(await restore.evaluate(run => run())).toEqual(admin);
    await expect(usersBack(page)).toBeVisible();
    const users = await historyEntry(page);
    expect(users).toMatchObject({ view: 'admin', depth: 3, cat: 'users' });

    await page.goBack();
    await expect(usersLink(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(admin);
    await page.goBack();
    await expect(generalBack(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(general);
});

test('an expired correction leaves the queued Admin category on its own stack', async ({ page }) => {
    const { admin, general } = await openAdminFromSettings(page);
    const restore = await holdQuickLogCorrection(page);
    expect(await historyEntry(page)).toEqual(general);

    await usersLink(page).click();
    await page.clock.fastForward(1001);
    await expect(generalBack(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(general);

    expect(await restore.evaluate(run => run())).toEqual(admin);
    await expect(usersLink(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(admin);
});

test('the category header Back returns to the Admin list after a held correction', async ({ page }) => {
    const { admin } = await openAdminFromSettings(page);
    await usersLink(page).click();
    await expect(usersBack(page)).toBeVisible();
    const users = await historyEntry(page);
    expect(users).toMatchObject({ view: 'admin', depth: 3, cat: 'users' });

    const restore = await holdQuickLogCorrection(page);
    expect(await historyEntry(page)).toEqual(admin);
    await usersBack(page).click();
    expect(await restore.evaluate(run => run())).toEqual(users);
    await expect(usersLink(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(admin);

    await page.goForward();
    await expect(usersBack(page)).toBeVisible();
    expect(await historyEntry(page)).toEqual(users);
});

test('Admin opened from the wide sidebar keeps its root after switching to phone layout', async ({ page }) => {
    await page.setViewportSize(desktop);
    await page.getByRole('button', { name: 'Admin', exact: true }).click();
    const system = page.getByRole('tab', { name: 'System', exact: true });
    await system.click();
    await expect(system).toHaveAttribute('aria-selected', 'true');
    expect(await historyEntry(page)).toMatchObject({ view: 'admin', depth: 0 });

    await page.setViewportSize(phone);
    await expect(usersLink(page)).toBeVisible();
    const restore = await holdQuickLogCorrection(page);
    const backstop = await historyEntry(page);
    expect(backstop).toMatchObject({ view: 'admin', depth: -1 });
    await usersLink(page).click();
    expect(await historyEntry(page)).toEqual(backstop);

    const root = await restore.evaluate(run => run());
    expect(root).toMatchObject({ view: 'admin', depth: 0 });
    await expect(usersBack(page)).toBeVisible();
    expect(await historyEntry(page)).toMatchObject({ view: 'admin', depth: 1, cat: 'users' });
    await usersBack(page).click();
    await expect(usersLink(page)).toBeVisible();
    await expect.poll(() => historyEntry(page)).toEqual(root);

    await page.setViewportSize(desktop);
    await expect(page.getByRole('tab', { name: 'Users', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(await historyEntry(page)).toEqual(root);
});
