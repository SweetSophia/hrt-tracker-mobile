import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { baseStorage, gotoApp, nowHours, seedStorage } from './helpers';

async function openAboutPage(page: Page, destination: string) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'About', exact: true }).click();
    await page.getByRole('button', { name: destination, exact: true }).click();
}

async function openHistoryWithFilters(page: Page, context: BrowserContext) {
    const oral = { id: 'synthetic-oral', route: 'oral', ester: 'EV', timeH: nowHours() - 1, doseMG: 1, extras: {} };
    const sublingual = { ...oral, id: 'synthetic-sublingual', route: 'sublingual', timeH: nowHours() - 2 };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([oral, sublingual]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const all = page.getByRole('button', { name: 'All', exact: true });
    await expect(all).toBeVisible();
    return all;
}

test('the checked switch has a transparent edge and matching knob insets at large text sizes', async ({
    page,
    context,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedStorage(context, baseStorage({ 'app-theme': 'dark', 'app-palette': 'plum' }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /^Appearance/ }).click();
    const toggle = page.getByRole('switch', { name: /Reduce transparency/ });
    await expect(toggle).toBeEnabled();

    const geometry = () =>
        toggle.evaluate(el => {
            const track = el.getBoundingClientRect();
            const knob = el.querySelector('.switch-knob')!.getBoundingClientRect();
            return {
                left: knob.left - track.left,
                right: track.right - knob.right,
                border: getComputedStyle(el).borderTopColor,
            };
        });

    for (const fontSize of ['16px', '32px']) {
        await page.locator('html').evaluate((el, size) => (el.style.fontSize = size), fontSize);
        await expect(toggle).not.toBeChecked();
        const off = await geometry();
        await toggle.press('Space');
        await expect(toggle).toBeChecked();
        const on = await geometry();
        expect.soft(off.border).not.toBe('rgba(0, 0, 0, 0)');
        expect.soft(on.border).toBe('rgba(0, 0, 0, 0)');
        expect.soft(off.left).toBeGreaterThan(0);
        expect.soft(on.right, fontSize).toBeCloseTo(off.left, 1);
        await toggle.press('Space');
    }
});

test('the custom slider keeps its keyboard behavior and system-color track without reduced-motion animation', async ({
    page,
    context,
    browserName,
}) => {
    test.skip(browserName !== 'chromium', 'Reading native range parts requires Chromium DevTools.');
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await openAboutPage(page, 'Model demos');
    const slider = page.locator('#pk-dose');
    await expect(slider).toBeVisible();
    await slider.press('Home');
    const minimum = Number(await slider.inputValue());
    await slider.press('ArrowRight');
    expect(Number(await slider.inputValue())).toBeGreaterThan(minimum);

    // Standard computed styles expose the input, so read its painted parts from the UA shadow tree.
    const cdp = await context.newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#pk-dose' });
    const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: -1, pierce: true });
    function findPart(branch: typeof node, id: string): typeof node | undefined {
        if (branch.attributes?.includes(id)) return branch;
        return branch.children?.map(child => findPart(child, id)).find(Boolean);
    }
    const shadow = node.shadowRoots![0];
    const {
        nodeIds: [trackId, thumbId],
    } = await cdp.send('DOM.pushNodesByBackendIdsToFrontend', {
        backendNodeIds: ['track', 'thumb'].map(id => findPart(shadow, id)!.backendNodeId),
    });
    const partStyle = async (id: number) => {
        const { computedStyle } = await cdp.send('CSS.getComputedStyleForNode', { nodeId: id });
        return Object.fromEntries(computedStyle.map(({ name, value }) => [name, value]));
    };

    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId: thumbId });
    const [left, top, , , right, bottom] = model.border;
    await page.mouse.move((left + right) / 2, (top + bottom) / 2);
    const [track, thumb] = await Promise.all([partStyle(trackId), partStyle(thumbId)]);
    expect.soft(track['border-top-width']).toBe('1px');
    expect.soft(thumb['background-color']).not.toBe(track['background-color']);
    expect.soft(thumb['transition-duration']).toBe('0s');
    expect.soft(thumb.transform).toBe('none');
});

test('reduced motion lands the desktop sidebar, filter pills and input fields immediately', async ({
    page,
    context,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const selected = await openHistoryWithFilters(page, context);
    expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(true);
    for (const control of [selected, page.locator('.side-panel'), page.locator('.side-panel .side-label').first()]) {
        expect.soft(await control.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
    }
    await openAboutPage(page, 'Model demos');
    await page.getByRole('tab', { name: 'Single dose', exact: true }).click();
    const input = page.locator('#pk-calc-dose');
    await expect(input).toBeVisible();
    expect(await input.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
});

test('forced colors visibly distinguish the selected History filter', async ({ page, context }) => {
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    const all = await openHistoryWithFilters(page, context);
    const oral = page.getByRole('button', { name: 'Oral', exact: true });
    const selectionColors = await all.evaluate(() => {
        const sample = document.createElement('span');
        sample.style.forcedColorAdjust = 'none';
        sample.style.backgroundColor = 'Highlight';
        sample.style.color = 'HighlightText';
        document.body.appendChild(sample);
        const { backgroundColor, color } = getComputedStyle(sample);
        sample.remove();
        return { backgroundColor, color };
    });
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    const unselected = await oral.evaluate(el => getComputedStyle(el).backgroundColor);
    expect.soft(await all.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(unselected);

    await oral.press('Space');
    await expect(oral).toHaveAttribute('aria-pressed', 'true');
    expect.soft(await oral.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(selectionColors.backgroundColor);
    expect(await oral.evaluate(el => getComputedStyle(el).color)).toBe(selectionColors.color);
});

test('single-dose equations align with their step labels at phone width', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await openAboutPage(page, 'Model demos');
    await page.getByRole('tab', { name: 'Single dose', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const equation = page.locator('.pk-tex .katex-display.fleqn > .katex').first();
    await expect(equation).toBeVisible();
    const layout = await equation.evaluate(el => {
        const style = getComputedStyle(el);
        const display = getComputedStyle(el.parentElement!);
        return {
            indent: style.paddingLeft,
            top: display.marginTop,
            bottom: display.marginBottom,
            sizeRatio: parseFloat(style.fontSize) / parseFloat(display.fontSize),
        };
    });
    expect.soft(layout.indent).toBe('0px');
    expect.soft(layout.top).toBe('2px');
    expect.soft(layout.bottom).toBe('2px');
    expect(layout.sizeRatio).toBeCloseTo(1.1, 2);
});

test('OpSec shows centered diagrams and plain captions', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await openAboutPage(page, 'Everyday security');
    const diagram = page.locator('.opsec-mermaid-body svg').first();
    await expect(diagram).toBeVisible();
    const frame = await diagram.evaluate(svg => {
        const box = svg.getBoundingClientRect();
        const parent = svg.parentElement!.getBoundingClientRect();
        return { left: box.left - parent.left, right: parent.right - box.right };
    });
    expect(frame.left).toBeGreaterThan(0);
    expect(frame.left).toBeCloseTo(frame.right, 1);

    const caption = page.locator('.opsec-mermaid-caption').first();
    await expect(caption).toHaveCSS('text-align', 'center');
    expect.soft(await caption.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px');
    expect(await caption.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
});
