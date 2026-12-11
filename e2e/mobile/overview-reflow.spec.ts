import { expect, test } from '@playwright/test';
import { DEFAULT_PK_PARAMS, Ester, ExtraKey, Route, runSimulationWithParams } from '../../src/domain/engine';
import { localPlanDay } from '../../src/utils/planOccurrences';
import { baseStorage, nowHours, seedStorage } from '../helpers';
import { observeWorkers, resultCount } from './worker-fixture';

test('Overview starts a fitted patch forecast on its own falling curve', async ({ page, context }) => {
    const timeH = 480_000;
    const patch = {
        id: 'synthetic-tail',
        route: Route.patchApply,
        ester: Ester.E2,
        doseMG: 0.1,
        timeH,
        extras: { [ExtraKey.releaseRateUGPerDay]: 100, [ExtraKey.patchWearH]: 72 },
    };
    const times = Array.from({ length: 96 }, (_, i) => timeH + 72 + i / 4);
    const nominal = runSimulationWithParams([patch], 70, DEFAULT_PK_PARAMS, null, { sampleTimesH: times })!;
    const nowH = times[nominal.concPGmL_E2.findIndex(level => level < 0.95)];
    const nowMs = nowH * 3_600_000;
    const labTimes = [24, 73, 81].map(offset => timeH + offset);
    const personal = runSimulationWithParams(
        [patch],
        70,
        {
            ...DEFAULT_PK_PARAMS,
            e2_kClear: DEFAULT_PK_PARAMS.e2_kClear * 0.5,
        },
        null,
        { sampleTimesH: labTimes },
    )!;
    const firstDay = localPlanDay((nowH + 3 * 24) * 3_600_000);
    await observeWorkers(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: nowMs });
    await seedStorage(
        context,
        baseStorage({
            'app-show-prediction': 'true',
            'hrt-weight': '70',
            'hrt-cal-method': 'mipd',
            'hrt-events': JSON.stringify([patch]),
            'hrt-lab-results': JSON.stringify(
                labTimes.map((timeH, i) => ({
                    id: `synthetic-tail-lab-${i}`,
                    timeH,
                    concValue: personal.concPGmL_E2[i],
                    unit: 'pg/ml',
                })),
            ),
            'hrt-plan': JSON.stringify([
                {
                    id: 'later-patch',
                    route: patch.route,
                    ester: patch.ester,
                    doseMG: patch.doseMG,
                    extras: patch.extras,
                    everyDays: 14,
                    timesPerDay: 1,
                    schedule: [
                        { everyDays: 14, timesPerDay: 1, effectiveOn: firstDay, firstDay, clockTimes: ['08:00'] },
                    ],
                },
            ]),
        }),
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hormone level timeline', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'All', exact: true }).click();
    await expect(page.locator('[data-dose-marker]')).toBeVisible();
    const dashed = page.locator('path[stroke="var(--chart-line)"][stroke-dasharray="5 4"][d^="M"]');
    const solid = page.locator('path[stroke="var(--chart-line)"]:not([stroke-dasharray])[d^="M"]');
    const assertSolidEndsAtNow = async () => {
        await expect(solid).toBeVisible();
        const distance = await solid.evaluate(path => {
            const curve = path as SVGPathElement;
            const marker = curve.ownerSVGElement!.querySelector<SVGCircleElement>(
                'circle[r="5"][fill="var(--chart-line)"]',
            )!;
            const end = curve.getPointAtLength(curve.getTotalLength());
            return Math.hypot(end.x - marker.cx.baseVal.value, end.y - marker.cy.baseVal.value);
        });
        expect(distance).toBeLessThan(0.1);
    };
    await expect(dashed).toBeVisible();
    const initial = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!);
    await page.clock.fastForward(11 * 60_000);
    await expect
        .poll(() => page.evaluate(() => window.screenWorkerTest.results.at(-1)!.screen!.nowMs))
        .toBeGreaterThan(initial.screen!.nowMs);
    await expect(dashed).toBeVisible();
    const result = await page.evaluate(() => window.screenWorkerTest.results.at(-1)!);
    const cutoffH = result.screen!.nowMs / 3_600_000;
    expect(result.simulation!.timeH).toEqual(initial.simulation!.timeH);
    expect(result.simulation!.timeH).not.toContain(cutoffH);
    await assertSolidEndsAtNow();
    const { kMul, scale } = result.calibration;
    const offsets = [0, 1, 3];
    const reference = runSimulationWithParams(
        [patch],
        70,
        { ...DEFAULT_PK_PARAMS, e2_kClear: DEFAULT_PK_PARAMS.e2_kClear * kMul },
        null,
        { sampleTimesH: offsets.map(offset => cutoffH + offset) },
    )!;
    const observed = await dashed.evaluate(
        (path, { offsets, hoursSinceDose }) => {
            const forecast = path as SVGPathElement;
            const svg = forecast.ownerSVGElement!;
            const history = forecast.parentElement!.querySelector<SVGPathElement>('path:not([stroke-dasharray])')!;
            const start = forecast.getPointAtLength(0);
            const nowLine = [...svg.querySelectorAll<SVGLineElement>('line[stroke-dasharray="2 4"]')].find(
                line => line.x1.baseVal.value === line.x2.baseVal.value,
            )!;
            const nowX = nowLine.x1.baseVal.value;
            const doseX = svg.querySelector<SVGCircleElement>('[data-dose-marker] circle')!.cx.baseVal.value;
            const pixelsPerHour = (nowX - doseX) / hoursSinceDose;
            const ticks = [...svg.querySelectorAll<SVGLineElement>('line[stroke="var(--chart-grid)"]')]
                .flatMap(line => {
                    const label = line.nextElementSibling?.textContent;
                    return label ? [{ y: line.y1.baseVal.value, value: Number(label) }] : [];
                })
                .filter(tick => Number.isFinite(tick.value))
                .sort((a, b) => a.y - b.y);
            const top = ticks[0];
            const bottom = ticks.at(-1)!;
            const levelAtY = (y: number) => top.value + ((y - top.y) / (bottom.y - top.y)) * (bottom.value - top.value);
            const levels = offsets.map(offset => {
                if (offset === 0) return levelAtY(start.y);
                const x = nowX + offset * pixelsPerHour;
                let lo = 0;
                let hi = forecast.getTotalLength();
                for (let i = 0; i < 24; i++) {
                    const mid = (lo + hi) / 2;
                    if (forecast.getPointAtLength(mid).x < x) lo = mid;
                    else hi = mid;
                }
                return levelAtY(forecast.getPointAtLength((lo + hi) / 2).y);
            });
            return {
                separation: history.getPointAtLength(history.getTotalLength()).y - start.y,
                startX: start.x,
                nowX,
                levels,
            };
        },
        { offsets, hoursSinceDose: cutoffH - timeH },
    );
    expect(observed.separation).toBeGreaterThan(1);
    expect(Math.abs(observed.startX - observed.nowX)).toBeLessThan(0.1);
    for (const [i, level] of observed.levels.entries()) {
        const expected = reference.concPGmL_E2[i] * scale;
        expect(expected).toBeGreaterThan(3);
        expect(Math.abs(level - expected), `Rendered ${level} pg/mL, reference ${expected} pg/mL`).toBeLessThan(1);
    }

    await page.evaluate(() => {
        window.screenWorkerTest.failProjection = true;
    });
    await page.clock.fastForward(60_000);
    await expect(page.getByRole('button', { name: 'Retry estimates', exact: true })).toBeVisible();
    await expect(dashed).toHaveCount(0);
    await assertSolidEndsAtNow();
});

test('Overview keeps the modeled curve when another logged dose has no model', async ({ page, context }) => {
    const timeH = nowHours() - 1;
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                { id: 'excluded-estradiol', ester: 'E2', route: 'nasal', doseMG: 1.25, timeH, extras: {} },
                { id: 'modeled-cpa', ester: 'CPA', route: 'oral', doseMG: 12.5, timeH, extras: {} },
            ]),
        }),
    );
    await page.goto('/');

    await expect(page.getByText('Hormone estimates exclude doses without a model', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hormone level timeline', exact: true })).toBeVisible();
    await expect(page.getByText('CPA ng/mL', { exact: true })).toBeVisible();
    await expect(page.getByText('Estradiol pg/mL', { exact: true })).toHaveCount(0);
});

for (const includeCPA of [false, true]) {
    test(`Overview plots planned estradiol ${includeCPA ? 'alongside logged cyproterone' : 'without a baseline'}`, async ({
        page,
        context,
    }) => {
        const timeH = nowHours() - 1;
        const events = [{ id: 'nasal', ester: 'E2', route: 'nasal', doseMG: 1.25, timeH, extras: {} }];
        if (includeCPA) events.push({ id: 'cpa', ester: 'CPA', route: 'oral', doseMG: 12.5, timeH, extras: {} });
        await seedStorage(
            context,
            baseStorage({
                'app-show-prediction': 'true',
                'hrt-events': JSON.stringify(events),
                'hrt-plan': JSON.stringify([
                    { id: 'oral', ester: 'E2', route: 'oral', doseMG: 2, everyDays: 1, timesPerDay: 1, extras: {} },
                ]),
            }),
        );
        await page.goto('/');
        const chart = page.locator('svg').filter({ has: page.locator('.chart-sweep') });
        await expect(chart.getByText('Estradiol pg/mL', { exact: true })).toBeVisible();
        await expect(chart.getByText('CPA ng/mL', { exact: true })).toHaveCount(includeCPA ? 1 : 0);
        const estimated = chart.locator('path[stroke-width="2"][stroke-dasharray="5 4"]');
        await expect(estimated).toHaveAttribute('d', /^M.+C/);
        await expect(chart.locator('path[stroke-width="2"]:not([stroke-dasharray])')).toHaveAttribute('d', '');
    });
}

test('Overview keeps estradiol lab measurements off the cyproterone axis', async ({ page, context }) => {
    const timeH = nowHours() - 3;
    await seedStorage(
        context,
        baseStorage({
            'hrt-events': JSON.stringify([
                { id: 'excluded-estradiol', ester: 'E2', route: 'nasal', doseMG: 1.25, timeH, extras: {} },
                { id: 'modeled-cpa', ester: 'CPA', route: 'oral', doseMG: 12.5, timeH, extras: {} },
            ]),
            'hrt-lab-results': JSON.stringify([
                { id: 'estradiol-lab', unit: 'pg/ml', concValue: 180, timeH: timeH + 1 },
            ]),
        }),
    );
    await page.goto('/');
    await expect(page.getByText('CPA ng/mL', { exact: true })).toBeVisible();
    const chart = page.locator('svg').filter({ has: page.locator('.chart-sweep') });
    await expect(chart).toBeVisible();
    await expect(chart.locator('g.chart-mark rect[transform^="rotate(45 "]')).toHaveCount(0);
    const ticks = await chart.locator('text').evaluateAll(labels =>
        labels
            .map(label => label.textContent ?? '')
            .filter(label => /^\d+(?:\.\d+)?$/.test(label))
            .map(Number),
    );
    expect(ticks.length).toBeGreaterThan(0);
    expect(Math.max(...ticks)).toBeLessThan(180);
});

for (const includeCPA of [false, true]) {
    test(`an orphaned patch removal supplies no estradiol curve${includeCPA ? ' alongside cyproterone' : ''}`, async ({
        page,
        context,
    }) => {
        const timeH = nowHours() - 1;
        const events = [
            { id: 'excluded-estradiol', ester: 'E2', route: 'nasal', doseMG: 1.25, timeH, extras: {} },
            { id: 'orphan-removal', ester: 'E2', route: 'patchRemove', doseMG: 0, timeH: timeH - 1, extras: {} },
        ];
        if (includeCPA) events.push({ id: 'cpa', ester: 'CPA', route: 'oral', doseMG: 10, timeH, extras: {} });
        await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify(events) }));
        await observeWorkers(page);
        await page.goto('/');
        await expect.poll(() => resultCount(page)).toBeGreaterThan(0);
        await expect(page.getByText('Updating estimates…', { exact: true })).toHaveCount(0);
        await expect(page.getByText('Hormone estimates exclude doses without a model', { exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Hormone level timeline', exact: true })).toHaveCount(
            includeCPA ? 1 : 0,
        );
        await expect(page.getByText('Estradiol pg/mL', { exact: true })).toHaveCount(0);
    });
}

for (const [lang, all, e2Label, cpaLabel, labCta] of [
    ['en', 'All', 'Estradiol', 'CPA', 'Add a blood test'],
    ['zh', '全部', '雌二醇', '醋酸环丙孕酮', '添加血检结果'],
]) {
    test(`Overview readings, lab action, and chart range fit without collision at enlarged ${lang} text`, async ({
        page,
        context,
    }) => {
        await page.setViewportSize({ width: 360, height: 800 });
        const dose = { id: 'primary', ester: 'E2', route: 'oral', timeH: nowHours() - 1, doseMG: 2, extras: {} };
        await seedStorage(
            context,
            baseStorage({
                'hrt-lang': lang,
                'hrt-weight': '70',
                'hrt-events': JSON.stringify([dose, { ...dose, id: 'secondary', ester: 'CPA', doseMG: 12.5 }]),
            }),
        );
        await page.goto('/');
        const main = page.getByRole('main');
        const entireRange = main.getByRole('tab', { name: all, exact: true });
        await expect(entireRange).toBeVisible();
        await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
        await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

        // Verify the two readings stack cleanly instead of colliding and the lab action stays usable.
        const hero = main.locator('.glass-lens-hero');
        const primaryLabel = hero.locator('p', { hasText: e2Label }).first();
        const companionLabel = hero.locator('p', { hasText: cpaLabel }).first();
        const labButton = hero.getByRole('button', { name: labCta });
        await expect(labButton).toBeVisible();
        const [pBox, cBox, lBox] = await Promise.all([
            primaryLabel.boundingBox(),
            companionLabel.boundingBox(),
            labButton.boundingBox(),
        ]);
        expect(pBox!.width).toBeGreaterThanOrEqual(40);
        expect(cBox!.width).toBeGreaterThanOrEqual(24);
        expect(lBox!.width).toBeGreaterThanOrEqual(40);
        expect(lBox!.height).toBeGreaterThanOrEqual(16);
        const overlaps =
            pBox!.x < cBox!.x + cBox!.width &&
            pBox!.x + pBox!.width > cBox!.x &&
            pBox!.y < cBox!.y + cBox!.height &&
            pBox!.y + pBox!.height > cBox!.y;
        expect(overlaps).toBe(false);
        await labButton.click({ trial: true });

        await entireRange.click();
        await expect(entireRange).toHaveAttribute('aria-selected', 'true');
    });
}

test('Overview header stays pinned at the top of the scroller', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const dose = { id: 'primary', ester: 'E2', route: 'oral', timeH: nowHours() - 1, doseMG: 2, extras: {} };
    await seedStorage(
        context,
        baseStorage({
            'hrt-weight': '70',
            'hrt-events': JSON.stringify([dose, { ...dose, id: 'secondary', ester: 'CPA', doseMG: 12.5 }]),
        }),
    );
    await page.goto('/');
    const main = page.getByRole('main');
    const header = main.locator('.glass-bar').first();
    await expect(header).toBeVisible();
    await main.evaluate(el => {
        el.scrollTop = 160;
    });
    const scrolledTop = await main.evaluate(el => el.scrollTop);
    expect(scrolledTop).toBeGreaterThan(80);
    const [mainTop, headerTop] = await Promise.all([
        main.evaluate(el => el.getBoundingClientRect().top),
        header.evaluate(el => el.getBoundingClientRect().top),
    ]);
    expect(Math.abs(headerTop - mainTop)).toBeLessThanOrEqual(2);
});
