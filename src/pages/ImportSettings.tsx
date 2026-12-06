import React, { useLayoutEffect, useRef, useState } from 'react';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import { useTranslation } from '../contexts/LanguageContext';
import { useDialog } from '../contexts/DialogContext';
import ImportSection from '../components/ImportSection';
import PasswordPrompt from '../components/PasswordPrompt';
import { decryptData } from '../domain/crypto';
import { BackupDocumentError, backupFailureKind, readBackupDocument, type BackupIntent } from '../utils/backupDocument';

interface ImportSettingsProps {
    onRecords: (payload: unknown) => Promise<boolean>;
    onMerge: (payload: unknown) => Promise<boolean>;
    onReplace: (payload: unknown) => Promise<boolean>;
    onBack: () => void;
    /** Opens Export, so a backup can be made before a regular import replaces things. */
    onNavigateToExport?: () => void;
}

// No space after a CJK full stop, which carries its own.
const gapAfter = (sentence: string) => (/[。！？]$/.test(sentence) ? '' : ' ');

const ImportSettings: React.FC<ImportSettingsProps> = ({
    onRecords,
    onMerge,
    onReplace,
    onBack,
    onNavigateToExport,
}) => {
    const { t } = useTranslation();
    const { showDialog } = useDialog();
    const active = useRef(false);
    const pending = useRef<{ text: string; resolve: (value: string | null) => void; checking: boolean } | null>(null);
    const [prompt, setPrompt] = useState<'closed' | 'open' | 'checking' | 'failed'>('closed');
    useLayoutEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
            pending.current?.resolve(null);
            pending.current = null;
        };
    }, []);

    const finishUnlock = (plaintext: string | null) => {
        pending.current?.resolve(plaintext);
        pending.current = null;
        setPrompt('closed');
    };
    const requestUnlock = (text: string) =>
        new Promise<string | null>(resolve => {
            pending.current = { text, resolve, checking: false };
            setPrompt('open');
        });
    const submitPassword = async (password: string) => {
        const request = pending.current;
        if (!request || request.checking) return;
        request.checking = true;
        setPrompt('checking');
        const plaintext = await decryptData(request.text, password);
        if (pending.current !== request) return;
        request.checking = false;
        if (plaintext === null) setPrompt('failed');
        else finishUnlock(plaintext);
    };
    const importDocument = async (text: string, intent: BackupIntent) => {
        if (!active.current) return false;
        try {
            const result = await readBackupDocument(text, intent, requestUnlock);
            if (!active.current) return false;
            switch (result.kind) {
                case 'records':
                    return await onRecords(result.payload);
                case 'merge':
                    return await onMerge(result.payload);
                case 'replace':
                    return await onReplace(result.payload);
                case 'invalid-replacement':
                    showDialog('alert', t('import.bundle_invalid'));
                    return false;
                case 'cancelled':
                    return false;
            }
        } catch (err) {
            if (!active.current) return false;
            // JSON.parse error messages can quote the user's input.
            const reason =
                err instanceof BackupDocumentError
                    ? err.message
                    : err instanceof SyntaxError
                      ? 'Invalid JSON.'
                      : backupFailureKind(err);
            console.warn('Import failed:', reason);
            showDialog('alert', t('drawer.import_error'));
            return false;
        }
    };
    const replaceNote = t('import.replace_note');
    const completeNote = t('import.complete_note');

    return (
        <div className="relative space-y-4 md:pb-32">
            <PageHeader onBack={onBack} title={t('import.title')} />

            <div className={PAGE_COLUMN}>
                {/* Said before a file is chosen, not only in the confirm after:
                    a regular record import replaces, while a complete backup
                    merges. The way to keep what is here is to export it first. */}
                <div className="callout mt-1 mb-2">
                    {replaceNote}
                    {gapAfter(replaceNote)}
                    {completeNote}
                    {onNavigateToExport && (
                        <>
                            {gapAfter(completeNote)}
                            <button
                                type="button"
                                onClick={onNavigateToExport}
                                className="tap-target font-medium text-[var(--accent-ink)] underline underline-offset-2"
                            >
                                {t('import.export_first')}
                            </button>
                        </>
                    )}
                </div>
                <div className="glass-lens px-4 py-2 mt-3">
                    <ImportSection
                        onImportJson={text => importDocument(text, 'merge')}
                        onReplaceJson={text => importDocument(text, 'replace')}
                    />
                </div>
                {prompt !== 'closed' && (
                    <PasswordPrompt
                        isOpen
                        masked
                        loading={prompt === 'checking'}
                        error={prompt === 'failed' ? t('import.decrypt_error') : null}
                        onConfirm={submitPassword}
                        onClose={() => finishUnlock(null)}
                    />
                )}
            </div>
        </div>
    );
};

export default ImportSettings;
