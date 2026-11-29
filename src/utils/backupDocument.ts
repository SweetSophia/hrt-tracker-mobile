import { decompressData, encryptData } from '../domain/crypto';
import { DocumentTooLargeError, MAX_DOCUMENT_BYTES } from '../platform/contracts/files';
import { COMPLETE_BACKUP_FORMAT, CompleteBackupExportError } from './backupBundle';
import { isObject } from './backupRecords';

export type BackupIntent = 'merge' | 'replace';
/** Only fixed messages from the document reader are safe for diagnostics. */
export class BackupDocumentError extends Error {}
type BackupDocument =
    { kind: BackupIntent | 'records'; payload: unknown } | { kind: 'cancelled' | 'invalid-replacement' };

/** Use fixed diagnostic labels because error names and messages can contain record data. */
export function backupFailureKind(error: unknown): string {
    if (error instanceof CompleteBackupExportError) return 'CompleteBackupExportError';
    if (error instanceof TypeError) return 'TypeError';
    if (error instanceof RangeError) return 'RangeError';
    if (error instanceof ReferenceError) return 'ReferenceError';
    if (error instanceof SyntaxError) return 'SyntaxError';
    if (error instanceof DOMException) {
        return error.name === 'QuotaExceededError' ? 'QuotaExceededError' : 'DOMException';
    }
    return error instanceof Error ? 'Error' : 'Unknown error';
}

export async function protectBackupDocument(plaintext: string, password: string): Promise<string> {
    if (!password) throw new Error('A backup password is required.');
    // Reject oversized ciphertext before allocating its base64 representation on the phone.
    const ciphertextBytes = new Blob([plaintext]).size + 16; // AES-GCM authentication tag
    if (4 * Math.ceil(ciphertextBytes / 3) > MAX_DOCUMENT_BYTES) throw new DocumentTooLargeError();
    const { data } = await encryptData(plaintext, password);
    // The ASCII envelope also includes the salt, IV and iteration count.
    if (data.length > MAX_DOCUMENT_BYTES) throw new DocumentTooLargeError();
    return data;
}

/** Keep the initiating action across both transport wrappers. The existing
 *  merge, replace and records workflows each validate their own payload. */
export async function readBackupDocument(
    text: string,
    intent: BackupIntent,
    unlock: (ciphertext: string) => Promise<string | null>,
): Promise<BackupDocument> {
    let value: unknown = JSON.parse(text);
    if (isObject(value) && value.encrypted) {
        if (![value.iv, value.salt, value.data].every(field => typeof field === 'string' && field.length > 0)) {
            throw new BackupDocumentError('Incomplete encrypted backup.');
        }
        const plaintext = await unlock(text);
        if (plaintext === null) return { kind: 'cancelled' };
        value = JSON.parse(plaintext);
    }
    if (isObject(value) && typeof value.c === 'string' && value.c) {
        let plaintext: string;
        try {
            plaintext = await decompressData(value.c);
        } catch {
            throw new BackupDocumentError('Could not decompress backup.');
        }
        value = JSON.parse(plaintext);
    }
    if (isObject(value) && value.format === COMPLETE_BACKUP_FORMAT) return { kind: intent, payload: value };
    if (intent === 'replace') return { kind: 'invalid-replacement' };
    return { kind: 'records', payload: value };
}
