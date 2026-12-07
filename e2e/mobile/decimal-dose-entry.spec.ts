import { expect, test, type Locator, type Page } from '@playwright/test';
import { sublingualThetaFromHold } from '../../src/domain/engine';
import { baseStorage, gotoApp, nowHours, seedStorage, type DoseEventFixture, type TemplateFixture } from '../helpers';

const storedEvents = (page: Page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]')) as Promise<DoseEventFixture[]>;

async function openAddDose(page: Page) {
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    return page.locator('.disclosure[data-open="true"] form');
}

async function enterText(page: Page, input: Locator, text: string) {
    await input.fill('');
    await input.focus();
    await page.keyboard.insertText(text);
}

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
});

test('manual dose entry stores a comma decimal at its entered precision', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const form = await openAddDose(page);

    await enterText(page, form.getByLabel('Dose (mg)', { exact: true }), '0,0375');
    await form.getByRole('button', { name: 'Save', exact: true }).click();

    await expect.poll(async () => (await storedEvents(page))[0]?.doseMG).toBe(0.0375);
});

test('a new dose with the default time records the instant it is saved', async ({ page, context }) => {
    const opened = new Date('2026-03-05T12:00:00Z');
    const saved = new Date('2026-03-05T12:07:45Z');
    await page.clock.setFixedTime(opened);
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const form = await openAddDose(page);
    await enterText(page, form.getByLabel('Dose (mg)', { exact: true }), '0.5');
    await page.clock.setFixedTime(saved);
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await storedEvents(page))[0]?.timeH).toBe(saved.getTime() / 3600000);
});

test('bicalutamide offers its own dose field and saves the entered amount', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const form = await openAddDose(page);
    await form.getByRole('button', { name: /^Route / }).click();
    await form.getByRole('listbox', { name: 'Route' }).getByRole('option', { name: /^Oral/ }).click();
    await form.getByRole('button', { name: /^Compound / }).click();
    await form
        .getByRole('listbox', { name: 'Compound' })
        .getByRole('option', { name: /^Bicalutamide/ })
        .click();
    await expect(form.getByLabel('E2 equivalent (mg)', { exact: true })).toHaveCount(0);
    await enterText(page, form.getByLabel('Dose (mg)', { exact: true }), '12,5');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => storedEvents(page)).toMatchObject([{ ester: 'BICA', doseMG: 12.5 }]);
});

test('Russian dose entry accepts a comma keystroke and shows the exact quick dose', async ({ page, context }) => {
    await seedStorage(context, baseStorage({ 'hrt-lang': 'ru' }));
    await page.goto('/');
    await page.getByRole('button', { name: 'История', exact: true }).click();
    await page.getByRole('button', { name: 'Добавить дозу', exact: true }).first().click();
    const form = page.locator('.disclosure[data-open="true"] form');
    const amount = form.getByRole('textbox', { name: 'Доза (мг)', exact: true });

    await amount.focus();
    await page.keyboard.type('0,');
    await expect(amount).toHaveValue('0,');
    await expect(amount).not.toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await page.keyboard.type('0375');
    await expect(amount).toHaveValue('0,0375');
    await form.getByRole('button', { name: 'Сохранить текущую дозу как быструю' }).click();
    const quickDose = form.getByRole('button', { name: '0,0375 mg', exact: true });
    await expect(quickDose).toBeVisible();
    await amount.clear();
    await quickDose.click();
    await expect(amount).toHaveValue('0,0375');
    await form.getByRole('button', { name: 'Сохранить', exact: true }).click();

    await expect.poll(async () => (await storedEvents(page))[0]?.doseMG).toBe(0.0375);
});

test('saving an edited dose preserves a previously stored amount beyond three decimal places', async ({
    page,
    context,
}) => {
    const priorDose: DoseEventFixture = {
        id: 'fractional-dose',
        route: 'sublingual',
        ester: 'EV',
        doseMG: 0.0375,
        timeH: nowHours() - 1 + 19 / 3600,
        extras: {},
    };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([priorDose]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="fractional-dose"]');
    await row.getByRole('button', { name: /Estradiol valerate/ }).click();

    const form = row.locator('form');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(await storedEvents(page)).toMatchObject([{ id: 'fractional-dose', doseMG: 0.0375, timeH: priorDose.timeH }]);
});

test('History preserves stored custom sublingual absorption until the hold time changes', async ({ page, context }) => {
    const priorDose: DoseEventFixture = {
        id: 'custom-hold-dose',
        route: 'sublingual',
        ester: 'EV',
        doseMG: 1,
        timeH: nowHours() - 1,
        extras: { sublingualTheta: 0.81 },
    };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([priorDose]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="custom-hold-dose"]');
    const edit = row.getByRole('button', { name: /Estradiol valerate/ });
    const form = row.locator('form');
    const hold = form.getByRole('textbox', { name: 'Hold time (min)', exact: true });

    await edit.click();
    await expect(hold).toHaveValue('60');
    await form.getByLabel('Dose (mg)', { exact: true }).fill('1.25');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(await storedEvents(page)).toMatchObject([
        { id: priorDose.id, doseMG: 1.25, extras: { sublingualTheta: priorDose.extras.sublingualTheta } },
    ]);

    await edit.click();
    await hold.fill('8.5');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(await storedEvents(page)).toMatchObject([
        { id: priorDose.id, doseMG: 1.25, extras: { sublingualTheta: sublingualThetaFromHold(8.5) } },
    ]);
});

test('a saved template keeps its own custom absorption when it replaces the previous dose defaults', async ({
    page,
    context,
}) => {
    const priorDose: DoseEventFixture = {
        id: 'previous-long-hold',
        route: 'sublingual',
        ester: 'EV',
        doseMG: 1,
        timeH: nowHours() - 1,
        extras: { sublingualTheta: 0.81 },
    };
    const template: TemplateFixture = {
        id: 'other-long-hold',
        name: 'Synthetic long hold',
        route: 'sublingual',
        ester: 'EV',
        doseMG: 1.5,
        createdAt: Date.now(),
        extras: { sublingualTheta: 0.73 },
    };
    await seedStorage(
        context,
        baseStorage({ 'hrt-events': JSON.stringify([priorDose]), 'hrt-dose-templates': JSON.stringify([template]) }),
    );
    await gotoApp(page);
    const form = await openAddDose(page);
    const hold = form.getByRole('textbox', { name: 'Hold time (min)', exact: true });
    await expect(hold).toHaveValue('60');
    await form.getByRole('button', { name: 'Load template', exact: true }).click();
    await form.getByRole('button', { name: /^Synthetic long hold/ }).click();
    await expect(hold).toHaveValue('60');
    await form.getByRole('button', { name: 'Save', exact: true }).click();

    await expect
        .poll(async () => (await storedEvents(page)).find(dose => dose.id !== priorDose.id))
        .toMatchObject({
            doseMG: template.doseMG,
            extras: template.extras,
        });
});

test.describe('choosing a dose date', () => {
    test.use({ timezoneId: 'Europe/Berlin' });

    test('reselecting the same History date preserves the later instant during the DST fold', async ({
        page,
        context,
    }) => {
        const priorDose: DoseEventFixture = {
            id: 'later-fold-dose',
            route: 'sublingual',
            ester: 'EV',
            doseMG: 1,
            timeH: Date.parse('2026-10-25T01:30:19.584Z') / 3_600_000,
            extras: {},
        };
        await page.clock.setFixedTime(new Date('2026-10-25T10:00:00Z'));
        await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([priorDose]) }));
        await gotoApp(page);
        await page.getByRole('button', { name: 'History', exact: true }).click();
        const row = page.locator('[data-event-id="later-fold-dose"]');
        await row.getByRole('button', { name: /Estradiol valerate/ }).click();
        const form = row.locator('form');
        const time = form.getByRole('button', { name: /^Time / });

        await time.click();
        const day = form.getByRole('button', { name: /October 25, 2026/ });
        await expect(day).toHaveAttribute('aria-pressed', 'true');
        await day.click();
        await expect(time).toContainText('02:30');
        await form.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(form).toHaveCount(0);
        expect(await storedEvents(page)).toMatchObject([{ id: priorDose.id, timeH: priorDose.timeH }]);
    });

    test('choosing today and editing minutes keeps the chosen time for a new dose', async ({ page, context }) => {
        await page.clock.setFixedTime(new Date('2026-10-25T10:07:45Z'));
        await seedStorage(context, baseStorage());
        await gotoApp(page);
        const form = await openAddDose(page);
        await form.getByLabel('Dose (mg)', { exact: true }).fill('0.5');
        const time = form.getByRole('button', { name: 'Time Now' });
        await time.click();
        await form.getByRole('button', { name: /October 25, 2026/ }).click();
        await expect(form.getByRole('button', { name: /^Time / })).toContainText('11:07');
        await form.getByRole('textbox', { name: 'Min', exact: true }).fill('19');
        await page.clock.setFixedTime(new Date('2026-10-25T10:22:23Z'));
        await form.getByRole('button', { name: 'Save', exact: true }).click();

        await expect
            .poll(() => storedEvents(page))
            .toMatchObject([{ timeH: Date.parse('2026-10-25T10:19:00Z') / 3_600_000 }]);
    });
});

for (const [source, label, input, storedAmount] of [
    ['raw', 'Dose (mg)', '12,499934062706513', 12.5],
    ['equivalent', 'E2 equivalent (mg)', '1,5', 2.184],
] as const) {
    test(`a template from the ${source} field stores the same amount as Save`, async ({ page, context }) => {
        await seedStorage(context, baseStorage());
        await gotoApp(page);
        const form = await openAddDose(page);

        if (source === 'equivalent') {
            await form.getByRole('button', { name: /^Route / }).click();
            await form
                .getByRole('listbox', { name: 'Route', exact: true })
                .getByRole('option', { name: 'Injection', exact: true })
                .click();
            await form.getByRole('button', { name: /^Compound / }).click();
            await form
                .getByRole('listbox', { name: 'Compound' })
                .getByRole('option', { name: /Estradiol cypionate/ })
                .click();
        }
        await enterText(page, form.getByLabel(label, { exact: true }), input);
        await form.getByTitle('Save as template', { exact: true }).click();
        await form.getByPlaceholder('Enter template name').fill('Synthetic decimal template');
        await form.getByPlaceholder('Enter template name').press('Enter');

        const templates = () =>
            page.evaluate(() => JSON.parse(localStorage.getItem('hrt-dose-templates') ?? '[]')) as Promise<
                TemplateFixture[]
            >;
        await expect.poll(templates).toMatchObject([{ doseMG: storedAmount }]);
        await form.getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(() => storedEvents(page)).toMatchObject([{ doseMG: storedAmount }]);
    });
}

test('patch batch uses the parsed rate, wear duration, and interval', async ({ page, context }) => {
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const form = await openAddDose(page);

    await form.getByRole('button', { name: /^Route / }).click();
    await form
        .getByRole('listbox', { name: 'Route', exact: true })
        .getByRole('option', { name: 'Patch apply', exact: true })
        .click();
    const rate = form.getByLabel('Rate (µg/day)', { exact: true });
    const wear = form.getByLabel('Wear duration (days)', { exact: true });
    const save = form.getByRole('button', { name: 'Save', exact: true });
    await enterText(page, wear, '1.2,3');
    await expect(wear).toHaveAttribute('aria-invalid', 'true');
    await save.click();
    await expect(wear).toBeFocused();
    await expect(rate).not.toHaveAttribute('aria-invalid', 'true');
    expect(await storedEvents(page)).toHaveLength(0);
    await enterText(page, rate, '37,5');
    await wear.fill('3,');
    await expect(wear).not.toHaveAttribute('aria-invalid', 'true');
    await save.click();
    await expect(wear).toHaveAttribute('aria-invalid', 'true');
    expect(await storedEvents(page)).toHaveLength(0);
    await enterText(page, wear, '3,5');

    await page.getByRole('switch', { name: 'Batch add' }).click();
    const interval = page.getByRole('spinbutton', { name: 'Interval (days)' });
    await interval.fill('0,125');
    await expect(interval).toHaveAttribute('aria-valuenow', '0.125');
    await enterText(page, interval, '1,');
    await expect(interval).not.toHaveAttribute('aria-invalid', 'true');
    await expect(interval).not.toHaveAttribute('aria-valuenow');
    await expect(interval).toHaveAttribute('aria-valuetext', '1,');
    await interval.press('ArrowUp');
    await expect(interval).toHaveValue('1,');
    await interval.press('ArrowDown');
    await expect(interval).toHaveValue('1,');
    await expect(page.getByRole('button', { name: 'Interval (days) +', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Interval (days) −', exact: true })).toBeDisabled();
    await expect(save).toBeDisabled();
    await expect(save).toHaveAccessibleDescription('Check the batch interval and count before saving.');
    await page.keyboard.press('End');
    await page.keyboard.type('5');

    const count = page.getByRole('spinbutton', { name: 'Count' });
    await enterText(page, count, '1,234');
    await expect(count).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    expect(await storedEvents(page)).toHaveLength(0);
    await count.fill('400');
    await expect(count).toHaveAttribute('aria-valuenow', '400');
    await expect(page.getByText(/one entry every 1\.5 days, 365 entries total/)).toBeVisible();
    await count.fill('2.9');
    await expect(page.getByText(/one entry every 1\.5 days, 2 entries total/)).toBeVisible();
    await count.fill('3');
    await count.press('ArrowDown');
    await expect(count).toHaveValue('2');
    await save.click();

    await expect.poll(async () => (await storedEvents(page)).length).toBe(2);
    const events = (await storedEvents(page)).sort((a, b) => a.timeH - b.timeH);
    expect(events.map(event => event.extras)).toMatchObject([
        { releaseRateUGPerDay: 37.5, patchWearH: 84 },
        { releaseRateUGPerDay: 37.5, patchWearH: 84 },
    ]);
    expect(events[1].timeH - events[0].timeH).toBeCloseTo(36);
});
