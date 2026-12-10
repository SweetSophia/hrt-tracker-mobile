import { expect, test } from '@playwright/test';
import { baseStorage, nowHours, seedStorage } from '../helpers';
import { observeWorkers, resultCount } from './worker-fixture';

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
