import { expect, test } from '@playwright/test';
import { baseStorage, seedStorage } from '../helpers';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

for (const correction of ['pending', 'expired'] as const) {
    test(`the Plan link opens from Overview when Quick Log's corrective Forward is ${correction}`, async ({
        page,
        context,
    }) => {
        await seedStorage(context, baseStorage());
        await page.goto('/');
        const plan = page.getByRole('button', { name: 'Medication plan', exact: true });
        const wizard = page.getByRole('region', { name: 'Add a drug', exact: true });
        const historyEntry = () => page.evaluate(() => history.state);
        await plan.click();
        await expect(wizard).toBeVisible();
        await page.goBack();
        await expect(plan).toBeVisible();
        const { rootBackstop } = await historyEntry();
        expect(['first', 'previous']).toContain(rootBackstop);

        await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();
        const sheet = page.getByRole('dialog', { name: 'Add dose', exact: true });
        await expect(sheet).toBeVisible();
        await page.clock.install();
        await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
        const restoreForward = await page.evaluateHandle(() => {
            const go = history.go;
            let held = false;
            history.go = delta => {
                if (delta === 1) held = true;
                else go.call(history, delta);
            };
            return (replay: boolean) => {
                history.go = go;
                if (held && replay) go.call(history, 1);
                return held;
            };
        });

        await page.goBack();
        await expect(sheet).toHaveCount(0);
        const backEntry = { view: 'home', depth: -1 };
        expect(await historyEntry()).toMatchObject(backEntry);
        if (correction === 'expired') {
            expect(await restoreForward.evaluate(restore => restore(false))).toBe(true);
            await page.clock.fastForward(1001);
        }

        await plan.click();
        if (correction === 'pending') {
            expect(await historyEntry()).toMatchObject(backEntry);
            await expect(wizard).toHaveCount(0);
            expect(await restoreForward.evaluate(restore => restore(true))).toBe(true);
        }

        await expect(wizard).toBeVisible();
        await expect.poll(historyEntry).toMatchObject({ view: 'plan', depth: 1, rootBackstop });
        await page.getByRole('button', { name: /^Add a drug\s*,\s*Back$/ }).click();
        await expect(plan).toBeVisible();
        await expect.poll(historyEntry).toMatchObject({ view: 'home', depth: 0, rootBackstop });
        await page.goForward();
        await expect(wizard).toBeVisible();
        await page.clock.resume();
    });
}
