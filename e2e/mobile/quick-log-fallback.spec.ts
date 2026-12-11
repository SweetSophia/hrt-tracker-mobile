import { expect, test, type Page } from '@playwright/test';
import { baseStorage, seedStorage } from '../helpers';

test.use({ viewport: { width: 1000, height: 760 } });

test.beforeEach(async ({ context }) => {
    await seedStorage(context, baseStorage());
});

async function openFallback(page: Page) {
    await page.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined });
        Object.defineProperty(HTMLDialogElement.prototype, 'open', { value: undefined });
        Reflect.deleteProperty(HTMLElement.prototype, 'inert');
        // Chromium still enforces the attribute internally after removing the JS property.
        const setAttribute = HTMLElement.prototype.setAttribute;
        Object.defineProperty(HTMLElement.prototype, 'setAttribute', {
            value(this: HTMLElement, name: string, value: string) {
                if (name !== 'inert') setAttribute.call(this, name, value);
            },
        });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    const launcher = main.getByRole('button', { name: 'Add past doses', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    await launcher.click();
    await expect(dialog).toHaveAttribute('data-dialog-fallback', '');
    return { dialog, launcher };
}

test('fallback Escape dismisses the active layer and restores focus', async ({ page }) => {
    const { dialog, launcher } = await openFallback(page);
    const route = dialog.getByRole('button', { name: /^Route / });
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(route).toHaveAttribute('aria-expanded', 'false', { timeout: 2000 });
    await expect(route).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(launcher).toBeFocused();
});

const overview = (page: Page) =>
    page.getByRole('button', { name: 'Overview', exact: true, includeHidden: true }).filter({ visible: true });

test('fallback contains forward, reverse, and programmatic focus', async ({ page }) => {
    const { dialog } = await openFallback(page);
    const first = dialog.getByRole('button', { name: 'Cancel', exact: true }).first();
    const last = dialog.getByRole('button', { name: 'Next', exact: true });
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused({ timeout: 2000 });
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await overview(page).evaluate(button => button.focus());
    await expect(first).toBeFocused();
});

test('fallback backdrop blocks the underlying navigation and restores focus', async ({ page }) => {
    const { dialog, launcher } = await openFallback(page);
    const background = overview(page);
    const [position, title] = await Promise.all([
        background.boundingBox(),
        dialog.getByRole('heading', { name: 'Add past doses', exact: true }).boundingBox(),
    ]);
    if (!position || !title) throw new Error('Expected the modal title and sidebar');
    const outside = { x: position.x + position.width / 2, y: position.y + position.height / 2 };
    await background.evaluate(button =>
        button.addEventListener('click', () => button.setAttribute('data-clicked', '')),
    );
    await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
    await page.mouse.down();
    await page.mouse.move(outside.x, outside.y);
    await page.mouse.up();
    await expect(dialog).toBeVisible();

    await page.mouse.click(outside.x, outside.y);
    expect(await background.getAttribute('data-clicked', { timeout: 2000 })).toBeNull();
    await expect(dialog).toHaveCount(0);
    await expect(launcher).toBeFocused();
});

test('Quick Log closes after saving when the open property is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'open', { value: undefined });
    });
    await page.goto('/');
    const launcher = page.getByRole('button', { name: 'Quick log dose', exact: true });
    await launcher.click();
    const log = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await log.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('2.25');
    await log.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(log).toHaveCount(0, { timeout: 2000 });
    await expect(launcher).toBeFocused();
});
