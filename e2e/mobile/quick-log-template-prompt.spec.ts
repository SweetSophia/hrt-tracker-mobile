import { expect, test } from '@playwright/test';
import { baseStorage, readStorage, seedStorage, type TemplateFixture } from '../helpers';

test.use({ viewport: { width: 390, height: 640 }, reducedMotion: 'reduce' });

test('a long template confirmation reveals the focused action within Quick Log', async ({ page, context }) => {
    const template: TemplateFixture = {
        id: 'long-template',
        name: 'Synthetic template with a long descriptive name '.repeat(28).trim(),
        route: 'oral',
        ester: 'EV',
        doseMG: 2,
        extras: {},
        createdAt: 1700000000000,
    };
    await seedStorage(context, baseStorage({ 'hrt-dose-templates': JSON.stringify([template]) }));
    await page.goto('/');
    await page.evaluate(() => (document.documentElement.style.fontSize = '24px'));
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const load = dialog.getByRole('button', { name: 'Load template', exact: true });
    await load.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const remove = dialog.getByRole('button', { name: `Delete ${template.name}`, exact: true });
    await expect(remove).toBeFocused();
    await page.keyboard.press('Enter');

    const prompt = dialog.getByRole('group', { name: 'Delete this template?' });
    const keep = prompt.getByRole('button', { name: 'Keep it', exact: true });
    await expect(keep).toBeFocused();
    await expect(keep).toBeInViewport({ ratio: 1 });
    // Click at the button's position so the test cannot scroll it into view itself.
    const box = (await keep.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(prompt).toHaveCount(0);
    await expect(remove).toBeFocused();
    await expect(remove).toBeInViewport({ ratio: 1 });
    expect(await readStorage(page, 'hrt-dose-templates')).toEqual([template]);

    await page.keyboard.press('Enter');
    await expect(keep).toBeFocused();
    await page.keyboard.press('Tab');
    const confirm = prompt.getByRole('button', { name: 'Delete', exact: true });
    await expect(confirm).toBeFocused();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveCount(0);
    await expect.poll(() => readStorage(page, 'hrt-dose-templates')).toEqual([]);
    await expect(dialog).toBeVisible();
});
