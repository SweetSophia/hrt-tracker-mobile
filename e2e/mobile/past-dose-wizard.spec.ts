import { expect, test, type Locator, type Page } from '@playwright/test';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { baseStorage, seedStorage, type DoseEventFixture } from '../helpers';

test.use({ viewport: { width: 360, height: 760 }, timezoneId: 'UTC' });

const hour = (utc: string) => Date.parse(utc) / 3_600_000;
const doseLog = (page: Page): Promise<(DoseEventFixture & { reconstructedBatchId?: string })[]> =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]'));

async function openWizard(page: Page) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    await page.getByRole('button', { name: 'Add past doses', exact: true }).click();
    return page.getByRole('dialog', { name: 'Add past doses', exact: true });
}

async function selectRoute(wizard: Locator, route: string) {
    await wizard.getByRole('button', { name: /^Route / }).click();
    await wizard.getByRole('option', { name: route, exact: true }).click();
}

async function enterOralSchedule(wizard: Locator, amount = '1') {
    await selectRoute(wizard, 'Oral');
    await wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill(amount);
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
}

async function enterPatchSchedule(wizard: Locator) {
    await selectRoute(wizard, 'Patch apply');
    await wizard.getByRole('textbox', { name: 'Rate (µg/day)' }).fill('50');
    await wizard.getByRole('textbox', { name: 'Wear duration (days)' }).fill('3');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
}

function occurrence(wizard: Locator, slot: string) {
    return wizard.getByTestId('past-dose-row').and(wizard.locator(`[data-slot="${slot}"]`));
}

async function setReviewedRemoval(wizard: Locator, slot: string, day: string) {
    await occurrence(wizard, slot).getByTestId('past-dose-set-removal').click();
    const picker = wizard.getByTestId('past-dose-removal-picker');
    await picker.getByRole('button', { name: day, exact: true }).click();
    await picker.getByTestId('past-dose-apply-removal').click();
}

async function setPeriod(wizard: Locator, first: string, last: string, time: string) {
    await wizard.getByTestId('past-dose-start').fill(first);
    await wizard.getByTestId('past-dose-end').fill(last);
    await wizard.getByTestId('past-dose-time').fill(time);
}

test('Quick Log returns to the original draft and focus after dismissing the wizard', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const amount = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('2.25');
    const launch = form.getByRole('button', { name: 'Add past doses', exact: true });
    await launch.click();
    await expect(page.getByRole('dialog', { name: 'Add past doses', exact: true })).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(amount).toHaveValue('2.25');
    await expect(launch).toBeFocused();
});

test('Quick Log locks the past-dose launcher during a pending dose write', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add dose', exact: true });
    await selectRoute(form, 'Oral');
    await form.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('1.25');
    const unlock = await page.evaluateHandle(async lock => {
        let release!: () => void;
        const held = new Promise<void>(resolve => {
            release = resolve;
        });
        await new Promise<void>(ready => {
            void navigator.locks.request(lock, async () => {
                ready();
                await held;
            });
        });
        return release;
    }, WEB_STORE_LOCK);
    try {
        await form.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(form.getByRole('button', { name: 'Cancel', exact: true }).first()).toBeDisabled();
        await expect(form.getByRole('button', { name: 'Add past doses', exact: true })).toBeDisabled();
        expect(await doseLog(page)).toEqual([]);
    } finally {
        await unlock.evaluate(release => release());
    }
    await expect(form).toHaveCount(0);
    expect(await doseLog(page)).toMatchObject([{ doseMG: 1.25 }]);
});

test('History opens the same wizard and restores the add-dose form on cancel', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
    const batch = main.getByRole('switch', { name: 'Batch add' });
    await batch.click();
    const amount = main.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    await amount.fill('1.75');
    const launch = main.getByRole('button', { name: 'Add past doses', exact: true });
    await launch.click();
    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    await expect(wizard).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(wizard).toHaveCount(0);
    await expect(amount).toHaveValue('1.75');
    await expect(batch).toBeChecked();
    await expect(launch).toBeFocused();
});

test('History disarms Batch add after viewing saved past doses', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const main = page.getByRole('main');
    const add = main.getByRole('button', { name: 'Add dose', exact: true }).first();
    await add.click();
    const batch = main.getByRole('switch', { name: 'Batch add' });
    await batch.click();
    await expect(batch).toBeChecked();
    const interval = main.getByRole('spinbutton', { name: 'Interval (days)', exact: true });
    const count = main.getByRole('spinbutton', { name: 'Count', exact: true });
    await interval.fill('2');
    await count.fill('5');

    await main.getByRole('button', { name: 'Add past doses', exact: true }).click();
    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-save').click();
    await wizard.getByTestId('past-dose-view-history').click();
    await expect(wizard).toHaveCount(0);

    await add.click();
    await expect(batch).not.toBeChecked();
    await batch.click();
    await expect(interval).toHaveValue('2');
    await expect(count).toHaveValue('5');
});

for (const leaveHistory of [false, true]) {
    test(`View History from global Quick Log ${leaveHistory ? 'leaves an unmounted inline editor closed' : 'preserves the open inline draft'}`, async ({
        context,
        page,
    }) => {
        await seedStorage(context, baseStorage());
        await page.goto('/');
        await page.getByRole('button', { name: 'History', exact: true }).click();
        const main = page.getByRole('main');
        await main.getByRole('button', { name: 'Add dose', exact: true }).first().click();
        const amount = main.getByRole('textbox', { name: 'Dose (mg)', exact: true });
        await amount.fill('2.25');
        if (leaveHistory) {
            await page.getByRole('button', { name: 'Overview', exact: true }).click();
            await expect(amount).toHaveCount(0);
        }

        await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
        await page
            .getByRole('dialog', { name: 'Add dose', exact: true })
            .getByRole('button', { name: 'Add past doses', exact: true })
            .click();
        const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
        await enterOralSchedule(wizard);
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-review').click();
        await wizard.getByTestId('past-dose-save').click();
        await wizard.getByTestId('past-dose-view-history').click();

        await expect(wizard).toHaveCount(0);
        await expect(main.getByText('Reconstructed', { exact: true })).toBeVisible();
        if (leaveHistory) {
            const addDose = main.getByRole('button', { name: 'Add dose', exact: true }).first();
            await expect(addDose).toHaveAttribute('aria-expanded', 'false');
        } else {
            await expect(amount).toHaveValue('2.25');
        }
        expect(await doseLog(page)).toMatchObject([{ doseMG: 1, timeH: hour('2024-06-01T08:00:00Z') }]);
    });
}

test('the first-run notice can be deferred and appears once', async ({ context, page }) => {
    await seedStorage(context, baseStorage({ 'app-onboarded': 'false' }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(page.getByText('Already have a medication history?', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Later', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'History', exact: true })).toBeVisible();
    await expect(page.getByText('Already have a medication history?', { exact: true })).toHaveCount(0);
});

test('browser Back exits the legacy overlay entry when the standalone wizard closes', async ({ context, page }) => {
    await seedStorage(context, baseStorage({ 'app-onboarded': 'false' }));
    await page.clock.install();
    await page.addInitScript(() => {
        const base = { hrtNav: 1, view: 'home', depth: 0 };
        history.replaceState(base, '');
        history.pushState({ ...base, depth: 1, overlay: 'quick-log' }, '');
        // Simulate the app's initial cleanup of a restored overlay entry failing to land.
        const go = history.go.bind(history);
        history.go = delta => {
            history.go = go;
            if (delta !== -1) go(delta);
        };
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.getByRole('button', { name: 'Add past doses', exact: true }).click();
    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    const route = wizard.getByRole('button', { name: /^Route / });
    await route.click();
    await expect(route).toHaveAttribute('aria-expanded', 'true');
    await page.clock.fastForward(1_001);

    await page.goBack();
    await expect(route).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => history.state)).toMatchObject({ depth: 1, overlay: 'quick-log' });

    await page.goBack();
    await expect(wizard).toHaveCount(0);
    expect(await page.evaluate(() => history.state)).toMatchObject({ view: 'home', depth: 0 });
});

test('reviewing a choice keeps a future dose skipped until a new review', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2024-06-02T07:59:00Z'));
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-02', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    const ready = wizard.getByTestId('past-dose-count');
    const future = wizard.getByTestId('past-dose-count-future');
    await expect(ready).toHaveText('1');
    await expect(future).toHaveText('1');

    await page.clock.setFixedTime(new Date('2024-06-02T08:01:00Z'));
    await wizard.getByTestId('past-dose-occurrences').click();
    await wizard.getByTestId('past-dose-omit').click();
    await expect(ready).toHaveText('0');
    await expect(future).toHaveText('1');
    await expect(wizard.getByTestId('past-dose-save')).toBeDisabled();

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-review').click();
    await expect(ready).toHaveText('1');
    await expect(future).toHaveCount(0);
});

test('Back from a later medication step keeps the completed and in-progress periods', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-03', '08:00');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard, '2');
    await setPeriod(wizard, '2024-06-04', '2024-06-05', '09:00');

    await wizard.getByTestId('past-dose-back').click();
    await expect(wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true })).toHaveValue('2');
    await page.keyboard.press('Escape');
    const periods = wizard.getByTestId('past-dose-period');
    await expect(periods.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(wizard.getByTestId('past-dose-start')).toHaveValue('2024-06-01');

    await periods.nth(1).click();
    await expect(wizard.getByTestId('past-dose-start')).toHaveValue('2024-06-04');
    await expect(wizard.getByTestId('past-dose-end')).toHaveValue('2024-06-05');
    await expect(wizard.getByTestId('past-dose-time')).toHaveValue('09:00');

    await wizard.getByTestId('past-dose-add-period').click();
    await page.keyboard.press('Escape');
    await expect(periods).toHaveCount(2);
    await expect(periods.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('5');
});

test('preserves omissions and removals through edits to other periods', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterPatchSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-04', '08:00');
    await wizard.getByTestId('past-dose-interval').fill('3');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-07', '2024-06-07', '08:00');
    await wizard.getByTestId('past-dose-review').click();

    await wizard.getByTestId('past-dose-occurrences').click();
    await occurrence(wizard, '2024-06-04T08:00').getByTestId('past-dose-omit').click();
    await setReviewedRemoval(wizard, '2024-06-01T08:00', 'Sunday, June 2, 2024');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-time').fill('09:00');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count-omitted')).toHaveText('1');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-08', '2024-06-08', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count-omitted')).toHaveText('1');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-remove-period').click();
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count-omitted')).toHaveText('1');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');
    await wizard.getByTestId('past-dose-save').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    const [application, removal, oral] = await doseLog(page);
    expect([application, removal, oral]).toMatchObject([
        { route: 'patchApply', timeH: hour('2024-06-01T08:00:00Z') },
        { route: 'patchRemove', timeH: hour('2024-06-02T08:00:00Z'), patchApplicationId: application.id },
        { route: 'oral', timeH: hour('2024-06-07T09:00:00Z') },
    ]);
    expect(await doseLog(page)).toHaveLength(3);
});

test('a newly conflicting removal leaves other confirmed patch removals in place', async ({ context, page }) => {
    const recorded = {
        id: 'existing-removal',
        route: 'patchRemove',
        ester: 'E2',
        doseMG: 0,
        timeH: hour('2024-06-03T08:00:00Z'),
        extras: {},
    };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([recorded]) }));
    const wizard = await openWizard(page);
    await enterPatchSchedule(wizard);
    await setPeriod(wizard, '2024-06-02', '2024-06-05', '08:00');
    await wizard.getByTestId('past-dose-interval').fill('3');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterPatchSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    await setReviewedRemoval(wizard, '2024-06-02T08:00', 'Tuesday, June 4, 2024');
    await setReviewedRemoval(wizard, '2024-06-05T08:00', 'Thursday, June 6, 2024');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('2');

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-remove-period').click();
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');
    const discarded = wizard.getByTestId('past-dose-discarded-choices');
    await expect(discarded.getByRole('alert')).toHaveText(
        'Earlier choices for these doses were cleared. Review them again before saving.',
    );
    await expect(discarded.locator('time')).toHaveAttribute('datetime', '2024-06-02T08:00:00.000Z');
    await wizard.getByTestId('past-dose-occurrences').click();
    const unchanged = occurrence(wizard, '2024-06-05T08:00');
    await expect(unchanged.getByTestId('past-dose-known-removal')).toBeVisible();

    const changed = occurrence(wizard, '2024-06-02T08:00');
    const setRemoval = changed.getByTestId('past-dose-set-removal');
    const picker = wizard.getByTestId('past-dose-removal-picker');
    await setRemoval.click();
    await picker.getByTestId('past-dose-apply-removal').click();
    await expect(picker.getByRole('alert')).toContainText('Choose a removal time');
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(setRemoval).toBeFocused();
    await expect(discarded).toBeVisible();

    await setRemoval.click();
    await picker.getByRole('textbox', { name: 'Hour', exact: true }).fill('09');
    await picker.getByTestId('past-dose-apply-removal').click();
    await expect(changed.getByTestId('past-dose-known-removal')).toBeVisible();
    await expect(unchanged.getByTestId('past-dose-known-removal')).toBeVisible();
    await expect(discarded).toHaveCount(0);
});

test('a schedule edit preserves only occurrences that still match', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-03', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    await occurrence(wizard, '2024-06-01T08:00').getByTestId('past-dose-omit').click();
    await occurrence(wizard, '2024-06-02T08:00').getByTestId('past-dose-omit').click();

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-start').fill('2024-06-02');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    await expect(occurrence(wizard, '2024-06-02T08:00')).toHaveAttribute('data-status', 'omitted');
    const discarded = wizard.getByTestId('past-dose-discarded-choices');
    await expect(discarded).toContainText('Omit dose');
    await expect(discarded.locator('time')).toHaveAttribute('datetime', '2024-06-01T08:00:00.000Z');

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-time').fill('09:00');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('2');
    await expect(discarded.locator('time')).toHaveAttribute('datetime', '2024-06-02T08:00:00.000Z');
});

test('a changed dose amount drops the earlier omission at the same time', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    await wizard.getByTestId('past-dose-omit').click();
    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('2');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await wizard.getByTestId('past-dose-review').click();

    await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
    const discarded = wizard.getByTestId('past-dose-discarded-choices');
    await expect(discarded).toContainText('Omit dose');
    await expect(discarded).toContainText('1 mg');
    await expect(discarded.locator('time')).toHaveAttribute('datetime', '2024-06-01T08:00:00.000Z');
    await wizard.getByTestId('past-dose-save').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    expect(await doseLog(page)).toMatchObject([{ doseMG: 2 }]);
});

test.describe('device time zone changes', () => {
    test.use({ timezoneId: undefined });

    test('conflict inclusion survives a range extension and is cleared by a time-zone change', async ({
        context,
        page,
    }) => {
        const recorded = {
            id: 'existing',
            route: 'oral',
            ester: 'EV',
            doseMG: 2,
            timeH: hour('2024-06-01T08:00:00Z'),
            extras: {},
        };
        await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([recorded]) }));
        const session = await context.newCDPSession(page);
        await session.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
        const wizard = await openWizard(page);
        await enterOralSchedule(wizard);
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-review').click();
        await expect(wizard.getByTestId('past-dose-count-conflict')).toHaveText('1');
        await wizard.getByTestId('past-dose-occurrences').click();
        await wizard.getByTestId('past-dose-include').click();

        await wizard.getByTestId('past-dose-back').click();
        await wizard.getByTestId('past-dose-end').fill('2024-06-02');
        await wizard.getByTestId('past-dose-review').click();
        await expect(wizard.getByTestId('past-dose-count-included')).toHaveText('1');

        await session.send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
        await wizard.getByTestId('past-dose-save').click();
        await wizard.getByTestId('past-dose-refresh').click();
        await expect(wizard.getByTestId('past-dose-count-included')).toHaveCount(0);
        await expect(wizard.getByTestId('past-dose-count-conflict')).toHaveText('1');
        await expect(wizard.getByTestId('past-dose-discarded-choices')).toContainText('Include anyway');
        expect(await doseLog(page)).toMatchObject([recorded]);
    });
});

for (const resolution of ['reconfirm', 'omit the edited competitor'] as const) {
    test(`an edited overlap clears approval until the user can ${resolution}`, async ({ context, page }) => {
        await seedStorage(context, baseStorage());
        const wizard = await openWizard(page);
        await enterOralSchedule(wizard);
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-add-period').click();
        await enterOralSchedule(wizard, '2');
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-review').click();
        await wizard.getByTestId('past-dose-occurrences').click();
        await wizard.getByTestId('past-dose-include').click();
        await expect(wizard.getByTestId('past-dose-count-included')).toHaveText('1');

        await wizard.getByTestId('past-dose-back').click();
        await wizard.getByRole('button', { name: 'Period 1', exact: true }).click();
        await wizard.getByTestId('past-dose-back').click();
        await wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');
        await wizard.getByRole('button', { name: 'Next', exact: true }).click();
        await wizard.getByTestId('past-dose-review').click();

        await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
        const discarded = wizard.getByTestId('past-dose-discarded-choices');
        await expect(discarded).toContainText('Include anyway');
        await wizard.getByTestId('past-dose-occurrences').click();
        const rows = occurrence(wizard, '2024-06-01T08:00');
        const conflict = rows.filter({ hasText: '2 mg' });
        await expect(conflict).toHaveAttribute('data-status', 'conflict');
        if (resolution === 'reconfirm') {
            await conflict.getByTestId('past-dose-include').click();
            await expect(conflict).toHaveAttribute('data-status', 'included');
        } else {
            const competitor = rows.filter({ hasText: '3 mg' });
            await competitor.getByTestId('past-dose-omit').click();
            await expect(conflict).toHaveAttribute('data-status', 'ready');
            await expect(wizard.getByTestId('past-dose-count-included')).toHaveCount(0);
        }
        await expect(discarded).toHaveCount(0);
    });
}

for (const change of ['omit competitor', 'remove competitor', 'remove competitor and edit dose'] as const) {
    test(`a resolved overlap only discards approval for a changed dose: ${change}`, async ({ context, page }) => {
        await seedStorage(context, baseStorage());
        const wizard = await openWizard(page);
        await enterOralSchedule(wizard);
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-add-period').click();
        await enterOralSchedule(wizard, '2');
        await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
        await wizard.getByTestId('past-dose-review').click();
        await wizard.getByTestId('past-dose-occurrences').click();

        const rows = occurrence(wizard, '2024-06-01T08:00');
        const first = rows.filter({ hasText: '1 mg' });
        const second = rows.filter({ hasText: '2 mg' });
        await second.getByTestId('past-dose-include').click();
        await expect(second).toHaveAttribute('data-status', 'included');

        if (change === 'omit competitor') {
            await first.getByTestId('past-dose-omit').click();
        } else {
            await wizard.getByTestId('past-dose-back').click();
            await wizard.getByRole('button', { name: 'Period 1', exact: true }).click();
            await wizard.getByTestId('past-dose-remove-period').click();
            if (change === 'remove competitor and edit dose') {
                await wizard.getByTestId('past-dose-back').click();
                await wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('3');
                await wizard.getByRole('button', { name: 'Next', exact: true }).click();
            }
            await wizard.getByTestId('past-dose-review').click();
            await wizard.getByTestId('past-dose-occurrences').click();
        }

        const changedDose = change === 'remove competitor and edit dose';
        await expect(rows.filter({ hasText: changedDose ? '3 mg' : '2 mg' })).toHaveAttribute('data-status', 'ready');
        await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
        await expect(wizard.getByTestId('past-dose-save')).toBeEnabled();
        const discarded = wizard.getByTestId('past-dose-discarded-choices');
        if (changedDose) {
            await expect(discarded).toContainText('Include anyway');
            await expect(discarded).toContainText('2 mg');
        } else {
            await expect(discarded).toHaveCount(0);
        }

        if (change === 'omit competitor') {
            await first.getByTestId('past-dose-restore').click();
            await expect(second).toHaveAttribute('data-status', 'conflict');
            await expect(wizard.getByTestId('past-dose-count-included')).toHaveCount(0);
            await expect(discarded).toHaveCount(0);
        }
    });
}

test('Skip conflict remains an omission after the competing dose is omitted', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard, '2');
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    const rows = occurrence(wizard, '2024-06-01T08:00');
    const first = rows.filter({ hasText: '1 mg' });
    const conflicting = rows.filter({ hasText: '2 mg' });
    await conflicting.getByTestId('past-dose-include').click();
    await conflicting.getByTestId('past-dose-skip_conflict').click();
    await first.getByTestId('past-dose-omit').click();

    await expect(conflicting).toHaveAttribute('data-status', 'omitted');
    await expect(wizard.getByTestId('past-dose-save')).toBeDisabled();
    await conflicting.getByTestId('past-dose-restore').click();
    await expect(conflicting).toHaveAttribute('data-status', 'ready');
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
});

test('row choices require fresh approval when a recorded conflict moves between proposals', async ({
    context,
    page,
}) => {
    const recorded = [1, 2].map(day => ({
        id: `recorded-oral-${day}`,
        route: 'oral',
        ester: 'EV',
        doseMG: 3,
        timeH: hour(`2024-06-0${day}T10:00:00Z`),
        extras: {},
    }));
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify(recorded) }));
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-02', '08:00');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard, '2');
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();

    const rows = occurrence(wizard, '2024-06-01T08:00');
    const first = rows.filter({ hasText: '1 mg' });
    const second = rows.filter({ hasText: '2 mg' });
    const unrelated = occurrence(wizard, '2024-06-02T08:00');
    const discarded = wizard.getByTestId('past-dose-discarded-choices');
    const save = wizard.getByTestId('past-dose-save');
    await expect(first).toContainText('In History:');
    await expect(second).not.toContainText('In History:');
    await first.getByTestId('past-dose-include').click();
    await second.getByTestId('past-dose-include').click();
    await expect(first).toHaveAttribute('data-status', 'included');
    await expect(second).toHaveAttribute('data-status', 'included');

    await first.getByTestId('past-dose-skip_conflict').click();
    await expect(first).toHaveAttribute('data-status', 'omitted');
    await expect(second).toContainText('In History:');
    await expect(second).toHaveAttribute('data-status', 'conflict');
    await expect(save).toBeDisabled();
    await expect(discarded.getByRole('listitem')).toHaveCount(1);
    await expect(discarded.getByRole('listitem')).toContainText('2 mg');
    await expect(discarded).toContainText('Include anyway');
    expect(await doseLog(page)).toMatchObject(recorded);

    await second.getByTestId('past-dose-include').click();
    await unrelated.getByTestId('past-dose-include').click();
    await first.getByTestId('past-dose-restore').click();
    await expect(first).toContainText('In History:');
    await expect(second).not.toContainText('In History:');
    await expect(second).toHaveAttribute('data-status', 'conflict');
    await expect(unrelated).toHaveAttribute('data-status', 'included');
    await expect(discarded.getByRole('listitem')).toHaveCount(1);
    await expect(discarded.getByRole('listitem')).toContainText('2 mg');

    await second.getByTestId('past-dose-include').click();
    await expect(second).toHaveAttribute('data-status', 'included');
    await expect(unrelated).toHaveAttribute('data-status', 'included');
    await expect(discarded).toHaveCount(0);
    await save.click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    const added = (await doseLog(page)).filter(entry => entry.reconstructedBatchId);
    expect(added).toMatchObject([
        { doseMG: 2, timeH: hour('2024-06-01T08:00:00Z') },
        { doseMG: 1, timeH: hour('2024-06-02T08:00:00Z') },
    ]);
});

test('successive row actions keep each unreviewed discard until its row is acted on', async ({ context, page }) => {
    const recorded = [1, 2].map(day => ({
        id: `recorded-oral-${day}`,
        route: 'oral',
        ester: 'EV',
        doseMG: 3,
        timeH: hour(`2024-06-0${day}T10:00:00Z`),
        extras: {},
    }));
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify(recorded) }));
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-02', '08:00');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterOralSchedule(wizard, '2');
    await setPeriod(wizard, '2024-06-01', '2024-06-02', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();

    const dayOne = occurrence(wizard, '2024-06-01T08:00');
    const dayTwo = occurrence(wizard, '2024-06-02T08:00');
    const first = dayOne.filter({ hasText: '2 mg' });
    const second = dayTwo.filter({ hasText: '2 mg' });
    const discarded = wizard.getByTestId('past-dose-discarded-choices');
    const firstDiscard = discarded.locator('time[datetime="2024-06-01T08:00:00.000Z"]');
    const secondDiscard = discarded.locator('time[datetime="2024-06-02T08:00:00.000Z"]');
    await first.getByTestId('past-dose-include').click();
    await second.getByTestId('past-dose-include').click();
    await dayOne.filter({ hasText: '1 mg' }).getByTestId('past-dose-include').click();
    await dayTwo.filter({ hasText: '1 mg' }).getByTestId('past-dose-include').click();

    await dayOne.filter({ hasText: '1 mg' }).getByTestId('past-dose-skip_conflict').click();
    await expect(first).toHaveAttribute('data-status', 'conflict');
    await expect(firstDiscard).toBeVisible();
    await dayTwo.filter({ hasText: '1 mg' }).getByTestId('past-dose-skip_conflict').click();
    await expect(second).toHaveAttribute('data-status', 'conflict');
    await expect(secondDiscard).toBeVisible();
    await expect(firstDiscard).toBeVisible();

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-review').click();
    await expect(firstDiscard).toBeVisible();
    await expect(secondDiscard).toBeVisible();
    await wizard.getByTestId('past-dose-occurrences').click();

    await first.getByTestId('past-dose-include').click();
    await expect(firstDiscard).toHaveCount(0);
    await expect(secondDiscard).toBeVisible();

    await page.evaluate(() => localStorage.setItem('hrt-weight', '72'));
    await wizard.getByTestId('past-dose-save').click();
    await wizard.getByTestId('past-dose-refresh').click();
    await expect(firstDiscard).toBeVisible();
    await expect(secondDiscard).toBeVisible();
    await first.getByTestId('past-dose-include').click();
    await second.getByTestId('past-dose-include').click();
    await expect(discarded).toHaveCount(0);
});

test('row choices discard a removal linked to a patch whose conflict approval is cleared', async ({
    context,
    page,
}) => {
    const recorded = [
        { id: 'early-patch', time: '2024-06-01T07:00:00Z', rate: 100 },
        { id: 'late-patch', time: '2024-06-01T10:00:00Z', rate: 125 },
    ].map(({ id, time, rate }) => ({
        id,
        route: 'patchApply',
        ester: 'E2',
        doseMG: 0,
        timeH: hour(time),
        extras: { releaseRateUGPerDay: rate, patchWearH: 72 },
    }));
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify(recorded) }));
    const wizard = await openWizard(page);
    await enterPatchSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-05', '08:00');
    await wizard.getByTestId('past-dose-interval').fill('4');
    await wizard.getByTestId('past-dose-add-period').click();
    await enterPatchSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '09:00');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();

    const first = occurrence(wizard, '2024-06-01T08:00');
    const second = occurrence(wizard, '2024-06-01T09:00');
    const unrelated = occurrence(wizard, '2024-06-05T08:00');
    await expect(second.getByText(/^In History:/)).toContainText('125 µg/day');
    await first.getByTestId('past-dose-include').click();
    await second.getByTestId('past-dose-include').click();
    await setReviewedRemoval(wizard, '2024-06-01T09:00', 'Sunday, June 2, 2024');
    await setReviewedRemoval(wizard, '2024-06-05T08:00', 'Thursday, June 6, 2024');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('2');

    await first.getByTestId('past-dose-skip_conflict').click();
    await expect(second.getByText(/^In History:/)).toContainText('100 µg/day');
    await expect(wizard.getByTestId('past-dose-count-removals')).toHaveText('1');
    await expect(second).toHaveAttribute('data-status', 'conflict');
    await expect(unrelated.getByTestId('past-dose-known-removal')).toBeVisible();
    const discarded = wizard.getByTestId('past-dose-discarded-choices').getByRole('listitem');
    await expect(discarded).toHaveCount(1);
    await expect(discarded).toContainText('Include anyway');
    await expect(discarded).toContainText('Jun 2, 2024');

    await second.getByTestId('past-dose-include').click();
    await expect(second.getByTestId('past-dose-known-removal')).toHaveCount(0);
    await expect(discarded).toContainText('Jun 2, 2024');
    await expect(discarded).not.toContainText('Include anyway');
    await wizard.getByTestId('past-dose-save').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    const added = (await doseLog(page)).filter(entry => entry.reconstructedBatchId);
    expect(added).toMatchObject([
        { route: 'patchApply', timeH: hour('2024-06-01T09:00:00Z') },
        { route: 'patchApply', timeH: hour('2024-06-05T08:00:00Z') },
        { route: 'patchRemove', timeH: hour('2024-06-06T08:00:00Z'), patchApplicationId: added[1]?.id },
    ]);
});

test('invalid schedule fields announce both their hint and error', async ({ context, page }) => {
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-02', '2024-06-01', '08:00');
    const review = wizard.getByTestId('past-dose-review');
    await review.click();
    for (const field of ['past-dose-start', 'past-dose-end']) {
        await expect(wizard.getByTestId(field)).toHaveAccessibleDescription(
            /Both dates are included\. Choose a first and last day in order/,
        );
    }

    await wizard.getByTestId('past-dose-end').fill('2024-06-02');
    const interval = wizard.getByTestId('past-dose-interval');
    await interval.fill('0');
    await review.click();
    await expect(interval).toHaveAccessibleDescription(
        /Use whole or half days.*Enter 1 to 3,650 days in half-day steps/,
    );
});

test('reviews a gel-to-patch switch, skips one dose, and undoes only the saved batch', async ({ context, page }) => {
    const recorded = {
        id: 'existing-gel',
        route: 'gel',
        ester: 'E2',
        timeH: hour('2024-06-01T08:00:00Z'),
        doseMG: 1,
        extras: { gelSite: 0 },
    };
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify([recorded]) }));
    const wizard = await openWizard(page);
    await selectRoute(wizard, 'Gel');
    await wizard.getByRole('textbox', { name: 'Estradiol applied (mg)' }).fill('1');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await setPeriod(wizard, '2024-06-01', '2024-06-03', '08:00');
    await wizard.getByTestId('past-dose-add-period').click();

    await selectRoute(wizard, 'Patch apply');
    await wizard.getByRole('textbox', { name: 'Rate (µg/day)' }).fill('50');
    await wizard.getByRole('textbox', { name: 'Wear duration (days)' }).fill('3');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await setPeriod(wizard, '2024-06-04', '2024-06-07', '21:00');
    await wizard.getByTestId('past-dose-interval').fill('3');
    await wizard.getByTestId('past-dose-review').click();

    await expect(wizard.getByTestId('past-dose-reviewed-period')).toHaveCount(2);
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('4');
    await expect(wizard.getByTestId('past-dose-count-duplicate')).toHaveText('1');
    await wizard.getByTestId('past-dose-occurrences').click();
    const held = wizard.getByTestId('past-dose-row').and(page.locator('[data-slot="2024-06-03T08:00"]'));
    await held.getByTestId('past-dose-omit').click();
    await expect(held).toHaveAttribute('data-status', 'omitted');
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('3');
    expect(await doseLog(page)).toMatchObject([recorded]);

    await wizard.getByTestId('past-dose-save').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    const [existing, gel, firstPatch, secondPatch] = await doseLog(page);
    expect(existing).toMatchObject(recorded);
    expect(gel).toMatchObject({ route: 'gel', timeH: hour('2024-06-02T08:00:00Z'), doseMG: 1 });
    expect(gel.reconstructedBatchId).toBeTruthy();
    expect([firstPatch, secondPatch]).toMatchObject(
        ['2024-06-04T21:00:00Z', '2024-06-07T21:00:00Z'].map(date => ({
            route: 'patchApply',
            timeH: hour(date),
            extras: { releaseRateUGPerDay: 50, patchWearH: 72 },
            reconstructedBatchId: gel.reconstructedBatchId,
        })),
    );

    await wizard.getByTestId('past-dose-undo').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses removed' })).toBeVisible();
    expect(await doseLog(page)).toMatchObject([recorded]);
});

test('reconstructed doses contextualize older labs and stay labelled after editing and reload', async ({
    context,
    page,
}) => {
    const lab = { id: 'older-lab', concValue: 117, unit: 'pg/mL', timeH: hour('2024-06-01T12:00:00Z') };
    await seedStorage(context, baseStorage({ 'hrt-lab-results': JSON.stringify([lab]) }));
    const wizard = await openWizard(page);
    await enterOralSchedule(wizard);
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await page.keyboard.press('Escape');
    await expect(wizard.getByTestId('past-dose-start')).toHaveValue('2024-06-01');
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-save').click();
    await wizard.getByTestId('past-dose-view-history').click();

    const [before] = await doseLog(page);
    const row = page.locator(`[data-event-id="${before.id}"]`);
    const summary = row.getByRole('button', { name: /Estradiol.*Reconstructed/ });
    await summary.click();
    await row.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('1.5');
    await row.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(summary).toHaveAttribute('aria-expanded', 'false');
    expect(await doseLog(page)).toMatchObject([
        { id: before.id, doseMG: 1.5, reconstructedBatchId: before.reconstructedBatchId },
    ]);

    await page.reload();
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    const labRow = page.getByRole('button', { name: /117 pg\/mL/ });
    await expect(labRow).toContainText('Raw model');
    await expect(labRow).toContainText(/reconstructed/i);
});

test('a narrow Simplified Chinese preview paginates several years of doses in the dialog fallback', async ({
    context,
    page,
}) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined });
    });
    await seedStorage(context, baseStorage({ 'hrt-lang': 'zh' }));
    await page.goto('/');
    await page.getByRole('button', { name: '快速记录用药', exact: true }).click();
    const launch = page.getByRole('button', { name: '补录历史用药', exact: true });
    await launch.click();
    const wizard = page.getByRole('dialog', { name: '补录历史用药', exact: true });
    await expect(wizard).toHaveAttribute('data-dialog-fallback', '');
    await wizard.getByRole('button', { name: /^给药途径 / }).click();
    await wizard.getByRole('option', { name: '凝胶', exact: true }).click();
    await wizard.getByRole('textbox', { name: '雌二醇用量 (mg)', exact: true }).fill('1');
    await wizard.getByRole('button', { name: '下一步', exact: true }).click();
    await setPeriod(wizard, '2022-01-01', '2024-12-31', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('1,096');
    await wizard.getByTestId('past-dose-occurrences').click();
    const rows = wizard.getByTestId('past-dose-row');
    await expect(rows).toHaveCount(20);
    await wizard.getByTestId('past-dose-next-page').click();
    await expect(rows).toHaveCount(20);
    await expect(rows.first()).toHaveAttribute('data-slot', '2022-01-21T08:00');
    expect(await wizard.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth)).toBeLessThanOrEqual(1);

    await page.keyboard.press('Escape');
    await expect(wizard.getByTestId('past-dose-start')).toHaveValue('2022-01-01');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(wizard).toHaveCount(0);
    await expect(launch).toBeFocused();
    expect(await doseLog(page)).toEqual([]);
});

test('patch removal stays bounded by the review time until a new review', async ({ context, page }) => {
    await page.clock.setFixedTime(new Date('2024-06-02T07:59:00Z'));
    await seedStorage(context, baseStorage());
    const wizard = await openWizard(page);
    await selectRoute(wizard, 'Patch apply');
    await wizard.getByRole('textbox', { name: 'Rate (µg/day)' }).fill('50');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await setPeriod(wizard, '2024-06-01', '2024-06-01', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    const save = wizard.getByTestId('past-dose-save');
    await expect(save).toBeDisabled();
    await expect(wizard.getByRole('alert')).toContainText('wear duration');

    await page.clock.setFixedTime(new Date('2024-06-02T08:00:00Z'));
    await wizard.getByTestId('past-dose-occurrences').click();
    await wizard.getByTestId('past-dose-set-removal').click();
    const picker = wizard.getByTestId('past-dose-removal-picker');
    await picker.getByRole('button', { name: 'Sunday, June 2, 2024', exact: true }).click();
    await picker.getByTestId('past-dose-apply-removal').click();
    await expect(picker.getByRole('alert')).toContainText('Choose a removal time');
    await expect(save).toBeDisabled();

    await wizard.getByTestId('past-dose-back').click();
    await wizard.getByTestId('past-dose-review').click();
    await wizard.getByTestId('past-dose-occurrences').click();
    await wizard.getByTestId('past-dose-set-removal').click();
    await picker.getByRole('button', { name: 'Sunday, June 2, 2024', exact: true }).click();
    await picker.getByTestId('past-dose-apply-removal').click();
    await expect(save).toBeEnabled();
    expect(await doseLog(page)).toEqual([]);
});

test('patch removal reassignment blocks saving until the patch is resolved in Review', async ({ context, page }) => {
    const recorded = [
        {
            id: 'logged-patch',
            route: 'patchApply',
            ester: 'E2',
            timeH: hour('2024-07-05T08:00:00Z'),
            doseMG: 0,
            extras: { releaseRateUGPerDay: 50 },
        },
        {
            id: 'logged-removal',
            route: 'patchRemove',
            ester: 'E2',
            timeH: hour('2024-07-08T08:00:00Z'),
            doseMG: 0,
            extras: {},
        },
    ];
    await seedStorage(context, baseStorage({ 'hrt-events': JSON.stringify(recorded) }));
    const wizard = await openWizard(page);
    await selectRoute(wizard, 'Patch apply');
    await wizard.getByRole('textbox', { name: 'Rate (µg/day)' }).fill('50');
    await wizard.getByRole('textbox', { name: 'Wear duration (days)' }).fill('3');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await setPeriod(wizard, '2024-07-04', '2024-07-04', '08:00');
    await wizard.getByTestId('past-dose-review').click();
    const save = wizard.getByTestId('past-dose-save');
    const warning = wizard.getByRole('alert');
    await expect(warning).toContainText('This batch would move a recorded removal to a different patch.');
    await expect(save).toBeDisabled();
    expect(await doseLog(page)).toEqual(recorded);

    await wizard.getByTestId('past-dose-occurrences').click();
    await wizard.getByTestId('past-dose-omit').click();
    await expect(warning).toHaveCount(0);
    await wizard.getByTestId('past-dose-restore').click();
    await expect(warning).toBeVisible();

    await wizard.getByTestId('past-dose-set-removal').click();
    const picker = wizard.getByTestId('past-dose-removal-picker');
    await picker.getByRole('button', { name: 'Saturday, July 6, 2024', exact: true }).click();
    await picker.getByTestId('past-dose-apply-removal').click();
    await expect(warning).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible();
    const log = await doseLog(page);
    expect(log).toHaveLength(4);
    expect(log).toEqual(expect.arrayContaining(recorded.map(record => expect.objectContaining(record))));
    const added = log.filter(entry => !recorded.some(record => record.id === entry.id));
    const application = added.find(entry => entry.route === 'patchApply');
    expect(application).toBeDefined();
    expect(added).toContainEqual(
        expect.objectContaining({ route: 'patchRemove', patchApplicationId: application?.id }),
    );
});
