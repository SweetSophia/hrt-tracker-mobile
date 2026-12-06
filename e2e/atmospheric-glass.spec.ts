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

test('floating Quick Log button clears the Pink cat swatch at max scroll on mobile', async ({ context, page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^General/ }).click();
    const main = page.getByRole('main');
    await main.evaluate(el => {
        el.scrollTop = el.scrollHeight;
    });
    const pink = main.getByRole('button', { name: 'Pink', exact: true });
    await expect(pink).toBeVisible();
    const hitSelf = await pink.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !!hit && el.contains(hit);
    });
    expect(hitSelf).toBe(true);
    await pink.click();
    await expect(pink).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('narrow Plan delete confirmation anchors directly under the first medication row', async ({ context, page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const plan = [1, 2, 3].map(mg => ({
        id: `plan-${mg}`,
        route: 'oral',
        ester: 'EV',
        doseMG: mg,
        everyDays: 1,
        timesPerDay: 1,
        extras: {},
    }));
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify(plan) }));
    await gotoApp(page);
    await page.getByRole('button', { name: /Medication plan/i }).click();
    await page.getByRole('button', { name: /Oral estradiol valerate 1 mg/i }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).first().click();

    const prompt = page.getByRole('group', { name: /Oral estradiol valerate 1 mg/i });
    const secondRow = page.getByRole('button', { name: /Oral estradiol valerate 2 mg/i });
    await expect(prompt).toBeVisible();
    const [promptBox, secondBox] = await Promise.all([prompt.boundingBox(), secondRow.boundingBox()]);
    expect(promptBox!.y + promptBox!.height).toBeLessThanOrEqual(secondBox!.y + 4);
    await prompt.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(prompt).toHaveCount(0);
});

test('German Weight help copy stays inside the viewport at 320px', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedStorage(context, baseStorage({ 'hrt-lang': 'de' }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
    await page.getByRole('button', { name: /^Allgemein/ }).click();
    await page.getByRole('button', { name: /^Gewicht/ }).click();
    const main = page.getByRole('main');
    await expect(main.getByText(/Spitzenkonzentration/)).toBeVisible();
    const descBox = (await main.getByText(/Spitzenkonzentration/).boundingBox())!;
    expect(descBox.x + descBox.width).toBeLessThanOrEqual(320);
    await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('Quick Log modal honors Mono grayscale and clears filter in forced colors', async ({ context, page }) => {
    await seedStorage(context, baseStorage({ 'app-theme': 'mono' }));
    await gotoApp(page);
    await page.getByRole('button', { name: /Quick log dose/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCSS('filter', 'grayscale(1)');
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(dialog).toHaveCSS('filter', 'none');
});

test('selected Calibration cards stay opaque with Reduce transparency and glass actions show hover fill', async ({
    context,
    page,
}) => {
    await seedStorage(context, baseStorage({ 'app-reduced-transparency': 'false' }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    const calBtn = page.getByRole('button', { name: /Calibration settings/i });
    const restingBg = await calBtn.evaluate(el => getComputedStyle(el).backgroundColor);
    await calBtn.hover();
    await expect.poll(() => calBtn.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(restingBg);
    await calBtn.click();

    const guideBtn = page.getByRole('button', { name: /How these methods work/i });
    const guideRestingBg = await guideBtn.evaluate(el => getComputedStyle(el).backgroundColor);
    await guideBtn.hover();
    await expect.poll(() => guideBtn.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(guideRestingBg);

    const assertSelectedOpaque = async () => {
        const selectedCards = page.locator('button.glass-lens[aria-pressed="true"]');
        const count = await selectedCards.count();
        expect(count).toBeGreaterThanOrEqual(2);
        for (let i = 0; i < count; i++) {
            await expect
                .poll(() =>
                    selectedCards.nth(i).evaluate(el => {
                        const bg = getComputedStyle(el).backgroundColor;
                        const ctx = document.createElement('canvas').getContext('2d')!;
                        ctx.clearRect(0, 0, 1, 1);
                        ctx.fillStyle = bg;
                        ctx.fillRect(0, 0, 1, 1);
                        return ctx.getImageData(0, 0, 1, 1).data[3];
                    }),
                )
                .toBe(255);
        }
    };

    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await assertSelectedOpaque();
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    await page.evaluate(() => document.documentElement.setAttribute('data-reduced-transparency', 'true'));
    await assertSelectedOpaque();
});

test('landscape sidebar respects simulated horizontal safe-area insets', async ({ context, page }) => {
    await page.setViewportSize({ width: 812, height: 375 });
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await page.evaluate(() => {
        document.documentElement.style.setProperty('--safe-inline-start', '44px');
        document.documentElement.style.setProperty('--safe-inline-end', '44px');
    });
    const overviewBtn = page.locator('.side-nav').getByRole('button', { name: 'Overview', exact: true });
    await expect(overviewBtn).toBeVisible();
    const box = (await overviewBtn.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(44);
});
