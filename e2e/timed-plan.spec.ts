import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { baseStorage, dismissAlert, gotoApp, readStorage, seedStorage } from './helpers';

test.use({ timezoneId: 'UTC', viewport: { width: 412, height: 900 }, hasTouch: true });

const today = '2026-03-03';
const tomorrow = '2026-03-04';
const now = `${today}T15:00:00.000Z`;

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
    await page.getByRole('button', { name: /2 times a day/i }).click();
    await page.getByRole('switch', { name: 'Set dose times' }).click();
    const firstTime = page.getByLabel('Dose 1 time', { exact: true });
    const secondTime = page.getByLabel('Dose 2 time', { exact: true });
    const add = page.getByRole('button', { name: 'Add', exact: true });
    await firstTime.fill('07:15');
    await secondTime.fill('07:15');
    await expect(add).toBeDisabled();
    await expect(page.getByText('Choose a different time for each dose.')).toBeVisible();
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
    await expect(page.getByRole('button', { name: /08:00.*20:00/, expanded: false })).toBeVisible();
    await back();
    await expect(rowAt('07:15')).toContainText('Logged');
    await expect(rowAt('19:30')).toContainText('Skipped');
    await page.clock.setFixedTime(`${tomorrow}T06:00:00.000Z`);
    await gotoApp(page);
    await expect(rowAt('08:00').getByRole('button', { name: 'Took it' })).toBeVisible();
    await expect(rowAt('20:00').getByRole('button', { name: 'Skip' })).toBeVisible();
    await expect(rowAt('07:15')).toHaveCount(0);
});
