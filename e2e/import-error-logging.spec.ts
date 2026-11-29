import { expect, test } from '@playwright/test';
import { baseStorage, gotoApp, pasteAndImport, seedStorage } from './helpers';

test('reports malformed pasted JSON without logging an uncaught stack', async ({ page, context }) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
        if (message.type() === 'warning') warnings.push(message.text());
    });
    page.on('pageerror', error => errors.push(error.message));

    await seedStorage(context, baseStorage());
    await gotoApp(page);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('tab', { name: 'Data management' }).click();
    await page.getByRole('button', { name: 'Import data' }).click();
    await page.getByRole('button', { name: /Paste JSON text/ }).click();
    await page.getByRole('textbox', { name: 'Paste JSON content here...' }).fill('synthetic-private-input');
    await page.getByRole('button', { name: 'Import', exact: true }).click();

    await expect(page.locator('[data-prompt="alert"]')).toContainText(
        'Import failed. Please check that the file is valid.',
    );
    await page.locator('[data-prompt="alert"]').getByRole('button', { name: 'OK', exact: true }).click();

    // The alert is the user-facing report; the console should not also carry a
    // raw JSON.parse stack from the expected rejection.
    expect(errors.filter(message => message.includes('SyntaxError'))).toEqual([]);
    expect(warnings).toContain('Import failed: Invalid JSON.');
    expect([...errors, ...warnings].join('\n')).not.toContain('synthetic-private-input');
});

test('reports an unexpected import failure without logging a private error name or message', async ({
    page,
    context,
}) => {
    const messages: string[] = [];
    page.on('console', message => messages.push(message.text()));
    page.on('pageerror', error => messages.push(error.message));

    await seedStorage(context, baseStorage());
    await gotoApp(page);
    const input = '{"events":[]}';
    await page.evaluate(input => {
        const parse = JSON.parse;
        JSON.parse = (text, reviver) => {
            if (text !== input) return parse(text, reviver);
            const err = new TypeError('synthetic-private-import-message');
            err.name = 'synthetic-private-import-name';
            throw err;
        };
    }, input);

    await pasteAndImport(page, input);

    await expect(page.locator('[data-prompt="alert"]')).toContainText(
        'Import failed. Please check that the file is valid.',
    );
    expect(messages).toContain('Import failed: TypeError');
    expect(messages.join('\n')).not.toContain('synthetic-private-import');
});
