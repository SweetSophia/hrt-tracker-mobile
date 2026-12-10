import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { sublingualThetaFromHold, type DoseEvent } from '../../src/domain/engine';
import { baseStorage, gotoApp, readStorage, seedStorage, type PlanFixture } from '../helpers';
import { observeWorkers } from './worker-fixture';

const samplePlan: PlanFixture = {
    id: 'miao-plan-sample',
    route: 'sublingual',
    ester: 'E2',
    doseMG: 1.5,
    everyDays: 1.5,
    timesPerDay: 1,
    extras: { sublingualTheta: sublingualThetaFromHold(8) },
};

const storedPlan = (page: Page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]')) as Promise<PlanFixture[]>;

async function openPlanEditor(
    page: Page,
    context: BrowserContext,
    overrides: Partial<PlanFixture> = {},
    lang: 'en' | 'de' = 'en',
) {
    await seedStorage(
        context,
        baseStorage({ 'hrt-plan': JSON.stringify([{ ...samplePlan, ...overrides }]), 'hrt-lang': lang }),
    );
    await page.goto('/');
    await page
        .getByRole('button', { name: lang === 'de' ? 'Medikationsplan' : 'Medication plan', exact: true })
        .first()
        .click();
    const row = page.getByRole('button', { name: /sublingual/i }).first();
    await row.click();
    return row;
}

async function expectFieldError(page: Page, field: Locator, message: RegExp) {
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription(message);
    await expect(page.locator('.field-hint.is-error').filter({ hasText: message })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: message })).toHaveCount(1);
}

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
});

test('the mobile plan editor saves half-day rhythms and custom sublingual hold times', async ({ page, context }) => {
    await openPlanEditor(page, context);
    const cadence = page.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    await expect(cadence).toHaveValue('1.5');
    await cadence.fill('2,5');
    const hold = page.getByRole('spinbutton', { name: 'Hold time (min)', exact: true });
    await hold.fill('8,5');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect
        .poll(() => storedPlan(page))
        .toMatchObject([
            {
                id: 'miao-plan-sample',
                everyDays: 2.5,
                extras: { sublingualTheta: sublingualThetaFromHold(8.5) },
            },
        ]);
});

test('the plan hold preview matches stored absorption until the hold changes', async ({ page, context }) => {
    const row = await openPlanEditor(page, context, { extras: { sublingualTheta: 0.81 } });
    const hold = page.getByRole('spinbutton', { name: 'Hold time (min)', exact: true });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(hold).toHaveValue('60');
    await expect(page.getByText('Approx. Θ 0.810', { exact: true })).toBeVisible();
    await page.getByRole('spinbutton', { name: 'Dose (mg)', exact: true }).fill('2');
    await save.click();
    await expect(hold).toHaveCount(0);
    expect(await storedPlan(page)).toMatchObject([{ doseMG: 2, extras: { sublingualTheta: 0.81 } }]);

    await row.click();
    await hold.fill('8.5');
    const theta = sublingualThetaFromHold(8.5);
    await expect(page.getByText('Approx. Θ ' + theta.toFixed(3), { exact: true })).toBeVisible();
    await save.click();
    await expect.poll(() => storedPlan(page)).toMatchObject([{ extras: { sublingualTheta: theta } }]);
});

test('the plan editor announces localized cadence and hold errors after blur', async ({ page, context }) => {
    await openPlanEditor(page, context, {}, 'de');
    const cadence = page.getByRole('spinbutton', { name: 'Tage zwischen den Dosen', exact: true });
    const hold = page.getByRole('spinbutton', { name: 'Haltezeit (Min.)', exact: true });
    const save = page.getByRole('button', { name: 'Speichern', exact: true });
    const clock = page.getByRole('switch', { name: 'Einnahmezeiten festlegen', exact: true });
    await clock.click();
    const doseTime = page.getByLabel('Uhrzeit für Dosis 1', { exact: true });
    await doseTime.fill('07:30');

    await cadence.fill('1,');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await cadence.fill('1,25');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await cadence.press('Tab');
    await expectFieldError(page, cadence, /in halben Tagen, von 1,5 bis 180/);
    await expect(save).toBeDisabled();
    await cadence.fill('1,5');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeEnabled();
    await expect(clock).toBeChecked();
    await expect(doseTime).toHaveValue('07:30');

    await hold.fill('65');
    await expect(hold).not.toHaveAttribute('aria-invalid', 'true');
    await hold.press('Tab');
    await expectFieldError(page, hold, /Haltezeit in Minuten, von 1 bis 60/);
    await expect(save).toBeDisabled();
    await hold.fill('10');
    await expect(hold).not.toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeEnabled();
    await expect(page.locator('.field-hint.is-error')).toHaveCount(0);
});

test('plan spinbuttons expose their configured bounds', async ({ page, context }) => {
    await openPlanEditor(page, context);
    const cadence = page.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    const hold = page.getByRole('spinbutton', { name: 'Hold time (min)', exact: true });
    await expect(cadence).toHaveAttribute('aria-valuemin', '1.5');
    await expect(cadence).toHaveAttribute('aria-valuemax', '180');
    await expect(hold).toHaveAttribute('aria-valuemin', '1');
    await expect(hold).toHaveAttribute('aria-valuemax', '60');

    await page.getByRole('tab', { name: 'Several times a day', exact: true }).click();
    const daily = page.getByRole('spinbutton', { name: 'Doses a day', exact: true });
    await expect(daily).toHaveAttribute('aria-valuemin', '2');
    await expect(daily).toHaveAttribute('aria-valuemax', '8');
});

test('an untouched legacy cadence saves exactly and nudging snaps in either direction', async ({ page, context }) => {
    const row = await openPlanEditor(page, context, { everyDays: 4.123 });
    const cadence = page.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(cadence).toHaveValue('4.123');
    await cadence.focus();
    await cadence.press('Tab');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('spinbutton', { name: 'Dose (mg)', exact: true }).fill('2');
    await save.click();
    await expect(cadence).toHaveCount(0);
    expect(await storedPlan(page)).toMatchObject([{ doseMG: 2, everyDays: 4.123 }]);

    await row.click();
    await page.getByRole('button', { name: 'Days between doses +', exact: true }).click();
    await expect(cadence).toHaveValue('4.5');
    await expect(save).toBeEnabled();
    await cadence.fill('4.123');
    await page.getByRole('button', { name: 'Days between doses −', exact: true }).click();
    await expect(cadence).toHaveValue('4');
    await expect(save).toBeEnabled();
});

test('off-grid daily doses snap to whole numbers with buttons and arrow keys', async ({ page, context }) => {
    await openPlanEditor(page, context);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await page.getByRole('tab', { name: 'Several times a day', exact: true }).click();
    const daily = page.getByRole('spinbutton', { name: 'Doses a day', exact: true });
    await daily.fill('2.5');
    await page.getByRole('button', { name: 'Doses a day +', exact: true }).click();
    await expect(daily).toHaveValue('3');
    await expect(save).toBeEnabled();
    await daily.fill('2.5');
    await daily.press('ArrowDown');
    await expect(daily).toHaveValue('2');
    await expect(save).toBeEnabled();
});

test('the narrow plan wizard announces invalid holds and rhythms after blur', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    const next = wizard.getByRole('button', { name: 'Next', exact: true });
    await wizard.getByRole('button', { name: 'Sublingual', exact: true }).click();
    await next.click();
    await wizard.getByRole('button', { name: /^Estradiol \(E2\)/ }).click();
    await next.click();
    await next.click();
    await wizard.getByRole('button', { name: /^Own hold time/ }).click();

    const hold = wizard.getByRole('spinbutton', { name: 'Hold time (min)', exact: true });
    await hold.fill('0');
    await expect(hold).not.toHaveAttribute('aria-invalid', 'true');
    await hold.press('Tab');
    await expectFieldError(page, hold, /Minutes held, from 1 to 60/);
    await expect(next).toBeDisabled();
    await expect(hold).toHaveAttribute('aria-valuemin', '1');
    await expect(hold).toHaveAttribute('aria-valuemax', '60');
    await hold.fill('8.5');
    await expect(hold).not.toHaveAttribute('aria-invalid', 'true');
    await expect(next).toBeEnabled();
    await next.click();

    await wizard.getByRole('button', { name: /^Custom interval/ }).click();
    const cadence = wizard.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    const add = wizard.getByRole('button', { name: 'Add', exact: true });
    await cadence.fill('200');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await cadence.press('Tab');
    await expectFieldError(page, cadence, /from 1.5 to 180, in half days/);
    await expect(add).toBeDisabled();
    await cadence.fill('2.5');
    await expect(cadence).not.toHaveAttribute('aria-invalid', 'true');
    await expect(add).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await add.click();
    await expect
        .poll(() => storedPlan(page))
        .toMatchObject([{ everyDays: 2.5, extras: { sublingualTheta: sublingualThetaFromHold(8.5) } }]);
});

test('switching cadence tabs leaves an invalid custom interval unset', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    const next = wizard.getByRole('button', { name: 'Next', exact: true });
    await wizard.getByRole('button', { name: 'Nasal spray', exact: true }).click();
    await next.click();
    await wizard.getByRole('spinbutton', { name: 'How much each time?', exact: true }).fill('1.25');
    await next.click();
    await wizard.getByRole('button', { name: /^Custom interval/ }).click();

    const days = wizard.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    const daily = wizard.getByRole('spinbutton', { name: 'Doses a day', exact: true });
    const daysTab = wizard.getByRole('tab', { name: 'Every few days', exact: true });
    const dailyTab = wizard.getByRole('tab', { name: 'Several times a day', exact: true });
    const add = wizard.getByRole('button', { name: 'Add', exact: true });
    await days.fill('0');
    await expect(add).toBeDisabled();
    await dailyTab.click();
    await expect(daily).toHaveValue('');
    await expect(add).toBeDisabled();

    await daily.fill('9');
    await dailyTab.click();
    await expect(daily).toHaveValue('9');
    await expect(add).toBeDisabled();
    await daysTab.click();
    await expect(days).toHaveValue('');
    await expect(add).toBeDisabled();

    await days.fill('30');
    await dailyTab.click();
    await expect(daily).toHaveValue('8');
    await expect(add).toBeEnabled();
});

test.describe('repeat medication plans', () => {
    test.use({ timezoneId: 'UTC' });

    test('changing a nasal reminder time keeps the stored dose', async ({ page, context }) => {
        const nasal = {
            id: 'precise-nasal',
            route: 'nasal',
            ester: 'E2',
            doseMG: 0.0125,
            everyDays: 1,
            timesPerDay: 1,
            extras: {},
            schedule: [
                {
                    effectiveOn: '2026-03-03',
                    firstDay: '2026-03-03',
                    everyDays: 1,
                    timesPerDay: 1,
                    clockTimes: ['08:00'],
                },
            ],
        };
        await page.clock.setFixedTime(new Date('2026-03-03T07:00:00Z'));
        await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([nasal]) }));
        await gotoApp(page);
        await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
        const row = page.getByRole('button', { name: /nasal spray/i, expanded: false });
        await row.click();
        await page.getByLabel('Dose 1 time', { exact: true }).fill('09:15');
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(row).toBeVisible();
        expect(await storedPlan(page)).toMatchObject([
            {
                ...nasal,
                schedule: [...nasal.schedule, { effectiveOn: '2026-03-04', clockTimes: ['09:15'] }],
            },
        ]);
    });

    for (const { route, ester, days } of [
        { route: 'Oral', ester: /^Estradiol \(E2\)/, days: 4 },
        { route: 'Injection', ester: /^Estradiol valerate \(EV\)/, days: 7 },
    ]) {
        test(`${route} can repeat every ${days} days at a time of day`, async ({ page, context }) => {
            await page.setViewportSize({ width: 320, height: 700 });
            await page.clock.setFixedTime(new Date('2026-03-03T07:00:00Z'));
            await seedStorage(context, baseStorage());
            await gotoApp(page);
            await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
            const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
            const next = wizard.getByRole('button', { name: 'Next', exact: true });
            await wizard.getByRole('button', { name: route, exact: true }).click();
            await next.click();
            await wizard.getByRole('button', { name: ester }).click();
            await next.click();
            await next.click();

            const times = wizard.getByRole('switch', { name: 'Set dose times', exact: true });
            await expect(times).toBeInViewport();
            if (days === 4) {
                await wizard.getByRole('button', { name: /^Custom interval/ }).click();
                await wizard.getByRole('spinbutton', { name: 'Days between doses', exact: true }).fill('4');
            } else {
                await wizard.getByRole('button', { name: 'Weekly', exact: true }).click();
            }
            await times.click();
            await wizard.getByLabel('Dose 1 time', { exact: true }).fill('08:00');
            await wizard.getByRole('button', { name: 'Add', exact: true }).click();
            await expect
                .poll(() => storedPlan(page))
                .toMatchObject([
                    {
                        route: route.toLowerCase(),
                        everyDays: days,
                        schedule: [{ firstDay: '2026-03-03', everyDays: days, clockTimes: ['08:00'] }],
                    },
                ]);
        });
    }

    for (const mode of ['transfem', 'transmasc'] as const) {
        for (const [label, route] of [
            ['Nasal spray', 'nasal'],
            ['Subcutaneous injection', 'sc'],
            ['Pellet', 'pellet'],
        ]) {
            test(`${label} requires a dose and interval and logs the entered dose in ${mode}`, async ({
                page,
                context,
            }) => {
                await seedStorage(context, baseStorage({ 'hrt-mode': mode }));
                await gotoApp(page);
                await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
                const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
                const next = wizard.getByRole('button', { name: 'Next', exact: true });
                await wizard.getByRole('button', { name: label, exact: true }).click({ timeout: 5000 });
                await next.click();
                const hasEsterChoice = mode === 'transmasc' && route === 'sc';
                if (hasEsterChoice) {
                    await expect(wizard.getByRole('button', { name: /^Testosterone cypionate/ })).toBeVisible();
                    await expect(wizard.getByRole('button', { name: /^Testosterone undecanoate/ })).toBeVisible();
                    await wizard.getByRole('button', { name: /^Testosterone enanthate/ }).click();
                    await next.click();
                }
                const dose = wizard.getByRole('spinbutton', { name: 'How much each time?', exact: true });
                await expect(dose).toHaveValue('');
                await expect(next).toBeDisabled();
                await dose.fill('1.25');
                await next.click();

                const trackingOnly = mode === 'transfem' || route === 'sc';
                const planNotice = 'Hormone estimates exclude this medication and route';
                await expect(wizard.getByText(planNotice, { exact: true })).toHaveCount(trackingOnly ? 1 : 0);

                const add = wizard.getByRole('button', { name: 'Add', exact: true });
                await expect(add).toBeDisabled();
                await wizard.getByRole('button', { name: /^Custom interval/ }).click();
                const days = wizard.getByRole('spinbutton', { name: 'Days between doses', exact: true });
                await expect(days).toHaveValue('');
                await expect(add).toBeDisabled();
                await wizard.getByRole('tab', { name: 'Several times a day', exact: true }).click();
                await expect(wizard.getByRole('spinbutton', { name: 'Doses a day', exact: true })).toHaveValue('');
                await expect(add).toBeDisabled();
                await wizard.getByRole('tab', { name: 'Every few days', exact: true }).click();
                await days.fill('4');
                await add.click();

                const ester = hasEsterChoice ? 'TE' : mode === 'transmasc' ? 'T' : 'E2';
                const prefix = mode === 'transmasc' ? 'hrt-masc' : 'hrt';
                await expect
                    .poll(() => readStorage(page, `${prefix}-plan`))
                    .toMatchObject([{ route, ester, doseMG: 1.25, everyDays: 4, timesPerDay: 1 }]);
                await expect(page.getByText(planNotice, { exact: true })).toHaveCount(trackingOnly ? 1 : 0);
                await page.getByRole('button', { name: /Medication plan.*Back/ }).click();
                const edit = page.getByRole('button', { name: 'Edit', exact: true });
                await expect(edit).toHaveAccessibleDescription(
                    hasEsterChoice ? 'Testosterone enanthate' : mode === 'transmasc' ? 'Testosterone' : 'Estradiol',
                );
                await edit.click();
                const editor = page.getByRole('form', { name: 'Edit dose', exact: true });
                await expect(editor.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toHaveValue('1.25');
                await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
                await page.getByRole('button', { name: 'Done', exact: true }).click();
                await expect
                    .poll(() => readStorage(page, `${prefix}-events`))
                    .toMatchObject([{ route, ester, doseMG: 1.25 }]);
                const chart = page.getByRole('heading', { name: 'Hormone level timeline', exact: true });
                if (trackingOnly) {
                    await expect(page.getByText('Hormone estimates exclude doses without a model')).toBeVisible();
                    await expect(chart).toHaveCount(0);
                } else {
                    await expect(chart).toBeVisible();
                }

                const [logged] = (await readStorage<DoseEvent[]>(page, `${prefix}-events`))!;
                await page.getByRole('button', { name: 'History', exact: true }).click();
                const row = page.locator(`[data-event-id="${logged.id}"]`);
                await row.getByRole('button', { expanded: false }).click();
                const amount = row.getByRole('textbox', { name: 'Dose (mg)', exact: true });
                await expect(amount).toHaveValue('1.25');
                await amount.fill('2,5');
                await row.getByRole('button', { name: 'Save', exact: true }).click();
                await expect
                    .poll(() => readStorage(page, `${prefix}-events`))
                    .toMatchObject([{ id: logged.id, timeH: logged.timeH, route, ester, doseMG: 2.5 }]);
            });
        }
    }
});

test('changing a pellet amount drops its old rate and keeps its wear time', async ({ page, context }) => {
    const pellet = {
        id: 'legacy-pellet',
        route: 'pellet',
        ester: 'T',
        doseMG: 75,
        timeH: Date.now() / 3600000 - 24,
        extras: { releaseRateUGPerDay: 500, patchWearH: 2400 },
    };
    await seedStorage(context, baseStorage({ 'hrt-mode': 'transmasc', 'hrt-masc-events': JSON.stringify([pellet]) }));
    await observeWorkers(page);
    await gotoApp(page);
    const peak = () =>
        page.evaluate(() => Math.max(0, ...(window.screenWorkerTest.results.at(-1)?.simulation?.concNGdL_T ?? [])));
    await expect.poll(peak).toBeGreaterThan(0);
    const originalPeak = await peak();
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="legacy-pellet"]');
    const open = row.getByRole('button', { expanded: false });
    await open.click();
    const amount = row.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    const save = row.getByRole('button', { name: 'Save', exact: true });
    await save.click();
    await expect(save).toHaveCount(0);
    expect(await readStorage(page, 'hrt-masc-events')).toMatchObject([pellet]);

    await open.click();
    await row.getByRole('tab', { name: 'Total dose (mg)', exact: true }).click();
    await amount.fill('1,234');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(amount).toHaveAccessibleDescription(/1\.5/);
    await save.click();
    await expect(amount).toBeFocused();
    expect(await readStorage(page, 'hrt-masc-events')).toMatchObject([pellet]);

    await amount.fill('100');
    await save.click();
    await expect(amount).toHaveCount(0);
    const [updated] = (await readStorage<DoseEvent[]>(page, 'hrt-masc-events'))!;
    expect(updated).toMatchObject({ id: pellet.id, doseMG: 100, timeH: pellet.timeH });
    expect(updated.extras).toEqual({ patchWearH: 2400 });
    await expect(row.getByText('100.00 mg', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect.poll(peak).toBeGreaterThan(originalPeak);
});

test.describe(() => {
    test.use({ timezoneId: 'UTC' });

    test('History can change the time of a rate-only pellet', async ({ page, context }) => {
        const pellet = {
            id: 'rate-only-pellet',
            route: 'pellet',
            ester: 'T',
            doseMG: 0,
            timeH: Date.parse('2026-03-04T06:00:00Z') / 3600000,
            extras: { releaseRateUGPerDay: 500, patchWearH: 2400 },
        };
        await page.clock.setFixedTime(new Date('2026-03-04T12:15:00Z'));
        await seedStorage(
            context,
            baseStorage({ 'hrt-mode': 'transmasc', 'hrt-masc-events': JSON.stringify([pellet]) }),
        );
        await gotoApp(page);
        await page.getByRole('button', { name: 'History', exact: true }).click();
        const row = page.locator('[data-event-id="rate-only-pellet"]');
        await row.getByRole('button', { expanded: false }).click();
        await row.getByRole('button', { name: /^Time / }).click();
        await row.getByRole('textbox', { name: 'Min', exact: true }).fill('15');
        await row.getByRole('button', { name: 'Save', exact: true }).click();
        await expect
            .poll(() => readStorage(page, 'hrt-masc-events'))
            .toMatchObject([{ ...pellet, timeH: pellet.timeH + 0.25 }]);
    });
});

for (const [route, ester] of [
    ['sc', 'TE'],
    ['pellet', 'TC'],
] as const) {
    test(`History preserves a recorded ${ester} ester when changing a ${route} dose`, async ({ page, context }) => {
        const record = {
            id: 'saved-testosterone',
            route,
            ester,
            doseMG: 50,
            timeH: Date.now() / 3600000 - 4,
            extras: {},
        };
        await seedStorage(
            context,
            baseStorage({ 'hrt-mode': 'transmasc', 'hrt-masc-events': JSON.stringify([record]) }),
        );
        await gotoApp(page);
        const overview =
            route === 'sc'
                ? page.getByText('Hormone estimates exclude doses without a model', { exact: true })
                : page.getByRole('heading', { name: 'Hormone level timeline', exact: true });
        await expect(overview).toBeVisible();
        await page.getByRole('button', { name: 'History', exact: true }).click();
        const row = page.locator('[data-event-id="saved-testosterone"]');
        await row.getByRole('button', { expanded: false }).click();
        await row.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('60');
        await row.getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(() => readStorage(page, 'hrt-masc-events')).toMatchObject([{ ...record, doseMG: 60 }]);
        await page.getByRole('button', { name: 'Overview', exact: true }).click();
        await expect(overview).toBeVisible();
    });
}

test('entering a custom interval keeps the focused field in place on a narrow phone', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedStorage(context, baseStorage({ 'hrt-mode': 'transmasc' }));
    await gotoApp(page);
    await page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
    await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
    const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
    const next = wizard.getByRole('button', { name: 'Next', exact: true });
    await wizard.getByRole('button', { name: 'Subcutaneous injection', exact: true }).click();
    await next.click();
    await wizard.getByRole('button', { name: /^Testosterone undecanoate/ }).click();
    await next.click();
    await wizard.getByRole('spinbutton', { name: 'How much each time?', exact: true }).fill('1.25');
    await next.click();
    const summary = wizard.getByText('Testosterone undecanoate 1.25 mg subcutaneous injection', { exact: true });
    await expect(summary).toBeVisible();
    await wizard.getByRole('button', { name: /^Custom interval/ }).click();
    const days = wizard.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    const times = wizard.getByRole('switch', { name: 'Set dose times', exact: true });
    await days.scrollIntoViewIfNeeded();
    await days.focus();
    const offset = () =>
        days.evaluate(
            input => input.getBoundingClientRect().top - input.closest('section')!.getBoundingClientRect().top,
        );
    const before = await offset();
    await days.fill('4');
    await expect(times).toBeEnabled();
    expect(Math.abs((await offset()) - before)).toBeLessThan(2);
    await expect(days).toBeFocused();
    await expect(summary).toBeVisible();
    const dividerWidth = await times.evaluate(button =>
        parseFloat(getComputedStyle(button.closest('fieldset')!).borderTopWidth),
    );
    expect(dividerWidth).toBeGreaterThan(0);

    const add = wizard.getByRole('button', { name: 'Add', exact: true });
    await times.click();
    await expect(add).toBeDisabled();
    await expect(summary).toBeVisible();
    await wizard.getByLabel('Dose 1 time', { exact: true }).fill('08:00');
    await expect(add).toBeEnabled();
    await expect(summary).toBeVisible();
});
