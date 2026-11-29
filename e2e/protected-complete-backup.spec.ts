import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { decryptData, encryptData } from '../src/domain/crypto';
import type { ExportFilesFixture } from './fixtures/export-files';
import { baseStorage, confirmDialog, dismissAlert, openExport, openImport, readStorage, seedStorage } from './helpers';

/**
 * The password-protected complete backup, end to end: the real Settings
 * screens, the real encryption and the browser's own file input. The export
 * half runs against the offline fixture, so the bytes the app wrote can be
 * read back; the restore half hands a file to the picker.
 *
 * The backup under test is the frozen complete vector, encrypted with the
 * app's own envelope. Its dates are in 2030, so the page's clock is fixed to
 * the moment the storage qualification harness uses for the same vectors.
 */

const PASSWORD = 'Synthetic-Protected-Backup-2026!';
const WRONG_PASSWORD = 'Synthetic-Not-The-Password-2026!';
const NOW = '2030-01-02T01:00:00.000Z';
const COMPLETE_FIXTURE = new URL('../tests/fixtures/mobile/backups/complete-v1.json', import.meta.url);
const RECORDS_FIXTURE = new URL('../tests/fixtures/mobile/backups/records-v2.json', import.meta.url);
const DECRYPT_ERROR = 'Decryption failed. Wrong password or corrupted data.';
const at = Date.parse(NOW) - 7_200_000;
const hour = Math.floor(at / 3_600_000);

declare global {
    interface Window {
        __keyGate: {
            /** Holds the next key derivation until it is released. */
            hold(): void;
            release(): void;
            /** How many derivations have finished. */
            derived(): number;
        };
    }
}

/** The device that receives the backup: it holds records the backup lacks. */
const destination = () =>
    baseStorage({
        'hrt-events': JSON.stringify([
            {
                id: 'dest-tf-event',
                route: 'injection',
                ester: 'EV',
                doseMG: 5,
                timeH: hour - 24,
                extras: {},
                updatedAt: at,
            },
        ]),
        'hrt-masc-events': JSON.stringify([
            {
                id: 'dest-tm-event',
                route: 'injection',
                ester: 'TC',
                doseMG: 50,
                timeH: hour - 48,
                extras: {},
                updatedAt: at,
            },
        ]),
        'hrt-lab-results': JSON.stringify([
            { id: 'dest-tf-lab', timeH: hour - 72, concValue: 188, unit: 'pg/ml', updatedAt: at },
        ]),
        'hrt-weight': '68.4',
        'hrt-weight-at': String(at),
        // The frozen backup carries this calibration, so the merge has nothing
        // to ask about.
        'hrt-cal-history-mode': 'forward',
    });

/** The backup under test: the frozen complete vector under the app's envelope. */
const encryptedBackup = async (password: string): Promise<string> =>
    (await encryptData(await readFile(COMPLETE_FIXTURE, 'utf8'), password)).data;

/** Break the ciphertext but keep the file a readable, canonical document. */
function tamper(text: string): string {
    const envelope = JSON.parse(text) as { data: string };
    const sealed = Buffer.from(envelope.data, 'base64');
    sealed[0] ^= 0xff;
    envelope.data = sealed.toString('base64');
    return JSON.stringify(envelope);
}

async function openFixture(page: Page): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await page.goto('/e2e/fixtures/export-files.html?offline');
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
}

async function pendingSave(page: Page) {
    await expect.poll(() => page.evaluate(() => window.__exportFilesFixture.pending())).toBe(1);
    return page.evaluate(() => window.__exportFilesFixture.requests.at(-1)!);
}

async function settle(page: Page, result: Parameters<ExportFilesFixture['settle']>[0]): Promise<void> {
    await page.evaluate(outcome => window.__exportFilesFixture.settle(outcome), result);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

async function pickFile(page: Page, action: string, contents: string): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: action }).click();
    await (
        await chooser
    ).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(contents, 'utf8') });
}

/** The import page asks for the backup's password in a masked field. */
const passwordField = (page: Page) => page.getByLabel('Password', { exact: true });

/** Answers the password line, with a password or by backing out of it. */
async function answerPassword(page: Page, answer: 'OK' | 'Cancel', password?: string): Promise<void> {
    const field = passwordField(page);
    if (password !== undefined) {
        await expect(field).toBeVisible();
        await field.fill(password);
    }
    await field.locator('xpath=ancestor::form[1]').getByRole('button', { name: answer, exact: true }).click();
}

async function recordIds(page: Page, key: string): Promise<string[]> {
    const stored = await readStorage<{ id: string }[]>(page, key);
    return (stored ?? []).map(record => record.id).sort();
}

/** Hold the key derivation so an unlock can be cancelled while it still runs. */
async function holdKeyDerivation(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const subtle = globalThis.crypto?.subtle;
        let open: (() => void) | undefined;
        let derived = 0;
        let held: Promise<void> | undefined;
        Object.assign(window, {
            __keyGate: {
                hold: () => {
                    held = new Promise<void>(resolve => {
                        open = resolve;
                    });
                },
                release: () => {
                    open?.();
                    open = undefined;
                    held = undefined;
                },
                derived: () => derived,
            },
        });
        if (!subtle) return;
        const derive = (subtle.deriveBits as (...args: unknown[]) => Promise<ArrayBuffer>).bind(subtle);
        Object.defineProperty(subtle, 'deriveBits', {
            configurable: true,
            value: async (...args: unknown[]) => {
                await held;
                const key = await derive(...args);
                derived += 1;
                return key;
            },
        });
    });
}

test('the protected export writes an encrypted file the chosen password opens', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openExport(page);

    await page.getByRole('button', { name: /^Password-protected complete backup/ }).click();
    await page.getByLabel('Backup password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm backup password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Save protected backup', exact: true }).click();
    const request = await pendingSave(page);
    expect(request.name).toMatch(/^hrt-complete-backup-encrypted-\d{4}-\d{2}-\d{2}\.json$/);
    expect(request.mimeType).toBe('application/json');

    // A cancelled write leaves no file behind: the panel stays open with the
    // password in it, ready for another try, and no password is handed out.
    await settle(page, 'cancelled');
    await expect(page.getByRole('button', { name: 'Save protected backup', exact: true })).toBeEnabled();
    await expect(page.getByLabel('Backup password', { exact: true })).toHaveValue(PASSWORD);
    await expect(page.locator('.select-all')).toHaveCount(0);

    await page.getByRole('button', { name: 'Save protected backup', exact: true }).click();
    const saved = await pendingSave(page);
    await settle(page, 'saved');

    const text = new TextDecoder().decode(Uint8Array.from(saved.bytes));
    expect(text).not.toContain('dest-tf-event');
    expect(JSON.parse(text).encrypted).toBe(true);
    const bundle = JSON.parse((await decryptData(text, PASSWORD))!);
    expect(bundle.format).toBe('oyama-hrt-complete-backup');
    expect(bundle.modes.transfem.events[0].id).toBe('dest-tf-event');
    expect(bundle.modes.transmasc.events[0].id).toBe('dest-tm-event');
    expect(bundle.modes.transfem.labResults[0].id).toBe('dest-tf-lab');
    // The panel closes on a written file, and still no password is handed out.
    await expect(page.getByLabel('Backup password', { exact: true })).toHaveCount(0);
    await expect(page.locator('.select-all')).toHaveCount(0);
});

test('a merge through the file picker keeps what only this device had', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Select JSON file', await encryptedBackup(PASSWORD));
    await answerPassword(page, 'OK', PASSWORD);

    const preview = page.locator('[data-prompt="confirm"]');
    await expect(preview).toContainText('Merge this backup?');
    await confirmDialog(page, 'Merge');
    await expect(page.locator('[data-prompt="alert"]')).toContainText('Backup merged.');
    await dismissAlert(page);

    // The device keeps what only it had, and gains every mode of the backup.
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event', 'synthetic-transfem-event']);
    expect(await recordIds(page, 'hrt-masc-events')).toEqual(['dest-tm-event', 'synthetic-transmasc-event']);
    expect(await recordIds(page, 'hrt-lab-results')).toEqual(['dest-tf-lab', 'synthetic-transfem-lab']);
    expect(await recordIds(page, 'hrt-supplies')).toHaveLength(6);
});

test('a replacement shows what it removes before it removes it', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Replace this device from a complete backup', await encryptedBackup(PASSWORD));
    await answerPassword(page, 'OK', PASSWORD);

    const preview = page.locator('[data-prompt="confirm"]');
    await expect(preview).toContainText('Replace this device from a complete backup?');
    // The preview promises the change; it does not make it.
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await confirmDialog(page, 'Replace everything');
    await expect(page.locator('[data-prompt="alert"]')).toContainText('Complete backup restored.');
    await dismissAlert(page);

    expect(await recordIds(page, 'hrt-events')).toEqual(['synthetic-transfem-event']);
    expect(await recordIds(page, 'hrt-masc-events')).toEqual(['synthetic-transmasc-event']);
});

test('a wrong password, a tampered file and a cancelled password leave the device unchanged', async ({
    page,
    context,
}) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    const file = await encryptedBackup(PASSWORD);

    await pickFile(page, 'Select JSON file', file);
    await answerPassword(page, 'OK', WRONG_PASSWORD);
    await expect(page.getByText(DECRYPT_ERROR)).toBeVisible();
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await answerPassword(page, 'Cancel');

    await pickFile(page, 'Select JSON file', tamper(file));
    await answerPassword(page, 'OK', PASSWORD);
    await expect(page.getByText(DECRYPT_ERROR)).toBeVisible();
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await answerPassword(page, 'Cancel');

    await pickFile(page, 'Select JSON file', file);
    await expect(passwordField(page)).toBeVisible();
    await answerPassword(page, 'Cancel');
    await expect(passwordField(page)).toHaveCount(0);
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    // The picker is free again after the cancellation.
    await expect(page.getByRole('button', { name: 'Select JSON file' })).toBeEnabled();
});

test('a password cancelled while the file is still being decrypted opens no preview', async ({ page, context }) => {
    await seedStorage(context, destination());
    await holdKeyDerivation(page);
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Select JSON file', await encryptedBackup(PASSWORD));

    const field = passwordField(page);
    await expect(field).toBeVisible();
    await field.fill(PASSWORD);
    await page.evaluate(() => window.__keyGate.hold());
    const form = field.locator('xpath=ancestor::form[1]');
    await form.getByRole('button', { name: 'OK', exact: true }).click();
    // The unlock is running: the line waits for it before it can be confirmed again.
    await expect(form.getByRole('button', { name: 'OK', exact: true })).toBeDisabled();
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(field).toHaveCount(0);

    // The unlock that was already running must not open a preview afterwards.
    await page.evaluate(() => window.__keyGate.release());
    await expect.poll(() => page.evaluate(() => window.__keyGate.derived())).toBeGreaterThan(0);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await expect(page.locator('[data-prompt="confirm"]')).toHaveCount(0);
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
});

test('an encrypted records-only file is refused as a replacement', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    const { data } = await encryptData(await readFile(RECORDS_FIXTURE, 'utf8'), PASSWORD);
    await pickFile(page, 'Replace this device from a complete backup', data);
    await answerPassword(page, 'OK', PASSWORD);

    await expect(page.locator('[data-prompt="alert"]')).toContainText(
        'This is not a complete backup file this app can read.',
    );
    await dismissAlert(page);
    expect(await recordIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
});
