import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { baseStorage, gotoApp, readStorage, seedStorage, type DoseEventFixture } from '../helpers';

const originalTimeH = Date.parse('2026-03-04T06:00:00Z') / 3600000;
const newTimeH = originalTimeH + 0.25;

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

async function openHistoryDose(page: Page, context: BrowserContext, record: DoseEventFixture) {
    const pellet = record.route === 'pellet';
    const eventsKey = pellet ? 'hrt-masc-events' : 'hrt-events';
    await page.clock.setFixedTime(new Date('2026-03-04T12:15:00Z'));
    await seedStorage(
        context,
        baseStorage({ 'hrt-mode': pellet ? 'transmasc' : 'transfem', [eventsKey]: JSON.stringify([record]) }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const row = page.locator('[data-event-id="' + record.id + '"]');
    const open = row.getByRole('button', { expanded: false });
    await open.click();
    return {
        open,
        form: row.locator('form'),
        stored: () => readStorage<DoseEventFixture[]>(page, eventsKey),
    };
}

test('editing an esterified gel uses the E2 equivalent for input and for the site absorption preview', async ({
    page,
    context,
}) => {
    const gel = {
        id: 'legacy-valerate-gel',
        route: 'gel',
        ester: 'EV',
        doseMG: 10,
        timeH: originalTimeH,
        extras: { gelSite: 0 },
    };
    const { open, form, stored } = await openHistoryDose(page, context, gel);
    const dose = form.getByRole('textbox', { name: 'E2 equivalent (mg)', exact: true });
    const save = form.getByRole('button', { name: 'Save', exact: true });

    await expect(dose).toHaveValue('7.64');
    await expect(form.getByText('Bioavailability: 5%, Absorbed ≈ 0.382 mg', { exact: true })).toBeVisible();
    await save.click();
    await expect(form).toHaveCount(0);
    expect(await stored()).toMatchObject([gel]);

    await open.click();
    await dose.fill('3.82');
    await expect(form.getByText('Bioavailability: 5%, Absorbed ≈ 0.191 mg', { exact: true })).toBeVisible();
    await save.click();
    await expect.poll(stored).toMatchObject([{ ...gel, doseMG: 5 }]);
});

for (const [label, route] of [
    ['Nasal spray', 'nasal'],
    ['Pellet', 'pellet'],
]) {
    test(`switching testosterone gel to ${label} keeps the entered dose`, async ({ page, context }) => {
        await seedStorage(context, baseStorage({ 'hrt-mode': 'transmasc' }));
        await gotoApp(page);
        await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Add dose', exact: true });
        const routePicker = dialog.getByRole('button', { name: /^Route / });
        await routePicker.click();
        await dialog.getByRole('option', { name: 'Gel', exact: true }).click();
        await routePicker.click();
        await dialog.getByRole('textbox', { name: 'Equivalent T dose (mg)', exact: true }).fill('1.23456');
        await routePicker.click();
        await dialog.getByRole('option', { name: label, exact: true }).click();
        await routePicker.click();
        const displayedDose = await dialog.getByRole('textbox', { name: 'Dose (mg)', exact: true }).inputValue();
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        expect(await readStorage<DoseEventFixture[]>(page, 'hrt-masc-events')).toMatchObject([
            { route, ester: 'T', doseMG: 1.23456 },
        ]);
        expect(displayedDose).toBe('1.23456');
    });
}

for (const doseMG of [0, 75.000001]) {
    test(
        'a ' + doseMG + ' mg rate-backed pellet keeps its mass and rate on a time-only edit',
        async ({ page, context }) => {
            const pellet = {
                id: 'legacy-pellet',
                route: 'pellet',
                ester: 'T',
                doseMG,
                timeH: originalTimeH,
                extras: { releaseRateUGPerDay: 500, patchWearH: 2400 },
            };
            const { open, form, stored } = await openHistoryDose(page, context, pellet);
            const rate = form.getByRole('tab', { name: 'Rate (µg/day)', exact: true });
            const mass = form.getByRole('tab', { name: 'Total dose (mg)', exact: true });
            const dose = form.getByRole('textbox', { name: 'Dose (mg)', exact: true });
            const save = form.getByRole('button', { name: 'Save', exact: true });

            await expect(rate).toHaveAttribute('aria-selected', 'true');
            await expect(form.getByText('500 µg/day', { exact: true })).toBeVisible();
            await expect(dose).toHaveCount(0);
            await form.getByRole('button', { name: /^Time / }).click();
            await form.getByRole('textbox', { name: 'Min', exact: true }).fill('15');
            await save.click();
            await expect(form).toHaveCount(0);
            expect(await stored()).toMatchObject([{ ...pellet, timeH: newTimeH }]);

            await open.click();
            await expect(dose).toHaveCount(0);
            await mass.click();
            await expect(mass).toHaveAttribute('aria-selected', 'true');
            await expect(dose).toHaveValue(String(doseMG));
            await dose.fill('100');
            await save.click();
            await expect(form).toHaveCount(0);
            const [updated] = (await stored())!;
            expect(updated).toMatchObject({ ...pellet, doseMG: 100, timeH: newTimeH, extras: { patchWearH: 2400 } });
            expect(updated.extras).toEqual({ patchWearH: 2400 });
        },
    );
}
