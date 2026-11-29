import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { decryptData } from '../src/domain/crypto';
import { backupFailureKind, protectBackupDocument, readBackupDocument } from '../src/utils/backupDocument';
import { CompleteBackupExportError } from '../src/utils/backupBundle';
import { DocumentTooLargeError, MAX_DOCUMENT_BYTES } from '../src/platform/contracts/files';

const fixture = (name: string) =>
    readFileSync(new URL(`./fixtures/mobile/backups/${name}.json`, import.meta.url), 'utf8');
const complete = fixture('complete-v1');
const protectedComplete = fixture('encrypted-v1');
const records = fixture('records-v2');
const compressed = (text: string) => JSON.stringify({ c: gzipSync(text).toString('base64') });

describe('backup failure diagnostics', () => {
    it.each([
        { error: new CompleteBackupExportError(['synthetic-private-issue']), label: 'CompleteBackupExportError' },
        { error: new DOMException('synthetic-private-message', 'QuotaExceededError'), label: 'QuotaExceededError' },
        { error: new DOMException('synthetic-private-message', 'synthetic-private-name'), label: 'DOMException' },
    ])('reports the fixed $label label', ({ error, label }) => {
        expect(backupFailureKind(error)).toBe(label);
    });
});

describe('password-protected complete export', () => {
    it('recovers both modes and settings with the chosen password', async () => {
        const password = 'synthetic-export-passphrase';
        const output = await protectBackupDocument(complete, password);
        expect(Object.keys(JSON.parse(output)).sort()).toEqual(['data', 'encrypted', 'iter', 'iv', 'salt']);
        expect(await decryptData(output, password)).toBe(complete);
    });

    it('refuses an empty password and a document whose encrypted base64 cannot fit the picker', async () => {
        await expect(protectBackupDocument(complete, '')).rejects.toThrow();
        const oversized = '界'.repeat(MAX_DOCUMENT_BYTES / 4);
        await expect(protectBackupDocument(oversized, 'synthetic-export-passphrase')).rejects.toBeInstanceOf(
            DocumentTooLargeError,
        );
    });
});

describe('backup document import', () => {
    it.each(['merge', 'replace'] as const)(
        'retains the %s intent after unlocking the complete fixture',
        async intent => {
            const unlock = (text: string) => decryptData(text, 'synthetic-qualification-password');
            expect(await readBackupDocument(protectedComplete, intent, unlock)).toEqual({
                kind: intent,
                payload: JSON.parse(complete),
            });
        },
    );

    it('reads compressed complete backups with or without password protection', async () => {
        const wrapped = compressed(complete);
        const unlock = vi.fn().mockResolvedValue(wrapped);
        const expected = { kind: 'replace', payload: JSON.parse(complete) };
        expect(await readBackupDocument(wrapped, 'replace', unlock)).toEqual(expected);
        expect(unlock).not.toHaveBeenCalled();
        expect(await readBackupDocument(protectedComplete, 'replace', unlock)).toEqual(expected);
        expect(unlock).toHaveBeenCalledOnce();
    });

    it('keeps legacy records imports and refuses records-only input on a complete replacement', async () => {
        const unlock = vi.fn().mockResolvedValue(records);
        for (const document of [records, protectedComplete]) {
            expect(await readBackupDocument(document, 'merge', unlock)).toEqual({
                kind: 'records',
                payload: JSON.parse(records),
            });
            expect(await readBackupDocument(document, 'replace', unlock)).toEqual({ kind: 'invalid-replacement' });
        }
    });

    it('stops when unlocking was cancelled', async () => {
        expect(await readBackupDocument(protectedComplete, 'replace', async () => null)).toEqual({ kind: 'cancelled' });
    });

    it('rejects an incomplete encryption envelope before dispatching it as a backup', async () => {
        const damaged = JSON.stringify({ ...JSON.parse(complete), encrypted: true, salt: '', data: '' });
        const unlock = vi.fn();
        await expect(readBackupDocument(damaged, 'replace', unlock)).rejects.toThrow();
        expect(unlock).not.toHaveBeenCalled();
    });
});
