import { expect, test, type Page } from '@playwright/test';
import { baseStorage, gotoApp, seedStorage } from './helpers';

async function openAppearance(page: Page) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^Appearance/ }).click();
    return page.getByRole('switch', { name: /Reduce transparency/ });
}

test('solid surfaces follow the device preference and track live OS changes', async ({ context, page }) => {
    await seedStorage(context, baseStorage({ 'app-theme': 'dark' }));
    await gotoApp(page);
    const toggle = await openAppearance(page);
    const lens = page.locator('.glass-lens-hero');
    await toggle.check();
    await expect(lens).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('.atmosphere-canvas')).toBeHidden();
    await toggle.uncheck();
    await expect(lens).not.toHaveCSS('backdrop-filter', 'none');

    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await expect(toggle).toHaveAccessibleName('Reduce transparency (System)');
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeDisabled();
    await expect(lens).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('html')).toHaveAttribute('data-reduced-transparency', 'false');
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await expect(lens).not.toHaveCSS('backdrop-filter', 'none');
});

test('Quick Log keeps a scrim and honors reduced motion and transparency', async ({ context, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedStorage(context, baseStorage({ 'app-reduced-transparency': 'true' }));
    await gotoApp(page);
    await page.getByRole('button', { name: /Quick log dose/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCSS('transition-duration', '0s');
    await expect(dialog).toHaveCSS('backdrop-filter', 'none');
    const backdrop = await dialog.evaluate(el => {
        const style = getComputedStyle(el, '::backdrop');
        return { color: style.backgroundColor, filter: style.backdropFilter };
    });
    expect(backdrop.color).not.toBe('rgba(0, 0, 0, 0)');
    expect(backdrop.filter).toBe('none');
});

test('forced colors retain the system palette and a visible switch thumb', async ({ context, page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await seedStorage(context, baseStorage({ 'app-theme': 'mono' }));
    await gotoApp(page);
    const toggle = await openAppearance(page);
    await expect(page.locator('html')).toHaveCSS('filter', 'none');
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeDisabled();
    const trackColor = await toggle.evaluate(el => getComputedStyle(el).backgroundColor);
    await expect(toggle.locator('.switch-knob')).not.toHaveCSS('background-color', trackColor);
});

test('chart readings keep text contrast on the elevated surface in all six palettes', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await openAppearance(page);
    for (const mode of ['Light', 'Dark']) {
        await page.getByRole('button', { name: mode, exact: true }).click();
        for (const palette of ['Terracotta', 'Plum', 'Teal']) {
            const choice = page.getByRole('button', { name: palette, exact: true });
            await choice.click();
            await expect(choice).toHaveAttribute('aria-pressed', 'true');
            const ratio = await page.evaluate(() => {
                const tokens = getComputedStyle(document.documentElement);
                const ctx = document.createElement('canvas').getContext('2d')!;
                const paint = (token: string) => {
                    ctx.fillStyle = tokens.getPropertyValue(token);
                    ctx.fillRect(0, 0, 1, 1);
                };
                const luminance = () => {
                    const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
                    const [r, g, b] = rgb.map(byte => {
                        const c = byte / 255;
                        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
                    });
                    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                };
                for (const token of ['--bg-canvas', '--orb-1', '--glass-lens', '--glass-elevated']) paint(token);
                const background = luminance();
                paint('--chart-line');
                const text = luminance();
                return (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05);
            });
            expect(ratio, `${mode} ${palette} tooltip`).toBeGreaterThanOrEqual(4.5);
        }
    }
});
