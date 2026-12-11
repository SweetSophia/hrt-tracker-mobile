import { expect, test } from '@playwright/test';
import {
    applyPKOverrides,
    getActivePKParams,
    runSimulation,
    computeCalibration,
    interpolateConcentration_E2,
} from '../../src/domain/engine';
import { baseStorage, seedStorage } from '../helpers';
import { observeWorkers, resultCount, seed } from './worker-fixture';

test('ordinary mobile screens use exact worker samples and a coherent ticking chart clock', async ({
    page,
    context,
}) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await seedStorage(context, seed());
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    const first = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!);
    expect(first.screen).toBeTruthy();
    expect(first.screen!.sampleTimesH).toContain(first.screen!.nowMs / 3_600_000);
    for (const point of first.calibration.points) expect(first.screen!.sampleTimesH).toContain(point.timeH);
    const estimateInfo = page.getByRole('button', { name: 'Current estimated level', exact: true });
    await estimateInfo.click();
    await expect(estimateInfo).toHaveAttribute('aria-expanded', 'true');
    const range = page.getByRole('tab', { name: '30d', exact: true });
    await range.click();
    await expect(range).toHaveAttribute('aria-selected', 'true');
    const count = await resultCount(page);
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await expect(page.locator('#sidebar-status')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('[aria-controls="estimate-explainer"]')).toHaveAttribute('aria-expanded', 'true');
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    const next = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!);
    expect(next.simulation).toEqual(first.simulation);
    expect(next.screen!.nowMs).toBeGreaterThan(first.screen!.nowMs);
    await expect(estimateInfo).toHaveAttribute('aria-expanded', 'true');
    await expect(range).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    await page.getByRole('button', { name: /Calibration/ }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('a plan-only timeline retains its range during a worker clock refresh', async ({ page, context }) => {
    await seedStorage(
        context,
        baseStorage({
            'app-show-prediction': 'true',
            'hrt-plan': JSON.stringify([
                { id: 'oral', ester: 'E2', route: 'oral', doseMG: 2, everyDays: 1, timesPerDay: 1, extras: {} },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    const all = page.getByRole('tab', { name: 'All', exact: true });
    await all.click();
    await expect(all).toHaveAttribute('aria-selected', 'true');
    const count = await resultCount(page);

    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await expect(page.getByText('No doses logged yet', { exact: true })).toHaveCount(0);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    await expect(all).toHaveAttribute('aria-selected', 'true');
    const active = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!.screen!);
    expect(active.simulationAhead).not.toBeNull();
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.clock.fastForward(60_000);
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.results.at(-1)!.screen!.nowMs))
        .toBeGreaterThan(active.nowMs);
    const hiddenRequest = await page.evaluate(() => window.screenWorkerTest.requests.at(-1)!.input.screen);
    expect(hiddenRequest?.regimens).toBeNull();
    expect(hiddenRequest?.clearPredictionCache).not.toBe(true);
    expect(await page.evaluate(() => window.screenWorkerTest.results.at(-1)!.screen!.simulationAhead)).toBeNull();
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await expect(page.getByText('No doses logged yet', { exact: true })).toHaveCount(0);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(all).toBeVisible();
});

test('a timed plan outside the forecast window keeps the empty Overview during refresh', async ({ page, context }) => {
    const firstDay = '2026-01-22';
    await page.clock.install({ time: new Date(2026, 0, 1, 12) });
    await seedStorage(
        context,
        baseStorage({
            'app-show-prediction': 'true',
            'hrt-plan': JSON.stringify([
                {
                    id: 'later',
                    ester: 'EV',
                    route: 'injection',
                    doseMG: 2,
                    everyDays: 7,
                    timesPerDay: 1,
                    extras: {},
                    schedule: [
                        { everyDays: 7, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] },
                    ],
                },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.results.at(-1)?.screen?.simulationAhead))
        .toBeNull();
    const logDose = page.getByRole('button', { name: 'Log a dose', exact: true });
    await expect(logDose).toBeVisible();
    const count = await resultCount(page);

    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await expect(logDose).toBeVisible({ timeout: 2000 });
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    await expect(logDose).toBeVisible();

    await page.clock.fastForward(8 * 24 * 60 * 60_000);
    await expect(page.getByRole('heading', { name: 'Hormone level timeline', exact: true })).toBeVisible();
    await expect(logDose).toHaveCount(0);
});

test('a modeled plan with tracking-only records reserves its timeline during a forecast refresh', async ({
    page,
    context,
}) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(
        context,
        baseStorage({
            'app-show-prediction': 'true',
            'hrt-events': JSON.stringify([
                {
                    id: 'tracking-only',
                    ester: 'SPIRO',
                    route: 'oral',
                    doseMG: 10,
                    timeH: Date.now() / 3_600_000 - 24,
                    extras: {},
                },
            ]),
            'hrt-plan': JSON.stringify([
                { id: 'weekly', ester: 'EV', route: 'injection', doseMG: 4, everyDays: 7, timesPerDay: 1, extras: {} },
            ]),
        }),
    );
    await observeWorkers(page, { failProjection: true, hold: true });
    await page.clock.install();
    await page.goto('/');
    const chart = page.locator('.glass-lens[class~="xl:flex-2"]');
    const plot = chart.locator('svg.block');
    const warning = page.getByText('Hormone estimates exclude doses without a model', { exact: true });
    const chartHeight = () => chart.evaluate(element => element.getBoundingClientRect().height);
    const retry = page.getByRole('button', { name: 'Retry estimates', exact: true });
    await expect(chart).toBeVisible();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(retry).toBeVisible();
    await expect(warning).toBeHidden();
    const coldHeight = await chartHeight();

    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.clock.fastForward(60_000);
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    expect(await chartHeight()).toBeCloseTo(coldHeight);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(retry).toBeVisible();

    await page.evaluate(() => {
        window.screenWorkerTest.failProjection = false;
    });
    await retry.click();
    await expect(plot).toBeVisible();
    await expect(warning).toBeVisible();
    expect(await page.evaluate(() => window.screenWorkerTest.results.at(-1)!.simulation)).toBeNull();
    const plotHeight = Number(await plot.getAttribute('height'));
    expect(coldHeight).toBeGreaterThanOrEqual(plotHeight);

    await page.getByRole('button', { name: 'History', exact: true }).click();
    const count = await resultCount(page);
    await page.clock.fastForward(60_000);
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    await page.evaluate(() => {
        window.screenWorkerTest.hold = true;
    });
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await expect(warning).toBeHidden();
    expect(await chartHeight()).toBeGreaterThanOrEqual(plotHeight);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(plot).toBeVisible();
    const readyHeight = await chartHeight();

    await page.evaluate(() => {
        window.screenWorkerTest.failProjection = true;
    });
    await page.clock.fastForward(60_000);
    await expect(retry).toBeVisible();
    await expect(warning).toBeHidden();
    expect(await chartHeight()).toBeCloseTo(readyHeight);
});

test('a failed optional projection leaves the Android readout available', async ({ page, context }) => {
    await seedStorage(context, {
        ...seed(),
        'app-show-prediction': 'true',
        'hrt-plan': JSON.stringify([
            { id: 'later', route: 'injection', ester: 'EV', doseMG: 4, everyDays: 7, timesPerDay: 1, extras: {} },
        ]),
    });
    await observeWorkers(page, { failProjection: true });
    await page.clock.install();
    await page.goto('/');
    const estimate = page.getByRole('button', { name: 'Current estimated level', exact: true });
    const report = page.getByText('Estimates could not be calculated. Your records are still available.');
    const card = page.locator('.glass-lens-hero').filter({ has: estimate });
    const reading = card.locator('.rolling-number .sr-only');
    const marker = page.locator('[data-dose-marker]');
    const futureCurve = page.locator('path[stroke="var(--chart-line)"][stroke-dasharray="5 4"][d^="M"]');
    const assertReadout = async () => {
        const result = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!);
        const screen = result.screen!;
        const hour = screen.nowMs / 3_600_000;
        const modelLevel = interpolateConcentration_E2(result.simulation!, hour)!;
        const expected = (modelLevel * screen.factors[screen.sampleTimesH.indexOf(hour)]).toFixed(1);
        expect(Number(expected)).toBeGreaterThan(0);
        await expect(reading).toHaveText(expected);
        await expect(card.getByText('pg/mL', { exact: true })).toBeVisible();
    };
    await expect(report).toBeVisible();
    await expect(estimate).toBeVisible();
    await assertReadout();
    await expect(marker).toBeVisible();
    await expect(futureCurve).toHaveCount(0);
    expect(
        await page.evaluate(() => {
            const state = window.screenWorkerTest;
            const latestClock = state.results.at(-1)!.screen!.nowMs;
            return state.requests
                .slice(-2)
                .map(({ input }) => [input.screen?.nowMs === latestClock, input.screen?.regimens !== null]);
        }),
    ).toEqual([
        [true, true],
        [true, false],
    ]);

    await marker.click({ timeout: 5000 });
    const recordedDose = page.locator('[data-event-id="synthetic-f"]');
    await expect(recordedDose.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toHaveValue('4');
    const count = await resultCount(page);
    await page.clock.fastForward(60_000);
    await expect.poll(() => resultCount(page)).toBeGreaterThan(count);
    const before = await page.evaluate(() => window.screenWorkerTest.requests.length);
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(report).toBeVisible();
    await assertReadout();
    await expect(marker).toBeVisible();
    expect(await page.evaluate(() => window.screenWorkerTest.requests.length)).toBe(before + 1);
    await page.evaluate(() => {
        window.screenWorkerTest.failProjection = false;
        window.screenWorkerTest.hold = true;
    });
    await page.getByRole('button', { name: 'Retry estimates', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await assertReadout();
    await expect(marker).toBeVisible();
    await expect(futureCurve).toHaveCount(0);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(futureCurve).toBeVisible();
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length)).toBeGreaterThan(0);
});

test('with prediction enabled and no modeled regimen Android only requests the readout', async ({ page, context }) => {
    await seedStorage(context, { ...seed(), 'app-show-prediction': 'true' });
    await observeWorkers(page, { failProjection: true });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Current estimated level', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry estimates', exact: true })).toHaveCount(0);
    expect(
        await page.evaluate(() =>
            window.screenWorkerTest.requests.every(
                ({ input }) => input.screen?.regimens === null && input.screen?.clearPredictionCache === true,
            ),
        ),
    ).toBe(true);
});

test('removing the last modeled regimen clears the forecast cache with a baseline request', async ({
    page,
    context,
}) => {
    await seedStorage(context, {
        ...seed(),
        'app-show-prediction': 'true',
        'hrt-plan': JSON.stringify([
            { id: 'later', route: 'injection', ester: 'EV', doseMG: 2, everyDays: 7, timesPerDay: 1, extras: {} },
        ]),
    });
    await observeWorkers(page);
    await page.clock.install();
    await page.goto('/');
    await expect
        .poll(() => page.evaluate(() => !!window.screenWorkerTest.results.at(-1)?.screen?.simulationAhead))
        .toBe(true);

    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    const row = page.locator('button[aria-expanded]:not([aria-haspopup])').filter({ hasText: /2 mg/ });
    await row.click();
    await row.locator('..').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.locator('[data-prompt="confirm"]').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.requests.at(-1)?.input.screen))
        .toMatchObject({
            regimens: null,
            clearPredictionCache: true,
        });
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.results.at(-1)?.screen?.simulationAhead))
        .toBeNull();
});

test('worker failure has a retry path while records and navigation remain available', async ({
    page,
    context,
}, testInfo) => {
    await seedStorage(context, seed());
    await observeWorkers(page, { fail: true });
    await page.goto('/');
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('worker-error.png') });
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Add dose', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.evaluate(() => {
        window.screenWorkerTest.fail = false;
    });
    await page.getByRole('button', { name: 'Retry estimates', exact: true }).click();
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('worker-ready.png') });
});

test('a held old-mode computation cannot publish after a mode switch', async ({ page, context }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await seedStorage(context, seed());
    await observeWorkers(page, { hold: true });
    await page.goto('/');
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /HRT mode/i }).click();
    await page.getByRole('button', { name: /Masculinizing HRT/i }).click();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await page.evaluate(() => {
        window.screenWorkerTest.release();
    });
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    const outputs = await page.evaluate(() => window.screenWorkerTest.results);
    expect(outputs.every(output => output.simulation!.concPGmL_E2.every(n => n === 0))).toBe(true);
    expect(outputs.some(output => output.simulation!.concNGdL_T!.some(n => n > 0))).toBe(true);
    expect(errors).toEqual([]);
});

test('phone record settings save while a model is held and the accepted result matches the engine', async ({
    page,
    context,
}, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(context, seed());
    await observeWorkers(page, { hold: true });
    await page.goto('/');
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button').filter({ hasText: 'General' }).click();
    await page.getByRole('button', { name: /^Weight/ }).click();
    await page.getByRole('spinbutton').fill('72');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('72');
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toBeVisible();
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    const { input, output } = await page.evaluate(() => ({
        input: window.screenWorkerTest.requests.at(-1)!.input,
        output: window.screenWorkerTest.results.at(-1)!,
    }));
    expect(input.weightKG).toBe(72);
    const clock = Date.now;
    const params = getActivePKParams();
    try {
        Date.now = () => input.nowMs;
        applyPKOverrides(input.pkParams);
        const reference = runSimulation(input.events, input.weightKG, input.birthYear)!;
        const calibration = computeCalibration(
            reference,
            input.events,
            input.weightKG,
            input.labs,
            input.calibrationMethod,
            input.historyMode,
            input.birthYear,
        );
        expect(output.simulation!.timeH).toEqual(reference.timeH);
        for (let i = 0; i < reference.timeH.length; i++)
            expect(output.simulation!.concPGmL_E2[i]).toBeCloseTo(reference.concPGmL_E2[i], 8);
        for (let i = 0; i < output.screen!.sampleTimesH.length; i++)
            expect(output.screen!.factors[i]).toBeCloseTo(calibration.factorFn(output.screen!.sampleTimesH[i]), 10);
    } finally {
        applyPKOverrides(params);
        Date.now = clock;
    }
    await page.screenshot({ path: testInfo.outputPath('worker-phone-ready.png') });
});

test('calibration controls remain editable after a method-specific worker failure', async ({ page, context }) => {
    await seedStorage(context, { ...seed(), 'hrt-cal-method': 'mcmc' });
    await observeWorkers(page, { failMethod: 'mcmc' });
    await page.goto('/');
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    await page.getByRole('button', { name: /Calibration/ }).click();
    await page.getByRole('button', { name: /^Off\b/ }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hrt-cal-method'))).toBe('off');
    await expect
        .poll(() =>
            page.evaluate(() => window.screenWorkerTest.results.some(result => result.calibration.method === 'off')),
        )
        .toBe(true);
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toHaveCount(0);
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
});
