import { expect, test } from '@playwright/test';
import { baseStorage, nowHours, seedStorage } from '../helpers';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const languages = [
    {
        lang: 'en',
        settings: 'Settings',
        general: /^General\b/,
        supplies: 'Supplies',
        addSupply: 'Add supply',
        drug: 'Drug',
        amount: /^Amount /,
        confirm: 'Add',
        routes: {
            sc: 'Estradiol subcutaneous injection',
            nasal: 'Estradiol nasal spray',
            pellet: 'Estradiol pellet',
        },
        plan: {
            injection: 'Estradiol valerate injection',
            sc: 'Estradiol valerate subcutaneous injection',
            nasal: 'Estradiol valerate nasal spray',
            pellet: 'Estradiol valerate pellet',
            patchRemove: 'Estradiol valerate (Patch remove)',
        },
        done: 'Done',
        edit: 'Edit',
    },
    {
        lang: 'de',
        settings: 'Einstellungen',
        general: /^Allgemein\b/,
        supplies: 'Vorrat',
        addSupply: 'Vorrat hinzufügen',
        drug: 'Medikament',
        amount: /^Menge /,
        confirm: 'Hinzufügen',
        routes: {
            sc: 'Estradiol zur subkutanen Injektion',
            nasal: 'Estradiol als Nasenspray',
            pellet: 'Estradiol als Pellet',
        },
        plan: {
            injection: 'Estradiolvalerat zur Injektion',
            sc: 'Estradiolvalerat zur subkutanen Injektion',
            nasal: 'Estradiolvalerat als Nasenspray',
            pellet: 'Estradiolvalerat als Pellet',
            patchRemove: 'Estradiolvalerat (Pflaster entfernen)',
        },
        done: 'Erledigt',
        edit: 'Bearbeiten',
    },
];

const mixedPlan = (['injection', 'sc', 'nasal', 'pellet', 'patchRemove'] as const).map(route => ({
    id: `mixed-${route}`,
    route,
    ester: 'EV',
    doseMG: route === 'patchRemove' ? 0 : 1,
    extras: {},
    everyDays: 7,
    timesPerDay: 1,
}));

for (const copy of languages) {
    test(`Supplies names routes inferred from the dose log in ${copy.lang}`, async ({ page, context }) => {
        const now = nowHours();
        const events = Object.keys(copy.routes).flatMap(route =>
            [15, 8, 1].map(daysAgo => ({
                id: `${route}-${daysAgo}`,
                route,
                ester: 'E2',
                doseMG: 1,
                timeH: now - daysAgo * 24,
                extras: {},
            })),
        );
        await seedStorage(context, baseStorage({ 'hrt-lang': copy.lang, 'hrt-events': JSON.stringify(events) }));
        await page.goto('/');
        await page.getByRole('button', { name: copy.settings, exact: true }).click();
        await page.getByRole('button', { name: copy.general }).click();
        await page.getByRole('button', { name: copy.supplies, exact: true }).click();
        await page.getByRole('button', { name: copy.addSupply, exact: true }).click();
        await page.getByRole('button', { name: new RegExp(`^${copy.drug} `) }).click();

        const list = page.getByRole('listbox', { name: copy.drug, exact: true });
        for (const label of Object.values(copy.routes)) {
            await expect(list.getByText(label, { exact: true })).toBeVisible();
        }

        await list.getByText(copy.routes.nasal, { exact: true }).click();
        await page.getByRole('spinbutton', { name: copy.amount }).fill('3');
        await page.getByRole('button', { name: copy.confirm, exact: true }).click();
        await expect(page.getByRole('button', { name: copy.addSupply, exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: new RegExp(`^${copy.routes.nasal} `) })).toBeVisible();
    });

    test(`Overview names a drug and its form the way Supplies does in ${copy.lang}`, async ({ page, context }) => {
        await seedStorage(context, baseStorage({ 'hrt-lang': copy.lang, 'hrt-plan': JSON.stringify(mixedPlan) }));
        await page.goto('/');

        for (const item of mixedPlan) {
            const actions = page.locator(`button[aria-describedby$="-${item.id}"]`);
            const logAction = actions.and(page.getByRole('button', { name: copy.done, exact: true }));
            const editAction = actions.and(page.getByRole('button', { name: copy.edit, exact: true }));
            await expect(logAction).toBeVisible();
            await expect(logAction).toHaveAccessibleDescription(copy.plan[item.route]);
            if (item.route === 'patchRemove') await expect(editAction).toHaveCount(0);
            else await expect(editAction).toHaveAccessibleDescription(copy.plan[item.route]);
            await expect(page.getByText(copy.plan[item.route], { exact: true })).toBeVisible();
        }
    });
}
