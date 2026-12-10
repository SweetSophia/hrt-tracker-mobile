import { expect, test } from '@playwright/test';
import { installForecastReference } from './forecast-reference';
import { DEFAULT_PK_PARAMS } from '../../src/domain/engine';
import { baseStorage, nowHours, seedStorage } from '../helpers';
import { observeWorkers, resultCount, seed } from './worker-fixture';

for (const mode of ['transfem', 'transmasc']) {
    test(`ordinary Forecast uses the shared worker and exact complete batches (${mode})`, async ({ page, context }) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await seedStorage(context, {
            ...seed(),
            'app-show-prediction': 'true',
            'hrt-plan': JSON.stringify([
                {
                    id: 'synthetic-plan-f',
                    route: 'injection',
                    ester: 'EV',
                    doseMG: 4,
                    everyDays: 7,
                    timesPerDay: 1,
                    extras: {},
                },
            ]),
            'hrt-masc-plan': JSON.stringify([
                {
                    id: 'synthetic-plan-m',
                    route: 'injection',
                    ester: 'TE',
                    doseMG: 50,
                    everyDays: 7,
                    timesPerDay: 1,
                    extras: {},
                },
            ]),
            'hrt-pk-params': JSON.stringify({ ...DEFAULT_PK_PARAMS, e2_oral_bio: 0.08 }),
        });
        await observeWorkers(page);
        await installForecastReference(page);
        await page.goto('/');
        if (mode === 'transmasc') {
            await page.getByRole('button', { name: 'Settings', exact: true }).click();
            await page.getByRole('button', { name: /HRT mode/i }).click();
            await page.getByRole('button', { name: /Masculinizing HRT/i }).click();
            await page.getByRole('button', { name: 'Overview', exact: true }).click();
        }
        await expect
            .poll(() =>
                page.evaluate(mode => {
                    const state = window.screenWorkerTest;
                    const request = state.requests.at(-1)?.input;
                    const result = state.results.at(-1);
                    const eventId = mode === 'transmasc' ? 'synthetic-m' : 'synthetic-f';
                    const levels =
                        mode === 'transmasc' ? result?.simulation?.concNGdL_T : result?.simulation?.concPGmL_E2;
                    return Boolean(
                        request?.screen?.regimens &&
                        request.events.some(event => event.id === eventId) &&
                        result?.screen?.nowMs === request.screen.nowMs &&
                        result.screen.simulationAhead &&
                        levels?.some(value => value > 0),
                    );
                }, mode),
            )
            .toBe(true);
        await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
        const modelRequests = await page.evaluate(() => {
            window.screenWorkerTest.hold = true;
            return window.screenWorkerTest.requests.length;
        });
        await page.getByRole('button', { name: 'What-if', exact: true }).click();
        await expect
            .poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length))
            .toBeGreaterThan(0);
        expect(await page.evaluate(() => window.screenWorkerTest.requests.length)).toBe(modelRequests);
        await page.evaluate(() => window.screenWorkerTest.release());
        await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.length)).toBeGreaterThan(0);
        await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
        const observed = await page.evaluate(() => window.screenWorkerTest.forecastResults[0]);
        const modelId = await page.evaluate(() => window.screenWorkerTest.modelWorkerIds.at(-1));
        expect(observed.workerId).toBe(modelId);
        expect(observed.input.request.input.isTransmasc).toBe(mode === 'transmasc');
        expect(observed.input.request.input.events[0].id).toBe(mode === 'transmasc' ? 'synthetic-m' : 'synthetic-f');
        if (mode === 'transfem') expect(observed.input.request.pkParams!.e2_oral_bio).toBe(0.08);
        const expected = await page.evaluate(task => {
            const clock = Date.now;
            Date.now = () => task.nowMs;
            try {
                return window.ForecastReference.projectForecast(task.request, new Map());
            } finally {
                Date.now = clock;
            }
        }, observed.input);
        expect(observed.output).toEqual(expected);
        expect(await page.locator('svg[role="img"] path[stroke-dasharray="5 3"]').getAttribute('d')).toMatch(/^M/);
        expect(errors).toEqual([]);
    });
}

test('What-if leaves the current estradiol estimate unavailable when only cyproterone is modeled', async ({
    page,
    context,
}) => {
    const timeH = nowHours() - 4;
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                { id: 'nasal', route: 'nasal', ester: 'E2', doseMG: 1.25, timeH, extras: {} },
                { id: 'cpa', route: 'oral', ester: 'CPA', doseMG: 10, timeH, extras: {} },
            ]),
            'hrt-plan': JSON.stringify([
                {
                    id: 'nasal-plan',
                    route: 'nasal',
                    ester: 'E2',
                    doseMG: 1.25,
                    everyDays: 4,
                    timesPerDay: 1,
                    extras: {},
                },
                { id: 'cpa-plan', route: 'oral', ester: 'CPA', doseMG: 10, everyDays: 1, timesPerDay: 1, extras: {} },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.length)).toBeGreaterThan(0);
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    const { output } = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
    expect(output.current).toBeNull();
    expect(Object.values(output.results)[0]?.stats.peak).toBeGreaterThan(0);
    await expect(page.locator('svg[role="img"] path[stroke-dasharray="4 3"][d^="M"]')).toHaveCount(0);
});

test('What-if excludes an imported plain estradiol injection plan and dose', async ({ page, context }) => {
    const injection = { route: 'injection', ester: 'E2', doseMG: 2, extras: {} };
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([{ ...injection, id: 'plain-e2', timeH: nowHours() - 6 }]),
            'hrt-plan': JSON.stringify([{ ...injection, id: 'plain-plan', everyDays: 7, timesPerDay: 1 }]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await expect(page.getByText('Hormone estimates exclude doses without a model', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.length)).toBeGreaterThan(0);
    const { input, output } = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
    expect(input.request.input.events).toEqual([]);
    expect(input.request.regimens).toEqual([]);
    expect(output.current).toBeNull();
});

test('What-if draws logged estradiol at four weeks with a tracking-only medication plan', async ({ page, context }) => {
    const timeH = nowHours() - 6;
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([{ id: 'oral', route: 'oral', ester: 'E2', doseMG: 2, timeH, extras: {} }]),
            'hrt-plan': JSON.stringify([
                { id: 'nasal', route: 'nasal', ester: 'E2', doseMG: 1.25, everyDays: 4, timesPerDay: 1, extras: {} },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await page.getByRole('tab', { name: '4 wk', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)?.input.request.input.horizonH))
        .toBe(4 * 7 * 24);
    const chart = page.locator('svg[role="img"]');
    await expect(chart.locator('path[stroke-width="2"]:not([stroke-dasharray])')).toHaveAttribute('d', /^M.+[CL]/);
});

test.describe('timed What-if', () => {
    test.use({ timezoneId: 'UTC' });

    test.beforeEach(async ({ page, context }) => {
        const clockMs = Date.parse('2026-03-04T08:15:00Z');
        const everyDays = 70;
        const events = Array.from({ length: 7 }, (_, index) => ({
            id: `past-${index}`,
            route: 'pellet',
            ester: 'T',
            doseMG: 100,
            timeH: clockMs / 3_600_000 - (7 - index) * everyDays * 24,
            extras: {},
        }));
        const firstDay = new Date(events[0].timeH * 3_600_000).toISOString().slice(0, 10);
        const { route, ester, doseMG, extras } = events[0];
        await seedStorage(
            context,
            baseStorage({
                'hrt-mode': 'transmasc',
                'hrt-masc-events': JSON.stringify(events),
                'hrt-masc-plan': JSON.stringify([
                    {
                        id: 'timed-pellets',
                        route,
                        ester,
                        doseMG,
                        extras,
                        everyDays,
                        timesPerDay: 1,
                        schedule: [
                            { firstDay, effectiveOn: firstDay, everyDays, timesPerDay: 1, clockTimes: ['08:15'] },
                        ],
                    },
                ]),
            }),
        );
        await observeWorkers(page);
    });

    test('does not project an unlogged slot earlier in the current hour', async ({ page }) => {
        const now = new Date('2026-03-04T08:45:00Z');
        await page.clock.setFixedTime(now);
        await page.goto('/');
        await page.getByRole('button', { name: 'What-if', exact: true }).click();
        await page.getByRole('tab', { name: '4 wk', exact: true }).click();
        await expect
            .poll(() =>
                page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)?.input.request.input.horizonH),
            )
            .toBe(4 * 7 * 24);
        const observed = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
        expect(observed.input.request.input.nowH).toBe(now.getTime() / 3_600_000);
        expect(observed.output.current?.steadyFromH).toBe(observed.input.request.input.nowH);
        expect(observed.output.current?.steadyAfterH).toBeNull();
        const currentRow = page
            .getByText('not steady within 4 wk', { exact: true })
            .locator('..')
            .filter({ hasText: 'As now' });
        await expect(currentRow).toBeVisible();
    });

    test('retains the forecast on an idle minute and recalculates after a timed slot passes', async ({ page }) => {
        await page.clock.install({ time: new Date('2026-03-04T08:10:00Z') });
        await page.goto('/');
        await page.getByRole('button', { name: 'What-if', exact: true }).click();
        await page.getByRole('tab', { name: '4 wk', exact: true }).click();
        const forecast = page.locator('section[aria-busy]');
        const projection = forecast.locator('path[stroke-dasharray="5 3"]');
        await expect(forecast).toHaveAttribute('aria-busy', 'false');
        await expect(projection).toHaveAttribute('d', /^M.+[CL]/);
        const before = await page.evaluate(() => {
            const state = window.screenWorkerTest;
            state.hold = true;
            return {
                forecasts: state.forecastRequests.length,
                modelReads: state.requests.length,
                modelResults: state.results.length,
            };
        });
        await page.clock.fastForward(60_000);
        await expect
            .poll(() => page.evaluate(() => window.screenWorkerTest.requests.length))
            .toBeGreaterThan(before.modelReads);
        await expect(forecast).toHaveAttribute('aria-busy', 'false');
        await expect(projection).toHaveAttribute('d', /^M.+[CL]/);
        await page.evaluate(() => window.screenWorkerTest.release());
        await expect.poll(() => resultCount(page)).toBeGreaterThan(before.modelResults);
        await page.clock.runFor(1_000);
        expect(await page.evaluate(() => window.screenWorkerTest.forecastRequests.length)).toBe(before.forecasts);

        await page.clock.fastForward(5 * 60_000);
        const slotH = Date.parse('2026-03-04T08:15:00Z') / 3_600_000;
        await expect
            .poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)?.input.request.input.nowH))
            .toBeGreaterThan(slotH);
        await expect(forecast).toHaveAttribute('aria-busy', 'false');
        const after = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
        expect(after.output.current?.steadyFromH).toBe(after.input.request.input.nowH);
        expect(after.output.current?.steadyAfterH).toBeNull();

        const afterSlot = await page.evaluate(() => {
            const state = window.screenWorkerTest;
            state.holdForecast = true;
            return state.forecastRequests.length;
        });
        await page.clock.fastForward(60 * 60_000);
        await expect
            .poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length))
            .toBeGreaterThan(afterSlot);
        await expect(forecast).toHaveAttribute('aria-busy', 'true');
        await expect(projection).toHaveAttribute('d', /^M.+[CL]/);
        await page.evaluate(() => window.screenWorkerTest.release());
        await expect(forecast).toHaveAttribute('aria-busy', 'false');
    });
});

test('keeps synthetic doses off the logged line between forecast calculations', async ({ page, context }) => {
    const now = new Date('2026-03-04T08:05:00Z');
    await page.clock.install({ time: now });
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                {
                    id: 'cpa',
                    route: 'oral',
                    ester: 'CPA',
                    doseMG: 5,
                    timeH: now.getTime() / 3_600_000 - 24,
                    extras: {},
                },
            ]),
            'hrt-plan': JSON.stringify([
                {
                    id: 'untimed-estradiol',
                    route: 'sublingual',
                    ester: 'E2',
                    doseMG: 2,
                    everyDays: 1,
                    timesPerDay: 1,
                    extras: {},
                },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    const forecast = page.locator('section[aria-busy]');
    await expect(forecast).toHaveAttribute('aria-busy', 'false');
    const logged = forecast.locator('path[stroke-width="2"]:not([stroke-dasharray])');
    await expect(logged).toHaveAttribute('d', /^M.+[CL]/);
    const initialPath = (await logged.getAttribute('d'))!;
    const reads = await resultCount(page);
    await page.clock.fastForward(30 * 60_000);
    await expect.poll(() => resultCount(page)).toBeGreaterThan(reads);
    await expect(forecast).toHaveAttribute('aria-busy', 'false');
    await expect(logged).toHaveAttribute('d', initialPath);
});

test('refreshes the logged line when a saved dose outside the plan becomes historical', async ({ page, context }) => {
    const now = new Date('2026-03-04T08:05:00Z');
    const doseH = Date.parse('2026-03-04T08:15:00Z') / 3_600_000;
    await page.clock.install({ time: now });
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                {
                    id: 'later',
                    route: 'sublingual',
                    ester: 'E2',
                    doseMG: 2,
                    timeH: doseH,
                    extras: { sublingualTheta: 1 },
                },
            ]),
        }),
    );
    await observeWorkers(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    const forecast = page.locator('section[aria-busy]');
    await expect(forecast).toHaveAttribute('aria-busy', 'false');
    const before = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
    expect(before.input.request.regimens).toHaveLength(0);
    expect(before.input.request.input.nowH).toBeLessThan(doseH);
    const logged = forecast.locator('path[stroke-width="2"]:not([stroke-dasharray])');
    await expect(logged).toHaveAttribute('d', /^M.+[CL]/);
    expect(await logged.evaluate(element => (element as SVGPathElement).getBBox().height)).toBe(0);

    await page.clock.fastForward(52 * 60_000);
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)?.input.request.input.nowH))
        .toBeGreaterThan(doseH);
    await expect(forecast).toHaveAttribute('aria-busy', 'false');
    await expect(logged).toHaveAttribute('d', /^M.+[CL]/);
    const rise = await logged.evaluate(element => {
        const path = element as SVGPathElement;
        const startY = path.getPointAtLength(0).y;
        return startY - path.getBBox().y;
    });
    expect(rise).toBeGreaterThan(1);
});

for (const [route, doseMG, everyDays] of [
    ['nasal', 1.25, 4],
    ['pellet', 75, 60],
] as const) {
    test(`What-if shows the current testosterone ${route} regimen and can replace it`, async ({ page, context }) => {
        const timeH = nowHours() - 4;
        await seedStorage(
            context,
            baseStorage({
                'hrt-mode': 'transmasc',
                'hrt-masc-events': JSON.stringify([
                    { id: 'testosterone', route, ester: 'T', doseMG, timeH, extras: {} },
                ]),
                'hrt-masc-plan': JSON.stringify([
                    { id: 'testosterone-plan', route, ester: 'T', doseMG, everyDays, timesPerDay: 1, extras: {} },
                ]),
            }),
        );
        await observeWorkers(page);
        await page.goto('/');
        await page.getByRole('button', { name: 'What-if', exact: true }).click();
        await expect(page.getByText('Current', { exact: true }).locator('..')).toContainText('Testosterone');
        await expect(page.getByRole('switch', { name: 'Replace current regimen' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Route Injection', exact: true })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastResults.length)).toBeGreaterThan(0);
        const { output } = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
        expect(output.current?.stats.peak).toBeGreaterThan(0);
    });
}

test('held Forecast work leaves the editor live and cannot publish the superseded draft', async ({ page, context }) => {
    await seedStorage(context, seed());
    await observeWorkers(page, { holdForecast: true });
    await page.goto('/');
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length)).toBeGreaterThan(0);
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('7');
    await page.getByRole('tab', { name: '12 wk', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length)).toBeGreaterThan(1);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    const latest = await page.evaluate(() => window.screenWorkerTest.forecastResults.at(-1)!);
    expect(latest.input.request.plans[0].spec!.doseMG).toBe(7);
    expect(latest.input.request.input.horizonH).toBe(12 * 7 * 24);
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
    await expect(page.getByRole('tab', { name: '12 wk', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('a held former-mode Forecast cannot replace the new mode', async ({ page, context }) => {
    await seedStorage(context, seed());
    await observeWorkers(page, { holdForecast: true });
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.length)).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: /HRT mode/i }).click();
    await page.getByRole('button', { name: /Masculinizing HRT/i }).click();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.forecastRequests.at(-1)?.request.input.isTransmasc))
        .toBe(true);
    await page.evaluate(() => window.screenWorkerTest.release());
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    const results = await page.evaluate(() => window.screenWorkerTest.forecastResults);
    expect(results.length).toBeGreaterThan(0);
    expect(results.every(result => result.input.request.input.isTransmasc)).toBe(true);
});

test('Forecast worker failure has a local retry and retains Plan B and its horizon', async ({
    page,
    context,
}, testInfo) => {
    await page.setViewportSize({ width: 390, height: 1000 });
    await seedStorage(context, seed());
    await observeWorkers(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'What-if', exact: true }).click();
    await page.getByRole('button', { name: 'Add plan', exact: true }).click();
    await page.getByRole('tab', { name: 'Plan B', exact: true }).click();
    await page.getByRole('spinbutton', { name: /Dose/ }).fill('7');
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(() => {
        window.screenWorkerTest.failForecast = true;
    });
    await page.getByRole('tab', { name: '12 wk', exact: true }).click();
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toBeVisible();
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('tab', { name: 'Plan B', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
    await page.getByRole('button', { name: 'Retry estimates', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('forecast-worker-error.png') });
    await page.evaluate(() => {
        window.screenWorkerTest.failForecast = false;
    });
    await page.getByRole('button', { name: 'Retry estimates', exact: true }).click();
    await expect(page.getByText('Estimates could not be calculated. Your records are still available.')).toHaveCount(0);
    await expect(page.locator('section[aria-busy]')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('spinbutton', { name: /Dose/ })).toHaveValue('7');
    await expect(page.getByRole('tab', { name: '12 wk', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.locator('.main-view').evaluate(node => (node.scrollTop = 0));
    await page.screenshot({ path: testInfo.outputPath('forecast-worker-ready.png') });
});
