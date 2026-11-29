import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { decryptData, encryptData } from '../src/domain/crypto';
import type { ExportFilesFixture } from './fixtures/export-files';
import {
    baseStorage,
    confirmDialog,
    dismissAlert,
    emptyMode,
    makeBundle,
    nowHours,
    openExport,
    openImport,
    readStorage,
    seedStorage,
    stamp,
    type BundleFixture,
    type BundleMode,
    type DoseEventFixture,
    type ModeKey,
} from './helpers';

/**
 * The password-protected complete backup, end to end: the real Settings
 * screens, the real encryption and the real file picker. The export half
 * runs against the offline fixture so the written bytes can be read back;
 * the restore half hands the file to the browser's own file input.
 */

const PASSWORD = 'Synthetic-Protected-Backup-2026!';
const WRONG_PASSWORD = 'Synthetic-Not-The-Password-2026!';
const RECORDS_FIXTURE = new URL('../tests/fixtures/mobile/backups/records-v2.json', import.meta.url);
const DECRYPT_ERROR = 'Decryption failed. Wrong password or corrupted data.';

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

const at = stamp();
const hour = nowHours();

/** One synthetic record of every kind a complete backup carries, per mode. */
const deviceRecords = (prefix: string): Record<ModeKey, Omit<BundleMode, 'deletions'>> => {
    const modes = {} as Record<ModeKey, Omit<BundleMode, 'deletions'>>;
    for (const mode of ['transfem', 'transmasc'] as const) {
        const tag = mode === 'transfem' ? 'tf' : 'tm';
        const ester = mode === 'transfem' ? 'EV' : 'TC';
        const doseMG = mode === 'transfem' ? 5 : 50;
        modes[mode] = {
            events: [
                {
                    id: `${prefix}-${tag}-event`,
                    route: 'injection',
                    ester,
                    doseMG,
                    timeH: hour - 24,
                    extras: {},
                    updatedAt: at,
                },
            ],
            labResults: [
                { id: `${prefix}-${tag}-lab`, timeH: hour - 72, concValue: 188, unit: 'pg/ml', updatedAt: at },
            ],
            doseTemplates: [
                {
                    id: `${prefix}-${tag}-template`,
                    name: `Weekly ${ester}`,
                    route: 'injection',
                    ester,
                    doseMG,
                    extras: {},
                    createdAt: at,
                    updatedAt: at,
                },
            ],
            quickDoses: [{ id: `${prefix}-${tag}-quick`, route: 'oral', ester, value: 2, createdAt: at }],
            supplies: [
                {
                    id: `${prefix}-${tag}-supply`,
                    route: 'injection',
                    ester,
                    pack: { kind: 'vial', ml: 5, mgPerMl: 10 },
                    count: 3,
                    startedAt: at,
                },
            ],
            plan: [
                {
                    id: `${prefix}-${tag}-plan`,
                    route: 'injection',
                    ester,
                    doseMG,
                    extras: {},
                    everyDays: 7,
                    timesPerDay: 1,
                },
            ],
        };
    }
    return modes;
};

const STORAGE_SUFFIX: Record<string, string> = {
    events: 'events',
    labResults: 'lab-results',
    doseTemplates: 'dose-templates',
    quickDoses: 'quick-doses',
    supplies: 'supplies',
    plan: 'plan',
};

/** The device that receives the backup: it holds records the backup lacks. */
const destination = () => {
    const device = deviceRecords('dest');
    const entries: Record<string, string> = {};
    for (const mode of ['transfem', 'transmasc'] as const)
        for (const [category, records] of Object.entries(device[mode]))
            entries[`hrt-${mode === 'transmasc' ? 'masc-' : ''}${STORAGE_SUFFIX[category]}`] = JSON.stringify(records);
    return baseStorage({ ...entries, 'hrt-weight': '68.4' });
};

/** The backup under test: both modes and every category a complete backup carries. */
const source = (): BundleFixture => {
    const device = deviceRecords('source');
    return makeBundle({
        calibration: { method: 'ekf', historyMode: 'retrospective' },
        modes: {
            transfem: { ...emptyMode(), ...device.transfem },
            transmasc: { ...emptyMode(), ...device.transmasc },
        },
        weight: 66,
        weightUpdatedAt: at,
        pkParams: { e2_kClear: 0.43 },
        pkParamsUpdatedAt: at,
    });
};

const encryptedSource = async (): Promise<string> => (await encryptData(JSON.stringify(source()), PASSWORD)).data;

/** Break the ciphertext but keep the file a readable, canonical document. */
function tamper(text: string): string {
    const envelope = JSON.parse(text) as { data: string };
    const sealed = Buffer.from(envelope.data, 'base64');
    sealed[0] ^= 0xff;
    envelope.data = sealed.toString('base64');
    return JSON.stringify(envelope);
}

async function openFixture(page: Page): Promise<void> {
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

async function unlock(page: Page, password: string): Promise<void> {
    const field = passwordField(page);
    await expect(field).toBeVisible();
    await field.fill(password);
    await field.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'OK', exact: true }).click();
}

async function cancelPassword(page: Page): Promise<void> {
    const field = passwordField(page);
    await field.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'Cancel', exact: true }).click();
}

async function eventIds(page: Page, key: string): Promise<string[]> {
    const stored = await readStorage<{ id: string }[]>(page, key);
    return (stored ?? []).map(record => record.id).sort();
}

/** Hold the key derivation so an unlock can be cancelled while it still runs. */
async function holdKeyDerivation(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const subtle = globalThis.crypto?.subtle;
        let gate: Promise<void> | undefined;
        let open: (() => void) | undefined;
        let derived = 0;
        Object.assign(window, {
            __keyGate: {
                hold: () => {
                    gate = new Promise<void>(resolve => {
                        open = resolve;
                    });
                },
                release: () => {
                    open?.();
                    open = undefined;
                    gate = undefined;
                },
                derived: () => derived,
            },
        });
        if (!subtle) return;
        const derive = (subtle.deriveBits as (...args: unknown[]) => Promise<ArrayBuffer>).bind(subtle);
        Object.defineProperty(subtle, 'deriveBits', {
            configurable: true,
            value: async (...args: unknown[]) => {
                const held = gate;
                if (held) await held;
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
    expect(bundle.modes.transfem.events.map((record: DoseEventFixture) => record.id)).toEqual(['dest-tf-event']);
    expect(bundle.modes.transmasc.events.map((record: DoseEventFixture) => record.id)).toEqual(['dest-tm-event']);
    expect(bundle.modes.transfem.supplies).toHaveLength(1);
    expect(bundle.modes.transfem.plan).toHaveLength(1);
    // The panel closes on a written file, and still no password is handed out.
    await expect(page.getByLabel('Backup password', { exact: true })).toHaveCount(0);
    await expect(page.locator('.select-all')).toHaveCount(0);
});

test('a merge through the file picker keeps what only this device had', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Select JSON file', await encryptedSource());
    await unlock(page, PASSWORD);

    const preview = page.locator('[data-prompt="confirm"]');
    await expect(preview).toContainText('Merge this backup?');
    await confirmDialog(page, 'Merge');
    await expect(page.locator('[data-prompt="alert"]')).toContainText('Backup merged.');
    await dismissAlert(page);

    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event', 'source-tf-event']);
    expect(await eventIds(page, 'hrt-masc-events')).toEqual(['dest-tm-event', 'source-tm-event']);
    expect(await eventIds(page, 'hrt-supplies')).toEqual(['dest-tf-supply', 'source-tf-supply']);
});

test('a replacement shows what it removes before it removes it', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Replace this device from a complete backup', await encryptedSource());
    await unlock(page, PASSWORD);

    const preview = page.locator('[data-prompt="confirm"]');
    await expect(preview).toContainText('Replace this device from a complete backup?');
    // The preview promises the change; it does not make it.
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await confirmDialog(page, 'Replace everything');
    await expect(page.locator('[data-prompt="alert"]')).toContainText('Complete backup restored.');
    await dismissAlert(page);

    expect(await eventIds(page, 'hrt-events')).toEqual(['source-tf-event']);
    expect(await eventIds(page, 'hrt-masc-events')).toEqual(['source-tm-event']);
});

test('a wrong password, a tampered file and a cancelled password leave the device unchanged', async ({
    page,
    context,
}) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    const file = await encryptedSource();

    await pickFile(page, 'Select JSON file', file);
    await unlock(page, WRONG_PASSWORD);
    await expect(page.getByText(DECRYPT_ERROR)).toBeVisible();
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await cancelPassword(page);

    await pickFile(page, 'Select JSON file', tamper(file));
    await unlock(page, PASSWORD);
    await expect(page.getByText(DECRYPT_ERROR)).toBeVisible();
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    await cancelPassword(page);

    await pickFile(page, 'Select JSON file', file);
    await expect(passwordField(page)).toBeVisible();
    await cancelPassword(page);
    await expect(passwordField(page)).toHaveCount(0);
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
    // The picker is free again after the cancellation.
    await expect(page.getByRole('button', { name: 'Select JSON file' })).toBeEnabled();
});

test('a password cancelled while the file is still being decrypted opens no preview', async ({ page, context }) => {
    await seedStorage(context, destination());
    await holdKeyDerivation(page);
    await openFixture(page);
    await openImport(page);
    await pickFile(page, 'Select JSON file', await encryptedSource());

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
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
});

test('an encrypted records-only file is refused as a replacement', async ({ page, context }) => {
    await seedStorage(context, destination());
    await openFixture(page);
    await openImport(page);
    const { data } = await encryptData(await readFile(RECORDS_FIXTURE, 'utf8'), PASSWORD);
    await pickFile(page, 'Replace this device from a complete backup', data);
    await unlock(page, PASSWORD);

    await expect(page.locator('[data-prompt="alert"]')).toContainText(
        'This is not a complete backup file this app can read.',
    );
    await dismissAlert(page);
    expect(await eventIds(page, 'hrt-events')).toEqual(['dest-tf-event']);
});
