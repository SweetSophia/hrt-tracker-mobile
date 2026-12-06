import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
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

test('dark dose template popup uses an elevated surface and keeps its inline prompt', async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    const template = {
        id: 'template-1',
        name: 'Synthetic tablet',
        route: 'oral',
        ester: 'EV',
        doseMG: 2,
        extras: {},
        createdAt: 1700000000000,
    };
    await seedStorage(context, baseStorage({ 'app-theme': 'dark', 'hrt-dose-templates': JSON.stringify([template]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Load template', exact: true }).click();
    const popup = dialog.locator('[data-prompt-area] [data-prompt-area]').locator('..');
    await expect(popup).toHaveCSS('backdrop-filter', /^blur\(/);
    await expect(popup).not.toHaveCSS('box-shadow', 'none');

    await popup.getByRole('button', { name: 'Delete Synthetic tablet', exact: true }).click();
    const confirmation = popup.getByRole('group', { name: 'Delete this template?' });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(popup).toBeVisible();

    await page.evaluate(() => document.documentElement.setAttribute('data-reduced-transparency', 'true'));
    await expect(popup).toHaveCSS('backdrop-filter', 'none');
    await expect(popup).toHaveCSS('background-color', /^rgb\(/);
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
    const firstRow = page.locator('.glass-lens > div').first();
    await firstRow.getByRole('button', { name: /Oral estradiol valerate 1 mg/i }).click();
    await firstRow.getByRole('button', { name: 'Delete', exact: true }).click();

    // Verify the prompt is actually anchored inside the first medication row (not the page banner)
    // and sits above the second medication row.
    await expect(page.locator('#prompt-slot [data-prompt]')).toHaveCount(0);
    const prompt = firstRow.getByRole('group', { name: /Oral estradiol valerate 1 mg/i });
    const secondRow = page.getByRole('button', { name: /Oral estradiol valerate 2 mg/i });
    await expect(prompt).toBeVisible();
    const [promptBox, secondBox] = await Promise.all([prompt.boundingBox(), secondRow.boundingBox()]);
    expect(promptBox!.y + promptBox!.height).toBeLessThanOrEqual(secondBox!.y + 4);
    await prompt.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(prompt).toHaveCount(0);
});

test('German Weight help copy and invalid validation message stay inside the viewport at 320px', async ({
    context,
    page,
}) => {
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

    const weightInput = main.getByRole('spinbutton', { name: 'Gewicht', exact: true });
    await weightInput.fill('1');
    await main.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(weightInput).toHaveAttribute('aria-invalid', 'true');
    const errorHelp = main.locator('#weight-help');
    await expect(errorHelp).toBeVisible();
    await expect(errorHelp).toHaveText('Das Gewicht muss zwischen 20 und 400 kg liegen.', { useInnerText: true });
    const errorBox = (await errorHelp.boundingBox())!;
    expect(errorBox.x + errorBox.width).toBeLessThanOrEqual(320);
    await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

async function openEnlargedGermanWeight(page: Page, context: BrowserContext) {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedStorage(context, baseStorage({ 'hrt-lang': 'de', 'hrt-weight': '70' }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Einstellungen', exact: true }).tap();
    await page.getByRole('button', { name: /^Allgemein/ }).tap();
    await page.getByRole('button', { name: /^Gewicht/ }).tap();
    await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
    return page.getByRole('main');
}

function allTextFragmentsAreUnobscured(locator: Locator) {
    return locator.evaluate(el => {
        const pane = el.closest('main')?.getBoundingClientRect();
        const painted = { opacityProperty: true, visibilityProperty: true };
        if (!pane || !el.checkVisibility(painted)) return false;

        // Measure the chrome while it moves so the assertion waits for it to clear the text.
        const chrome = [...document.querySelectorAll('main .glass-bar, .bottom-nav, .bottom-fab')]
            .filter(part => part.checkVisibility(painted))
            .map(part => part.getBoundingClientRect());
        const range = document.createRange();
        range.selectNodeContents(el);
        const fragments = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);

        return (
            fragments.length > 0 &&
            fragments.every(rect => {
                const insidePane =
                    rect.left >= Math.max(0, pane.left) &&
                    rect.right <= Math.min(innerWidth, pane.right) &&
                    rect.top >= Math.max(0, pane.top) &&
                    rect.bottom <= Math.min(innerHeight, pane.bottom);
                const clearsChrome = chrome.every(
                    box =>
                        rect.right <= box.left ||
                        rect.left >= box.right ||
                        rect.bottom <= box.top ||
                        rect.top >= box.bottom,
                );
                const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                return insidePane && clearsChrome && el.contains(hit);
            })
        );
    });
}

test.describe('enlarged text in Settings on a touch screen', () => {
    test.use({ hasTouch: true, isMobile: true });

    test('Russian Appearance fits the preview and transparency controls at 320px with enlarged text', async ({
        context,
        page,
    }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await seedStorage(context, baseStorage({ 'hrt-lang': 'ru' }));
        await page.goto('/');
        await page.getByRole('button', { name: 'Настройки', exact: true }).tap();
        await page.getByRole('button', { name: /^Общие/ }).tap();
        await page.getByRole('button', { name: /^Оформление/ }).tap();
        await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));

        const main = page.getByRole('main');
        const rows = main.locator('.glass-lens-hero > div:first-child, #appearance-glass-section + div');
        await expect(rows).toHaveCount(2);
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await expect
            .poll(() =>
                rows.evaluateAll(elements =>
                    elements.every(row => {
                        const { left, right } = row.getBoundingClientRect();
                        const range = document.createRange();
                        range.selectNodeContents(row);
                        return [...range.getClientRects()].every(
                            rect => rect.left >= left - 1 && rect.right <= right + 1,
                        );
                    }),
                ),
            )
            .toBe(true);
        await expect(main.getByRole('switch', { name: 'Уменьшить прозрачность', exact: true })).toBeVisible();
    });

    test('German Age Settings reflows at 320px with 200% root text', async ({ context, page }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await seedStorage(context, baseStorage({ 'hrt-lang': 'de', 'app-age-beta': 'true' }));
        await page.goto('/');
        await page.getByRole('button', { name: 'Einstellungen', exact: true }).tap();
        await page.getByRole('button', { name: /^Allgemein/ }).tap();
        await page.getByRole('button', { name: 'Alter Nicht festgelegt', exact: true }).tap();
        const main = page.getByRole('main');
        const input = main.getByRole('spinbutton', { name: 'Geburtsjahr' });
        await expect(input).toBeVisible();
        await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

        await input.fill('1');
        await input.press('Enter');
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        await expect(input).toHaveAccessibleDescription(/^Das Geburtsjahr muss zwischen/);
        const fieldOverflow = await input.evaluate(el => {
            const field = el.getBoundingClientRect();
            const card = el.closest('.glass-lens')!.getBoundingClientRect();
            return Math.max(card.left - field.left, field.right - card.right);
        });
        expect(fieldOverflow).toBeLessThanOrEqual(1);
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    });

    test('General keeps labels, values, and switches inside their rows at 360px', async ({ context, page }) => {
        await page.setViewportSize({ width: 360, height: 640 });
        await seedStorage(context, baseStorage({ 'app-theme': 'system' }));
        await gotoApp(page);
        await page.getByRole('button', { name: 'Settings', exact: true }).tap();
        await page.getByRole('button', { name: /^General/ }).tap();
        await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));

        const main = page.getByRole('main');
        const rows = main.getByRole('button', {
            name: /^(Support this project|HRT mode Feminizing HRT|Language English|Appearance System)/,
        });
        await expect(rows).toHaveCount(4);
        await expect
            .poll(() =>
                rows.evaluateAll(elements =>
                    elements.flatMap(row => {
                        const box = row.getBoundingClientRect();
                        const range = document.createRange();
                        range.selectNodeContents(row);
                        const contents = range.getBoundingClientRect();
                        return contents.left < box.left - 1 || contents.right > box.right + 1 ? [row.textContent] : [];
                    }),
                ),
            )
            .toEqual([]);
        const switches = main.getByRole('switch', { name: /Age adjustment|Prediction curve|Pixel cats/ });
        await expect(switches).toHaveCount(3);
        await expect
            .poll(() =>
                switches.evaluateAll(elements =>
                    elements.every(control => {
                        const row = control.closest('.settings-section > div');
                        const label = control instanceof HTMLButtonElement ? control.labels?.[0] : null;
                        if (!row || !label || !row.contains(label)) return false;

                        const rowBox = row.getBoundingClientRect();
                        const switchBox = control.getBoundingClientRect();
                        const labelBox = label.getBoundingClientRect();
                        const range = document.createRange();
                        range.selectNodeContents(label);
                        const textBox = range.getBoundingClientRect();

                        return (
                            switchBox.top >= Math.max(labelBox.bottom, textBox.bottom) - 1 &&
                            [switchBox, labelBox, textBox].every(
                                box =>
                                    box.width > 0 &&
                                    box.height > 0 &&
                                    box.left >= rowBox.left - 1 &&
                                    box.right <= rowBox.right + 1 &&
                                    box.top >= rowBox.top - 1 &&
                                    box.bottom <= rowBox.bottom + 1,
                            )
                        );
                    }),
                ),
            )
            .toBe(true);
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await main.getByRole('button', { name: 'Appearance System', exact: true }).tap();
        await expect(page.getByRole('switch', { name: /Reduce transparency/ })).toBeVisible();
    });

    test('German Weight brings validation into view after each invalid Save at 320px', async ({ context, page }) => {
        const main = await openEnlargedGermanWeight(page, context);
        const input = main.getByRole('spinbutton', { name: 'Gewicht', exact: true });
        const save = main.getByRole('button', { name: 'Speichern', exact: true });
        const help = main.locator('#weight-help');
        await input.fill('1');
        for (let attempt = 0; attempt < 2; attempt++) {
            await save.scrollIntoViewIfNeeded();
            await save.tap();
            await expect(input).toHaveAttribute('aria-invalid', 'true');
            await expect(help).toHaveText('Das Gewicht muss zwischen 20 und 400 kg liegen.');
            await expect.poll(() => allTextFragmentsAreUnobscured(help)).toBe(true);
            await expect(help).toBeFocused();
        }
        await expect(input).toHaveValue('1');
        expect(await page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('70');
    });

    test('German Weight clears the dock after tapping Save below the error in a short pane', async ({
        context,
        page,
    }) => {
        const main = await openEnlargedGermanWeight(page, context);
        await page.setViewportSize({ width: 320, height: 460 });
        const input = main.getByRole('spinbutton', { name: 'Gewicht', exact: true });
        const save = main.getByRole('button', { name: 'Speichern', exact: true });
        const help = main.locator('#weight-help');
        const dock = page.locator('.bottom-nav');
        const fab = page.locator('.bottom-fab');
        await input.fill('1');
        for (let attempt = 0; attempt < 2; attempt++) {
            // Scroll to the end to show the dock, then bring Save above it.
            await main.evaluate(el => {
                el.scrollTop = el.scrollHeight;
            });
            await expect(dock).not.toHaveAttribute('data-hidden', '');
            await expect(dock).toHaveCSS('opacity', '1');
            await expect(fab).toHaveCSS('opacity', '1');
            await save.evaluate(button => {
                const pane = button.closest('main')!;
                const dock = document.querySelector('.bottom-nav')!;
                pane.scrollTop += button.getBoundingClientRect().bottom - dock.getBoundingClientRect().top + 4;
            });
            await expect
                .poll(() =>
                    save.evaluate(button => {
                        const { x, y, width, height } = button.getBoundingClientRect();
                        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
                        return hit !== null && button.contains(hit);
                    }),
                )
                .toBe(true);
            const scrollBefore = await main.evaluate(el => el.scrollTop);
            await save.tap();
            await expect(input).toHaveAttribute('aria-invalid', 'true');
            await expect(help).toHaveText('Das Gewicht muss zwischen 20 und 400 kg liegen.');
            const scrollAfter = await main.evaluate(el => el.scrollTop);
            expect(scrollBefore - scrollAfter).toBeGreaterThan(24);
            await expect(dock).toHaveAttribute('data-hidden', '');
            await expect(fab).toHaveAttribute('data-hidden', '');
            await expect
                .poll(() =>
                    page.evaluate(() =>
                        [...document.querySelectorAll('.bottom-nav, .bottom-fab')].every(
                            part => !part.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
                        ),
                    ),
                )
                .toBe(true);
            await expect.poll(() => allTextFragmentsAreUnobscured(help)).toBe(true);
            await expect(help).toBeFocused();
        }
        await expect(input).toHaveValue('1');
        expect(await page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('70');
    });

    test('German Weight keeps the field editable after invalid Enter at 320px', async ({ context, page }) => {
        const main = await openEnlargedGermanWeight(page, context);
        const input = main.getByRole('spinbutton', { name: 'Gewicht', exact: true });
        const help = main.locator('#weight-help');

        await input.fill('1');
        await page.keyboard.press('Enter');
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        await expect(help).toHaveText('Das Gewicht muss zwischen 20 und 400 kg liegen.');
        await expect(input).toBeFocused();
        await expect
            .poll(() =>
                input.evaluate(el => {
                    const { x, y, width, height } = el.getBoundingClientRect();
                    return document.elementFromPoint(x + width / 2, y + height / 2) === el;
                }),
            )
            .toBe(true);
        await expect.poll(() => allTextFragmentsAreUnobscured(help)).toBe(true);

        await page.keyboard.type('20');
        await expect(input).toHaveValue('120');
        await expect(input).toHaveAttribute('aria-invalid', 'false');
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('120');
    });
});

test('Quick Log modal honors Mono grayscale with a visible neutral scrim and clears filter in forced colors', async ({
    context,
    page,
}) => {
    await seedStorage(context, baseStorage({ 'app-theme': 'mono' }));
    await gotoApp(page);
    await page.getByRole('button', { name: /Quick log dose/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCSS('filter', 'grayscale(1)');
    await expect
        .poll(() =>
            dialog.evaluate(el => {
                const { display, opacity, visibility } = getComputedStyle(el, '::backdrop');
                return {
                    visible: el.matches(':modal') && display !== 'none' && visibility === 'visible',
                    opacity,
                };
            }),
        )
        .toEqual({ visible: true, opacity: '1' });
    const [red, green, blue, alpha] = await dialog.evaluate(el => {
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.fillStyle = getComputedStyle(el, '::backdrop').backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
    expect(alpha, 'Mono backdrop color alpha').toBeGreaterThan(0);
    expect([green, blue], 'Mono backdrop color channels').toEqual([red, red]);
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
    await page.mouse.move(0, 0);
    const restingBg = await calBtn.evaluate(el => getComputedStyle(el).backgroundColor);
    await calBtn.hover();
    await expect.poll(() => calBtn.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(restingBg);
    await calBtn.click();

    const guideBtn = page.getByRole('button', { name: /How these methods work/i });
    await page.mouse.move(0, 0);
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

test('Sidebar exposes its brand with the wordmark collapsed or expanded', async ({ context, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const sidebar = page.locator('.side-nav');
    const wordmark = sidebar.locator('.side-label').filter({ hasText: 'MiaoTracker' });
    const brand = '- navigation:\n  - text: MiaoTracker';
    await page.getByRole('main').hover();
    await expect(wordmark).toHaveCSS('opacity', '0');
    await expect(sidebar.locator('div[aria-label="MiaoTracker"]:not([role])')).toHaveCount(0);
    await expect(sidebar).toMatchAriaSnapshot(brand);

    await sidebar.locator('img').hover();
    await expect(wordmark).toHaveCSS('opacity', '1');
    await expect(sidebar).toMatchAriaSnapshot(brand);
});

test('Overview estimate explainer and Share touch targets do not overlap on narrow touch screens', async ({
    browser,
}) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true });
    try {
        const dose = {
            id: 'primary',
            ester: 'E2',
            route: 'oral',
            timeH: Date.now() / 3600000 - 1,
            doseMG: 2,
            extras: {},
        };
        await seedStorage(context, baseStorage({ 'hrt-weight': '70', 'hrt-events': JSON.stringify([dose]) }));
        const page = await context.newPage();
        await gotoApp(page);
        const hero = page.locator('.glass-lens-hero');
        const estimateBtn = hero.getByRole('button', { name: /Current estimated level/i });
        const shareBtn = hero.getByRole('button', { name: /Share/i });
        await expect(estimateBtn).toBeVisible();
        await expect(shareBtn).toBeVisible();
        const [eBox, sBox] = await Promise.all([estimateBtn.boundingBox(), shareBtn.boundingBox()]);
        expect(eBox!.height).toBeGreaterThanOrEqual(44);
        expect(sBox!.height).toBeGreaterThanOrEqual(44);
        const overlaps =
            eBox!.x < sBox!.x + sBox!.width &&
            eBox!.x + eBox!.width > sBox!.x &&
            eBox!.y < sBox!.y + sBox!.height &&
            eBox!.y + eBox!.height > sBox!.y;
        expect(overlaps).toBe(false);
        await estimateBtn.tap();
        await expect(estimateBtn).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#estimate-explainer')).toHaveAttribute('data-open', 'true');
    } finally {
        await context.close();
    }
});

test('Ukrainian Plan confirmation action labels stay unclipped inside the row at 200% text on 320px', async ({
    context,
    page,
}) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const plan = [1, 2].map(mg => ({
        id: `plan-${mg}`,
        route: 'oral',
        ester: 'EV',
        doseMG: mg,
        everyDays: 1,
        timesPerDay: 1,
        extras: {},
    }));
    await seedStorage(context, baseStorage({ 'hrt-lang': 'uk', 'hrt-plan': JSON.stringify(plan) }));
    await page.goto('/');
    await page.getByRole('button', { name: /План прийому/ }).click();
    await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
    const firstRow = page.locator('.glass-lens > div').first();
    await firstRow.locator('> button').click();
    await firstRow.getByRole('button', { name: 'Видалити', exact: true }).click();
    const prompt = firstRow.locator('.inline-prompt');
    await expect(prompt).toBeVisible();
    for (const label of ['Залишити', 'Видалити']) {
        const button = prompt.getByRole('button', { name: label, exact: true });
        await button.scrollIntoViewIfNeeded();
        await expect
            .poll(
                () =>
                    button.evaluate(el => {
                        const range = document.createRange();
                        range.selectNodeContents(el);
                        const text = range.getBoundingClientRect();
                        const containers = [
                            el,
                            el.closest('.inline-prompt')!,
                            el.closest('.disclosure-inner')!,
                            el.closest('main')!,
                        ];
                        return (
                            text.width > 0 &&
                            text.height > 0 &&
                            containers.every(container => {
                                const box = container.getBoundingClientRect();
                                return (
                                    text.left >= box.left - 1 &&
                                    text.right <= box.right + 1 &&
                                    text.top >= box.top - 1 &&
                                    text.bottom <= box.bottom + 1
                                );
                            })
                        );
                    }),
                { message: `"${label}" label fits inside the button and row after scrolling` },
            )
            .toBe(true);
        await button.click({ trial: true });
    }
});
