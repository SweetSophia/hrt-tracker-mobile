import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { reportText } from '../../tests/helpers/reportText';
import { seedStorage } from '../helpers';
import { observeWorkers, resultCount, seed } from './worker-fixture';

async function openMobileReport(page: Page) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /Data management/ }).click();
    await page.getByRole('button', { name: 'Export data', exact: true }).click();
    await page.getByRole('button', { name: /Choose what to include/ }).click();
}

async function leaveMobileReport(page: Page) {
    // The bottom tabs can hide while the report scrolls. Its sticky Back button stays available.
    await page.getByRole('button', { name: /^Export data.*Back/ }).click();
    await page.getByRole('button', { name: /^Data management.*Back/ }).click();
}

test('an unavailable worker leaves plan editing, logging and undo usable', async ({ page, context }) => {
    test.setTimeout(30_000);
    await page.setViewportSize({ width: 390, height: 740 });
    await seedStorage(context, {
        ...seed(),
        'hrt-plan': JSON.stringify([
            {
                id: 'synthetic-plan',
                route: 'oral',
                ester: 'E2',
                doseMG: 2,
                extras: {},
                everyDays: 1,
                timesPerDay: 1,
            },
        ]),
    });
    await observeWorkers(page, { fail: true });
    await page.goto('/');
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await expect(page.getByRole('button', { name: /Add a drug/ })).toBeVisible();
    await page.getByRole('button').filter({ hasText: /2 mg/ }).click();
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('3');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]')[0]?.doseMG))
        .toBe(3);
    await page.getByRole('button', { name: /Medication plan.*Back/ }).click();
    await expect(page.getByRole('button', { name: 'Medication plan', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Took it', exact: true }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]').length)).toBe(2);
    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]').at(-1)?.doseMG))
        .toBe(3);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]').length)).toBe(1);

    await openMobileReport(page);
    const estimate = page.getByRole('checkbox', { name: 'Estimated hormone level', exact: true });
    const savePdf = page.getByRole('button', { name: 'Save PDF', exact: true });
    await estimate.check();
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await expect(savePdf).toBeDisabled();
    await estimate.uncheck();
    await expect(savePdf).toBeEnabled();
});

test('saving a Forecast template preserves every scenario and the chosen horizon', async ({ page, context }) => {
    test.setTimeout(30_000);
    await seedStorage(context, seed());
    await observeWorkers(page);
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await page.getByRole('button', { name: 'Add plan', exact: true }).click();
    await page.getByRole('tab', { name: 'Plan B', exact: true }).click();
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('7');
    await page.getByRole('tab', { name: '12 wk', exact: true }).click();
    await page.getByRole('button', { name: 'Save as template', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-dose-templates') ?? '[]').length))
        .toBe(1);
    await expect(page.getByRole('tab', { name: 'Plan B', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
    await expect(page.getByRole('tab', { name: '12 wk', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Plan A', exact: true }).click();
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).not.toHaveValue('7');
});

test('a held minute refresh preserves the Overview scroll position', async ({ page, context }) => {
    test.setTimeout(30_000);
    await page.setViewportSize({ width: 390, height: 640 });
    await seedStorage(context, seed());
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    const pane = page.locator('.main-view');
    const before = await pane.evaluate(node => {
        node.scrollTop = 300;
        return node.scrollTop;
    });
    expect(before).toBeGreaterThan(100);
    const count = await resultCount(page);
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await page.clock.runFor(40);
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    expect(await pane.evaluate(node => node.scrollTop)).toBeGreaterThan(before - 2);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    await expect
        .poll(() => pane.evaluate((node, previous) => Math.abs(node.scrollTop - previous), before))
        .toBeLessThan(2);
});

test('PDF estimates retain recent results across readout refreshes and fence model input changes', async ({
    page,
    context,
}) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await seedStorage(context, {
        ...seed(),
        'hrt-plan': JSON.stringify([
            {
                id: 'synthetic-plan',
                route: 'oral',
                ester: 'E2',
                doseMG: 2,
                extras: {},
                everyDays: 1,
                timesPerDay: 1,
            },
        ]),
    });
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    const updating = page.getByText('Updating estimates…', { exact: true });
    const calculationError = page.getByText('Estimates could not be calculated. Your records are still available.', {
        exact: true,
    });
    await expect(updating).toHaveCount(0);

    const estimate = page.getByRole('checkbox', { name: 'Estimated hormone level', exact: true });
    const save = page.getByRole('button', { name: 'Save PDF', exact: true });
    const preview = page.getByText('Graphs · Estimated hormone level (Estradiol)', { exact: true });
    const retry = page.getByRole('button', { name: 'Retry estimates', exact: true });

    await openMobileReport(page);
    await estimate.check();
    await expect(preview).toBeVisible();
    await expect(save).toBeEnabled();
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.pending.length)).toBeGreaterThan(0);
    await expect(preview).toBeVisible({ timeout: 3_000 });
    await expect(save).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    expect(reportText(await readFile(await download.path()))).toMatch(/^Estimated hormone level$/m);

    const overview = page.getByRole('button', { name: 'Overview', exact: true });
    await leaveMobileReport(page);
    await overview.click();
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await page.getByRole('button').filter({ hasText: /2 mg/ }).click();
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('3');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]')[0]?.doseMG))
        .toBe(3);

    await openMobileReport(page);
    await estimate.check();
    await expect(preview).toBeVisible({ timeout: 3_000 });
    await expect(save).toBeEnabled();

    await leaveMobileReport(page);
    await page.getByRole('button', { name: /^General/ }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    await page.getByRole('spinbutton').fill('72');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.requests.at(-1)?.input.weightKG)).toBe(72);

    await page.getByRole('button', { name: /^General.*Back/ }).click();
    await openMobileReport(page);
    await estimate.check();
    await expect(preview).toHaveCount(0);
    await expect(updating).toBeVisible();
    await expect(save).toBeDisabled();
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(preview).toBeVisible();
    await expect(updating).toHaveCount(0);
    await expect(save).toBeEnabled();

    await page.evaluate(() => {
        window.screenWorkerTest.failMethod = 'ou_kalman';
    });
    await page.clock.fastForward(60_000);
    await expect(calculationError).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(save).toBeEnabled();

    const requestCount = await page.evaluate(() => window.screenWorkerTest.requests.length);
    await page.evaluate(() => {
        window.screenWorkerTest.failMethod = undefined;
        window.screenWorkerTest.hold = true;
    });
    await retry.press('Enter');
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.requests.length)).toBeGreaterThan(requestCount);
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    await expect(preview).toBeVisible();
    await expect(save).toBeEnabled();

    await page.clock.fastForward(3 * 60_000);
    await expect(preview).toHaveCount(0);
    await expect(save).toBeDisabled();
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(preview).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(calculationError).toHaveCount(0);
    await expect(updating).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Report preview' })).toBeFocused();
});

test('a report keeps recent estimates on an idle phone and can outlive the first simulation grid', async ({
    page,
    context,
}) => {
    const hourMs = 3_600_000;
    const dayMs = 24 * hourMs;
    const openedAt = Date.parse('2026-05-20T12:00:00Z');
    await page.setViewportSize({ width: 390, height: 740 });
    await seedStorage(context, {
        ...seed(),
        'hrt-events': JSON.stringify([
            {
                id: 'synthetic-older-dose',
                route: 'injection',
                ester: 'EV',
                timeH: (openedAt - 20 * dayMs) / hourMs,
                doseMG: 4,
                extras: {},
            },
        ]),
        'hrt-lab-results': '[]',
    });
    await observeWorkers(page);
    await page.clock.install({ time: openedAt });
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    const outputClock = () =>
        page.evaluate(() => {
            const output = window.screenWorkerTest.results.at(-1);
            return { readoutMs: output?.screen?.nowMs ?? 0, gridEndH: output?.simulation?.timeH.at(-1) ?? 0 };
        });
    const first = await outputClock();
    const save = page.getByRole('button', { name: 'Save PDF', exact: true });
    const graph = page.getByText('Graphs · Estimated hormone level (Estradiol)', { exact: true });
    await openMobileReport(page);
    await page.getByRole('checkbox', { name: 'Estimated hormone level', exact: true }).check();
    await expect(graph).toBeVisible();

    // A normal refresh updates the accepted readout well after the first result expires.
    await page.clock.fastForward(4 * 60_000);
    await expect.poll(async () => (await outputClock()).readoutMs).toBeGreaterThan(first.readoutMs + 3 * 60_000);
    expect((await outputClock()).gridEndH).toBe(first.gridEndH);
    await expect(save).toBeEnabled();
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.pending.length)).toBeGreaterThan(0);
    await expect(graph).toBeVisible();
    await expect(save).toBeEnabled();
    await page.evaluate(() => window.screenWorkerTest.release());

    await page.clock.fastForward(3 * dayMs);
    await expect.poll(async () => (await outputClock()).readoutMs).toBeGreaterThan(openedAt + 2 * dayMs);
    const later = await outputClock();
    expect(later.gridEndH).toBeGreaterThan(later.readoutMs / hourMs);
    await expect(graph).toBeVisible();
    await expect(save).toBeEnabled();
});

test('Forecast keeps drafts but stops announcing calculation after worker failure', async ({ page, context }) => {
    test.setTimeout(30_000);
    await seedStorage(context, seed());
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await page.getByRole('button', { name: 'Add plan', exact: true }).click();
    await page.getByRole('tab', { name: 'Plan B', exact: true }).click();
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('7');
    await page.getByRole('tab', { name: '12 wk', exact: true }).click();
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(() => {
        window.screenWorkerTest.failMethod = 'ou_kalman';
    });
    await page.clock.fastForward(60_000);
    await page.clock.runFor(40);
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Plan B', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
    await expect(page.getByRole('tab', { name: '12 wk', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText('Calculating…', { exact: true })).toHaveCSS('opacity', '0');
    await page.evaluate(() => {
        window.screenWorkerTest.failMethod = undefined;
    });
    await page.getByRole('button', { name: 'Retry estimates', exact: true }).click();
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toHaveCount(0);
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('tab', { name: 'Plan B', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
});
