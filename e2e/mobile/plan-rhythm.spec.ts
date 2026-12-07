import { expect, test } from '@playwright/test';
import { sublingualThetaFromHold } from '../../src/domain/engine';
import { baseStorage, gotoApp, seedStorage } from '../helpers';

test('the mobile plan editor saves half-day rhythms and custom sublingual hold times', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(
        context,
        baseStorage({
            'hrt-plan': JSON.stringify([
                {
                    id: 'miao-plan-sample',
                    route: 'sublingual',
                    ester: 'E2',
                    doseMG: 1.5,
                    everyDays: 1.5,
                    timesPerDay: 1,
                    extras: { sublingualTheta: sublingualThetaFromHold(8) },
                },
            ]),
        }),
    );
    await gotoApp(page);
    await page.getByRole('button', { name: 'Medication plan', exact: true }).first().click();
    await page
        .getByRole('button', { name: /Sublingual estradiol/ })
        .first()
        .click();
    const cadence = page.getByRole('spinbutton', { name: 'Days between doses', exact: true });
    await expect(cadence).toHaveValue('1.5');
    await cadence.fill('2,5');
    const hold = page.getByRole('spinbutton', { name: 'Hold time (min)', exact: true });
    await hold.fill('8,5');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hrt-plan') ?? '[]')))
        .toMatchObject([
            {
                id: 'miao-plan-sample',
                everyDays: 2.5,
                extras: { sublingualTheta: sublingualThetaFromHold(8.5) },
            },
        ]);
});
