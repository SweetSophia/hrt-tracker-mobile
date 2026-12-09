import { expect, test, type Locator } from '@playwright/test';
import { baseStorage, seedStorage } from '../helpers';

test.use({ viewport: { width: 320, height: 700 }, timezoneId: 'UTC' });

test.beforeEach(async ({ page, context }) => {
    await page.clock.setFixedTime(new Date('2026-09-17T19:58:00Z'));
    await seedStorage(context, baseStorage());
    await page.goto('/');
});

async function expectDigitsToFit(field: Locator) {
    const { visible, content } = await field.evaluate(input => ({
        visible: input.clientWidth,
        content: input.scrollWidth,
    }));
    expect(visible).toBeGreaterThanOrEqual(content);
}

test('all date and time digits fit when Quick Log edits a past date on a narrow phone', async ({ page }) => {
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const time = sheet.getByRole('button', { name: /^Time\b/ });
    await time.click();

    const year = sheet.getByRole('textbox', { name: 'Year', exact: true });
    await year.fill('2024');
    await year.press('Tab');
    await expect(year).toHaveValue('2024');
    await expect(time).toContainText('2024');
    await expectDigitsToFit(year);
    await expectDigitsToFit(sheet.getByRole('textbox', { name: 'Hour', exact: true }));
    await expectDigitsToFit(sheet.getByRole('textbox', { name: 'Min', exact: true }));
});

test('the lab date picker keeps the year and month controls usable with enlarged text', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addStyleTag({ content: 'html { font-size: 24px !important; }' });
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    await page.getByRole('button', { name: 'Add lab result', exact: true }).first().click();
    const date = page.getByRole('button', { name: /^Blood drawn\b/ });
    await date.click();

    const year = page.getByRole('textbox', { name: 'Year', exact: true });
    // Override the phone input font rule as well as scaling the layout.
    await year.evaluate(input => input.style.setProperty('font-size', '24px', 'important'));
    await year.fill('2024');
    await year.press('Tab');
    await expect(year).toHaveValue('2024');
    await expect(year).toHaveCSS('padding-inline-start', '12px');
    await expectDigitsToFit(year);

    await year.evaluate(input => input.style.setProperty('--space-2', '20px'));
    await expect(year).toHaveCSS('padding-inline-start', '20px');
    await expectDigitsToFit(year);

    await page.getByRole('button', { name: 'Next month', exact: true }).click();
    const october = page.getByRole('group', { name: 'October 2024', exact: true });
    await october.getByRole('button', { name: 'Tuesday, October 1, 2024', exact: true }).click();
    await expect(date).toContainText('Oct 1, 2024');
});
