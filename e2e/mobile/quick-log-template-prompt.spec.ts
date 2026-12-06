import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { baseStorage, readStorage, seedStorage, type TemplateFixture } from '../helpers';

test.use({ viewport: { width: 390, height: 640 }, reducedMotion: 'reduce' });

const templateName = 'Synthetic template with a long descriptive name ';
const baseTemplate: TemplateFixture = {
    id: 'template-to-delete',
    name: templateName.trim(),
    route: 'oral',
    ester: 'EV',
    doseMG: 2,
    extras: {},
    createdAt: 1700000000000,
};

async function openTemplateConfirmation(page: Page, context: BrowserContext, templates: TemplateFixture[]) {
    await seedStorage(context, baseStorage({ 'hrt-dose-templates': JSON.stringify(templates) }));
    await page.goto('/');
    await page.evaluate(() => (document.documentElement.style.fontSize = '24px'));
    await page.getByRole('button', { name: 'Quick log dose', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Add dose', exact: true });
    const load = dialog.getByRole('button', { name: 'Load template', exact: true });
    await load.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const remove = dialog.getByRole('button', { name: `Delete ${templates[0].name}`, exact: true });
    await expect(remove).toBeFocused();
    await page.keyboard.press('Enter');

    const prompt = dialog.getByRole('group', { name: 'Delete this template?' });
    const keep = prompt.getByRole('button', { name: 'Keep it', exact: true });
    await expect(keep).toBeFocused();
    return { dialog, remove, prompt, keep };
}

test('a long template confirmation reveals the focused action within Quick Log', async ({ page, context }) => {
    const template = { ...baseTemplate, name: templateName.repeat(28).trim() };
    const { dialog, remove, prompt, keep } = await openTemplateConfirmation(page, context, [template]);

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

test('cancelling a fitting template confirmation reveals the trigger in a long menu', async ({ page, context }) => {
    await page.setViewportSize({ width: 440, height: 900 });
    const template = { ...baseTemplate, name: templateName.repeat(3).trim() };
    // These rows keep the menu scrollable below the trigger after dismissal.
    const templates = [
        template,
        ...Array.from({ length: 12 }, (_, index) => ({
            ...baseTemplate,
            id: `another-template-${index}`,
            name: `Another template ${index + 1}`,
        })),
    ];
    const { remove, prompt } = await openTemplateConfirmation(page, context, templates);

    await expect(prompt).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(remove).toBeFocused();
    await expect(remove).toBeInViewport({ ratio: 1 });
    expect(await readStorage(page, 'hrt-dose-templates')).toEqual(templates);
});
