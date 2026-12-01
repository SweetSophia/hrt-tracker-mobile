import { expect, test, type Page } from '@playwright/test';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { baseStorage, confirmDialog, readStorage, seedStorage, type DoseEventFixture } from '../helpers';

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, timezoneId: 'UTC' });

const day = '2026-03-04';
const now = Date.parse(`${day}T12:15:40Z`);
const cpa = {
    id: 'daily-cpa',
    route: 'oral',
    ester: 'CPA',
    doseMG: 25,
    extras: {},
    everyDays: 1,
    timesPerDay: 1,
};
const doseRecords = async (page: Page) => (await readStorage<DoseEventFixture[]>(page, 'hrt-events')) ?? [];

test('edits one daily dose before saving and keeps the usual amount for Done', async ({ context, page }, info) => {
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([cpa]) }));
    await page.goto('/');

    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    const done = page.getByRole('button', { name: 'Took it', exact: true });
    await expect(edit).toBeVisible();
    await expect(edit).toHaveAccessibleDescription(/cyproterone/i);
    const editBounds = (await edit.boundingBox())!;
    const doneBounds = (await done.boundingBox())!;
    expect(editBounds.x + editBounds.width).toBeLessThanOrEqual(doneBounds.x);
    expect(editBounds.y).toBeCloseTo(doneBounds.y);
    for (const { width, height } of [editBounds, doneBounds])
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(48);

    const editor = page.getByRole('form', { name: 'Edit dose' });
    const amount = editor.getByRole('textbox', { name: 'Dose (mg)', exact: true });
    const save = editor.getByRole('button', { name: 'Log a dose', exact: true });

    await edit.tap();
    await expect(amount).toHaveValue('25');
    await expect(amount).toBeFocused();
    expect(await doseRecords(page)).toEqual([]);
    await page.screenshot({ path: info.outputPath('overview-dose-editor.png'), animations: 'disabled' });
    await amount.fill('-1');
    await expect(save).toBeDisabled();
    await amount.fill('10001');
    await expect(save).toBeDisabled();
    await expect(amount).toHaveAccessibleDescription(/10000 mg/);
    await amount.fill('12.5');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(editor).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect(await doseRecords(page)).toEqual([]);

    await edit.tap();
    await expect(amount).toHaveValue('25');
    await amount.fill('12.5');
    await save.tap();
    await expect(editor).toHaveCount(0);
    await expect
        .poll(() => doseRecords(page))
        .toEqual([expect.objectContaining({ route: 'oral', ester: 'CPA', doseMG: 12.5, timeH: now / 3_600_000 })]);
    await expect(edit).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Cyproterone acetate.*Edit dose/ })).toBeFocused();
    expect(await readStorage(page, 'hrt-plan')).toEqual([cpa]);

    await page.clock.setFixedTime(now + 24 * 3_600_000);
    await page.reload();
    await done.tap();
    await expect.poll(async () => (await doseRecords(page)).map(record => record.doseMG)).toEqual([12.5, 25]);
});

test('saves an adjusted patch rate against the timed slot and undoes the replacement together', async ({
    context,
    page,
}) => {
    const previous: DoseEventFixture = {
        id: 'existing-patch',
        route: 'patchApply',
        ester: 'E2',
        doseMG: 0,
        extras: { releaseRateUGPerDay: 100 },
        timeH: now / 3_600_000 - 72,
    };
    const plan = {
        id: 'patch-rotation',
        route: previous.route,
        ester: previous.ester,
        doseMG: 0,
        extras: { releaseRateUGPerDay: 100, patchWearH: 96 },
        everyDays: 3,
        timesPerDay: 1,
        replacePreviousPatch: true,
        schedule: [{ effectiveOn: day, firstDay: day, everyDays: 3, timesPerDay: 1, clockTimes: ['16:00'] }],
    };
    await page.clock.setFixedTime(now);
    await seedStorage(
        context,
        baseStorage({ 'hrt-plan': JSON.stringify([plan]), 'hrt-events': JSON.stringify([previous]) }),
    );
    await page.goto('/');

    const slot = page.getByRole('listitem').filter({ hasText: '16:00' });
    const editor = page.getByRole('form', { name: 'Edit dose' });
    await slot.getByRole('button', { name: 'Edit', exact: true }).tap();
    await expect(editor).toHaveCount(0);
    await confirmDialog(page, 'Edit');
    expect(await doseRecords(page)).toEqual([previous]);
    const rate = editor.getByRole('textbox', { name: 'Rate (µg/day)', exact: true });
    await expect(rate).toHaveValue('100');
    await rate.fill('75');
    await editor.getByRole('button', { name: 'Log a dose', exact: true }).tap();

    await expect(slot).toContainText('Logged');
    await expect.poll(() => doseRecords(page)).toHaveLength(3);
    const records = await doseRecords(page);
    const applied = records.find(event => event.route === 'patchApply' && event.id !== previous.id)!;
    expect(applied).toMatchObject({ doseMG: 0, extras: { releaseRateUGPerDay: 75, patchWearH: 96 } });
    expect(records).toContainEqual(
        expect.objectContaining({ route: 'patchRemove', patchApplicationId: previous.id, timeH: applied.timeH }),
    );
    expect(await readStorage(page, 'hrt-plan')).toEqual([
        { ...plan, outcomes: [{ slot: `${day}T16:00`, eventId: applied.id }] },
    ]);

    await slot.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect.poll(() => doseRecords(page)).toEqual([previous]);
    await expect(slot.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});

const twiceDaily = {
    ...cpa,
    timesPerDay: 2,
    schedule: [{ effectiveOn: day, firstDay: day, everyDays: 1, timesPerDay: 2, clockTimes: ['08:00', '16:00'] }],
};

test('keeps the timed editor inside its slot and discards an expired confirmation', async ({ context, page }) => {
    await page.clock.install({ time: now });
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([twiceDaily]) }));
    await page.goto('/');

    const first = page.getByRole('listitem').filter({ hasText: '08:00' });
    const later = page.getByRole('listitem').filter({ hasText: '16:00' });
    const edit = (row: typeof first) => row.getByRole('button', { name: 'Edit', exact: true });
    const form = page.getByRole('form', { name: 'Edit dose' });
    await edit(later).tap();
    await later.getByRole('button', { name: 'Skip', exact: true }).tap();
    await expect(later).toContainText('Skipped');
    await confirmDialog(page, 'Edit');
    await expect(form).toHaveCount(0);
    expect(await doseRecords(page)).toEqual([]);

    await edit(first).tap();
    await expect(first.getByRole('form', { name: 'Edit dose' })).toBeVisible();
    await expect(form).toHaveAccessibleDescription(/Cyproterone acetate.*08:00/);
    await page.clock.fastForward(24 * 3600000);
    await expect(form).toHaveCount(0);
    await expect(edit(first)).toBeEnabled();
    expect(await doseRecords(page)).toEqual([]);
});

test('keeps a failed draft when Edit is pressed during its pending write', async ({ context, page }) => {
    const another = { ...cpa, id: 'daily-e2', ester: 'E2', doseMG: 2 };
    await page.clock.setFixedTime(now);
    await seedStorage(context, baseStorage({ 'hrt-plan': JSON.stringify([cpa, another]) }));
    await page.goto('/');

    const editButtons = page.getByRole('button', { name: 'Edit', exact: true });
    await editButtons.first().tap();
    const editor = page.getByRole('form', { name: 'Edit dose' });
    const dose = editor.getByRole('textbox');
    await dose.fill('12.5');
    const unlock = await page.evaluateHandle(async lock => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'hrt-events') {
                Storage.prototype.setItem = original;
                throw new DOMException('Synthetic dose write failure', 'AbortError');
            }
            original.call(this, key, value);
        };
        let release!: () => void;
        const hold = new Promise<void>(resolve => (release = resolve));
        await new Promise<void>(resolve => {
            void navigator.locks.request(lock, async () => {
                resolve();
                await hold;
            });
        });
        return release;
    }, WEB_STORE_LOCK);
    try {
        await editor.getByRole('button', { name: 'Log a dose', exact: true }).tap();
        await expect(editor).toHaveAttribute('aria-busy', 'true');
        await expect(editButtons.first()).toBeDisabled();
        await expect(editButtons.last()).toBeDisabled();
    } finally {
        await unlock.evaluate(release => release());
        await unlock.dispose();
    }
    await expect(editor.getByRole('alert')).toContainText('Changes could not be saved');
    await expect(dose).toHaveValue('12.5');
    expect(await doseRecords(page)).toEqual([]);
});
