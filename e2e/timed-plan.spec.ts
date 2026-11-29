import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { baseStorage, confirmDialog, dismissAlert, gotoApp, readStorage, seedStorage } from './helpers';

test.use({ timezoneId: 'UTC', viewport: { width: 412, height: 900 }, hasTouch: true });

const today = '2026-03-03';
const tomorrow = '2026-03-04';
const now = `${today}T15:00:00.000Z`;
const weekly = {
    id: 'weekly',
    route: 'injection',
    ester: 'EV',
    doseMG: 1,
    extras: {},
    everyDays: 7,
    timesPerDay: 1,
    schedule: [
        { effectiveOn: '2026-03-01', firstDay: '2026-03-06', everyDays: 7, timesPerDay: 1, clockTimes: ['08:00'] },
    ],
};

test('adds dose times, records a late dose, skips a slot and keeps today when the plan is edited', async ({
    page,
    context,
}, info) => {
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const openPlan = () => page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    const back = () => page.getByRole('button', { name: /Medication plan.*Back/ }).click();
    const step = () => page.getByRole('button', { name: 'Next', exact: true }).click();
    const rowAt = (time: string) => page.getByRole('listitem').filter({ has: page.getByText(time, { exact: true }) });

    await openPlan();
    await page.getByRole('button', { name: 'Oral', exact: true }).click();
    await step();
    await step();
    await step();
    await page.getByRole('button', { name: /3 times a day/i }).click();
    await page.getByRole('switch', { name: 'Set dose times' }).click();
    const firstTime = page.getByLabel('Dose 1 time', { exact: true });
    const secondTime = page.getByLabel('Dose 2 time', { exact: true });
    const thirdTime = page.getByLabel('Dose 3 time', { exact: true });
    const add = page.getByRole('button', { name: 'Add', exact: true });
    await expect(add).toBeDisabled();
    await expect(page.getByText('Set a time for each dose.')).toBeVisible();
    await firstTime.fill('07:15');
    await expect(firstTime).not.toHaveAttribute('aria-invalid', 'true');
    await expect(secondTime).toHaveAttribute('aria-invalid', 'true');
    await secondTime.fill('07:15');
    await expect(add).toBeDisabled();
    await expect(page.getByText('Choose a different time for each dose.')).toBeVisible();
    await expect(firstTime).toHaveAccessibleDescription('Choose a different time for each dose.');
    await expect(thirdTime).toHaveAccessibleDescription('Set a time for each dose.');
    await page.getByRole('button', { name: /2 times a day/i }).click();
    await secondTime.fill('19:30');
    await add.click();
    await expect(page.getByRole('button', { name: /07:15.*19:30/ })).toBeVisible();
    await back();

    await rowAt('07:15').getByRole('button', { name: 'Took it', exact: true }).click();
    await expect(rowAt('07:15')).toContainText('Logged');
    await rowAt('19:30').getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(rowAt('19:30')).toContainText('Skipped');
    await expect
        .poll(() => readStorage(page, 'hrt-events'))
        .toEqual([expect.objectContaining({ timeH: Date.parse(now) / 3600000 })]);
    await page.reload();
    await expect(rowAt('19:30').getByRole('button', { name: 'Undo skip' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('timed-plan-overview.png'), animations: 'disabled' });

    await openPlan();
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: /Remind me in my calendar/ }).click();
    const file = await downloaded;
    const path = info.outputPath('oyama-plan.ics');
    await file.saveAs(path);
    const ics = await readFile(path, 'utf8');
    expect(ics).toContain('DTSTART:20260304T071500');
    expect(ics).toContain('DTSTART:20260304T193000');
    await dismissAlert(page);

    await page.getByRole('button', { name: /07:15.*19:30/, expanded: false }).click();
    await expect(page.getByText('Schedule changes start tomorrow.')).toBeVisible();
    await firstTime.fill('08:00');
    await secondTime.fill('20:00');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
        page.getByRole('button', { name: /07:15.*19:30.*From tomorrow.*08:00.*20:00/i, expanded: false }),
    ).toBeVisible();
    await back();
    await expect(rowAt('07:15')).toContainText('Logged');
    await expect(rowAt('19:30')).toContainText('Skipped');
    await page.clock.setFixedTime(`${tomorrow}T06:00:00.000Z`);
    await gotoApp(page);
    await expect(rowAt('08:00').getByRole('button', { name: 'Took it' })).toBeVisible();
    await expect(rowAt('20:00').getByRole('button', { name: 'Skip' })).toBeVisible();
    await expect(rowAt('07:15')).toHaveCount(0);
});

test('a timed plan can log and undo an off-day dose from Overview', async ({ page, context }) => {
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([weekly]) }));
    await gotoApp(page);
    await expect(page.getByText(/Next dose .* at 08:00/)).toBeVisible();
    const take = page.getByRole('button', { name: 'Done', exact: true });
    await take.click();
    await expect(page.getByText(/The next scheduled dose will still be .* at 08:00/)).toBeVisible();
    await confirmDialog(page, 'Log a dose');
    await expect
        .poll(() => readStorage(page, 'hrt-events'))
        .toEqual([expect.objectContaining({ timeH: Date.parse(now) / 3600000 })]);
    await expect(take).toHaveCount(0);
    expect(await readStorage(page, 'hrt-plan')).toEqual([weekly]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => readStorage(page, 'hrt-events')).toEqual([]);
    await expect(take).toBeVisible();
});

test('an off-day dose planned for later is editable from Overview', async ({ page, context }) => {
    await page.clock.setFixedTime(now);
    const scheduled = {
        id: 'scheduled-off-day',
        route: 'injection',
        ester: 'EV',
        doseMG: 1,
        extras: {},
        timeH: Date.parse(`${today}T20:00:00Z`) / 3600000,
    };
    await seedStorage(
        context,
        baseStorage({ 'hrt-plan': JSON.stringify([weekly]), 'hrt-events': JSON.stringify([scheduled]) }),
    );
    await gotoApp(page);
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
    const planned = page.getByRole('button', { name: 'Planned today at 20:00 Edit dose', exact: true });
    await expect(planned).toBeVisible();
    await planned.click();
    await expect(
        page.locator('[data-event-id="scheduled-off-day"]').getByRole('button', { name: 'Save', exact: true }),
    ).toBeVisible();
});

test('a later History entry has its own edit action and does not inherit the quick dose Undo', async ({
    page,
    context,
}) => {
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([weekly]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await confirmDialog(page, 'Log a dose');
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeVisible();

    await page.clock.setFixedTime(`${today}T16:00:00Z`);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    const form = page.locator('.disclosure[data-open="true"] form');
    await form.getByRole('button', { name: /^Route / }).click();
    await form.getByRole('option', { name: 'Injection', exact: true }).click();
    await form.getByLabel('Dose (mg)', { exact: true }).fill('1.25');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    const records = () => readStorage<{ id: string; ester: string; doseMG: number }[]>(page, 'hrt-events');
    await expect
        .poll(records)
        .toEqual([
            expect.objectContaining({ ester: 'EV', doseMG: 1 }),
            expect.objectContaining({ ester: 'EV', doseMG: 1.25 }),
        ]);
    const manualDose = (await records())![1];

    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(undo).toHaveCount(0);
    await page.getByRole('button', { name: /Logged today.*Edit dose/i }).click();
    await expect(
        page.locator(`[data-event-id="${manualDose.id}"]`).getByRole('button', { name: 'Save', exact: true }),
    ).toBeVisible();
});

test('a future dose entered near a slot opens for editing from that slot', async ({ page, context }) => {
    await page.clock.setFixedTime(now);
    const scheduled = {
        id: 'scheduled-dose',
        route: 'oral',
        ester: 'E2',
        doseMG: 1,
        extras: {},
        timeH: Date.parse(`${today}T20:00:00Z`) / 3600000,
    };
    const item = {
        id: 'twice-daily',
        route: scheduled.route,
        ester: scheduled.ester,
        doseMG: 1,
        extras: {},
        everyDays: 1,
        timesPerDay: 2,
        schedule: [
            { effectiveOn: today, firstDay: today, everyDays: 1, timesPerDay: 2, clockTimes: ['08:00', '19:30'] },
        ],
    };
    await seedStorage(
        context,
        baseStorage({ 'hrt-plan': JSON.stringify([item]), 'hrt-events': JSON.stringify([scheduled]) }),
    );
    await gotoApp(page);
    const tonight = page.getByRole('listitem').filter({ has: page.getByText('19:30', { exact: true }) });
    await expect(tonight.getByRole('button', { name: 'Took it', exact: true })).toHaveCount(0);
    await expect(tonight.getByRole('button', { name: 'Skip', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Took it', exact: true })).toHaveCount(1);
    await tonight.getByRole('button', { name: /Planned.*Edit dose/ }).click();
    await expect(
        page.locator('[data-event-id="scheduled-dose"]').getByRole('button', { name: 'Save', exact: true }),
    ).toBeVisible();
});

test('the add wizard updates its date validation after local midnight', async ({ page, context }) => {
    await page.clock.install({ time: `${today}T23:58:00Z` });
    await seedStorage(context, baseStorage());
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await page.getByRole('button', { name: 'Injection', exact: true }).click();
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await next.click();
    await next.click();
    await next.click();
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    await page.getByRole('switch', { name: 'Set dose times' }).click();
    await page.getByLabel('Dose 1 time', { exact: true }).fill('08:00');
    const firstDay = page.getByLabel('First scheduled date', { exact: true });
    const add = page.getByRole('button', { name: 'Add', exact: true });
    await firstDay.fill('2026-03-02');
    await firstDay.fill(today);
    await expect(add).toBeEnabled();
    await page.clock.fastForward(3 * 60_000);
    await expect(firstDay).toHaveAttribute('min', tomorrow);
    await expect(firstDay).toHaveAccessibleDescription('Choose a valid first scheduled date.');
    await expect(add).toBeDisabled();
    await firstDay.fill('2026-03-05');
    await add.click();
    await expect
        .poll(() => readStorage(page, 'hrt-plan'))
        .toEqual([
            expect.objectContaining({
                schedule: [expect.objectContaining({ effectiveOn: tomorrow, firstDay: '2026-03-05' })],
            }),
        ]);
});

test('keeps the application site visible for a gel schedule starting tomorrow', async ({ page, context }) => {
    await page.clock.setFixedTime(now);
    const gel = {
        ...weekly,
        id: 'gel',
        route: 'gel',
        ester: 'E2',
        extras: { gelSite: 1 },
        everyDays: 1,
        schedule: [{ effectiveOn: tomorrow, firstDay: tomorrow, everyDays: 1, timesPerDay: 1, clockTimes: ['08:00'] }],
    };
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([gel]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await expect(page.getByRole('button', { name: /gel.*Thigh.*From tomorrow.*08:00/i })).toBeVisible();
});

test('changing a timed cadence asks for a first scheduled date and labels the pending plan', async ({
    page,
    context,
}) => {
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([weekly]) }));
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).click();
    await page.getByRole('button', { name: /Weekly.*08:00/i, expanded: false }).click();
    await page.getByRole('button', { name: /How often/ }).click();
    await page.getByRole('option', { name: 'Every 2 weeks', exact: true }).click();
    const firstDay = page.getByLabel('First scheduled date', { exact: true });
    await expect(firstDay).toHaveValue(tomorrow);
    await firstDay.fill('');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    await expect(page.getByText('Choose a valid first scheduled date.')).toBeVisible();
    await expect(firstDay).toHaveAttribute('aria-invalid', 'true');
    await expect(firstDay).toHaveAccessibleDescription('Choose a valid first scheduled date.');
    await firstDay.fill('2026-03-10');
    await save.click();
    await expect(
        page.getByRole('button', { name: /Weekly.*08:00.*From tomorrow.*Every 2 weeks.*08:00/i, expanded: false }),
    ).toBeVisible();
    await expect
        .poll(() => readStorage(page, 'hrt-plan'))
        .toEqual([
            expect.objectContaining({
                schedule: [
                    weekly.schedule[0],
                    expect.objectContaining({ effectiveOn: tomorrow, firstDay: '2026-03-10' }),
                ],
            }),
        ]);
});
