import { expect, test, type Page } from '@playwright/test';
import { WEB_STORE_LOCK } from '../../src/platform/web/recordStore';
import { baseStorage, seedStorage, type DoseEventFixture } from '../helpers';

test.use({ viewport: { width: 390, height: 844 } });

const doseLog = (page: Page): Promise<DoseEventFixture[]> =>
    page.evaluate(() => JSON.parse(localStorage.getItem('hrt-events') ?? '[]'));
const storageRefresh = (page: Page) => page.getByRole('button', { name: 'Refresh records', exact: true });

async function reviewDose(page: Page) {
    await seedStorage(page.context(), baseStorage());
    await page.goto('/');
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
    await page.getByRole('button', { name: 'Add past doses', exact: true }).click();
    const wizard = page.getByRole('dialog', { name: 'Add past doses', exact: true });
    await wizard.getByRole('button', { name: /^Route / }).click();
    await wizard.getByRole('option', { name: 'Oral', exact: true }).click();
    await wizard.getByRole('textbox', { name: 'Dose (mg)', exact: true }).fill('1');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await wizard.getByTestId('past-dose-start').fill('2024-06-01');
    await wizard.getByTestId('past-dose-end').fill('2024-06-01');
    await wizard.getByTestId('past-dose-time').fill('08:00');
    await wizard.getByTestId('past-dose-review').click();
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
    return wizard;
}

test('a change in time zone requires a new review without reporting a storage failure', async ({ context, page }) => {
    const wizard = await reviewDose(page);
    const session = await context.newCDPSession(page);
    const currentZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    await session.send('Emulation.setTimezoneOverride', {
        timezoneId: currentZone === 'America/New_York' ? 'Asia/Tokyo' : 'America/New_York',
    });
    await wizard.getByTestId('past-dose-save').click();
    const refresh = wizard.getByTestId('past-dose-refresh');
    await expect(refresh).toBeVisible();
    await expect(storageRefresh(page)).toHaveCount(0);
    expect(await doseLog(page)).toEqual([]);
    await refresh.click();
    await expect(wizard.getByTestId('past-dose-count')).toHaveText('1');
    await expect(wizard.getByTestId('past-dose-save')).toBeEnabled();
    await wizard.getByRole('button', { name: 'Cancel', exact: true }).first().click();
    await expect(wizard).toHaveCount(0);
    await expect(storageRefresh(page)).toHaveCount(0);
});

test('Undo rereads an unrelated record revision and removes only the reviewed batch', async ({ page }) => {
    const wizard = await reviewDose(page);
    await wizard.getByTestId('past-dose-save').click();
    await expect(wizard.getByTestId('past-dose-undo')).toBeVisible();
    // The browser store detects this legacy write through its namespace digest.
    await page.evaluate(() => localStorage.setItem('hrt-weight', '72'));
    await wizard.getByTestId('past-dose-undo').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses removed' })).toBeVisible({ timeout: 3000 });
    expect(await doseLog(page)).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('72');
});

test('one Undo retry succeeds when the first reread after a stale write fails', async ({ page }) => {
    const wizard = await reviewDose(page);
    await wizard.getByTestId('past-dose-save').click();
    const undo = wizard.getByTestId('past-dose-undo');
    await expect(undo).toBeVisible();
    await page.evaluate(lockName => {
        localStorage.setItem('hrt-weight', '72');
        const locks = navigator.locks;
        const request = locks.request;
        let attemptedUndo = false;
        Object.defineProperty(locks, 'request', {
            configurable: true,
            value(name: string, ...args: unknown[]) {
                if (name !== lockName) return Reflect.apply(request, locks, [name, ...args]);
                if (attemptedUndo) {
                    Reflect.deleteProperty(locks, 'request');
                    return Promise.reject(new Error('Synthetic reread failure'));
                }
                attemptedUndo = true;
                return Reflect.apply(request, locks, [name, ...args]);
            },
        });
    }, WEB_STORE_LOCK);

    await undo.click();
    await expect(wizard.getByTestId('past-dose-notice')).toContainText('Undo couldn’t be confirmed');
    expect(await doseLog(page)).toHaveLength(1);
    await undo.click();
    await expect(wizard.getByRole('heading', { name: 'Past doses removed' })).toBeVisible({ timeout: 3000 });
    expect(await doseLog(page)).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem('hrt-weight'))).toBe('72');
});

test('a batch edited before Undo is kept after rereading the store', async ({ page }) => {
    const wizard = await reviewDose(page);
    await wizard.getByTestId('past-dose-save').click();
    const undo = wizard.getByTestId('past-dose-undo');
    await expect(undo).toBeVisible();
    await page.evaluate(() => {
        const [record] = JSON.parse(localStorage.getItem('hrt-events')!);
        localStorage.setItem('hrt-events', JSON.stringify([{ ...record, doseMG: 1.5 }]));
    });
    await undo.click();
    await expect(undo).toBeDisabled();
    await expect(wizard.getByTestId('past-dose-notice')).toContainText('History changed');
    await expect(storageRefresh(page)).toHaveCount(0);
    expect(await doseLog(page)).toMatchObject([{ doseMG: 1.5 }]);
});

test('retry confirms the same saved batch after a lost acknowledgement and failed reread', async ({ page }) => {
    const wizard = await reviewDose(page);
    await page.evaluate(lockName => {
        const locks = navigator.locks;
        const request = locks.request;
        let returningFromCommit = false;
        Object.defineProperty(locks, 'request', {
            configurable: true,
            value(name: string, ...args: unknown[]) {
                if (name !== lockName) return Reflect.apply(request, locks, [name, ...args]);
                if (returningFromCommit) {
                    Reflect.deleteProperty(locks, 'request');
                    return Promise.reject(new Error('Synthetic reread failure'));
                }
                returningFromCommit = true;
                return Reflect.apply(request, locks, [name, ...args]).then(() => {
                    throw new Error('Synthetic lost acknowledgement');
                });
            },
        });
    }, WEB_STORE_LOCK);

    await wizard.getByTestId('past-dose-save').click();
    const retry = wizard.getByRole('button', { name: 'Retry save', exact: true });
    await expect(retry).toBeVisible();
    const saved = await doseLog(page);
    expect(saved).toHaveLength(1);
    await retry.click();
    await expect(wizard.getByRole('heading', { name: 'Past doses saved' })).toBeVisible({ timeout: 3000 });
    expect(await doseLog(page)).toEqual(saved);
    await expect(storageRefresh(page)).toHaveCount(0);
    await wizard.getByTestId('past-dose-undo').click();
    await expect(wizard.getByRole('heading', { name: 'Past doses removed' })).toBeVisible();
    expect(await doseLog(page)).toEqual([]);
});
