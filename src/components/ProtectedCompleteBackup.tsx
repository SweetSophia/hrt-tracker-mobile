import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../contexts/LanguageContext';
import { useDialog } from '../contexts/DialogContext';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { MIN_PASSWORD_LENGTH, newPasswordLevel } from '../../passwordStrength';
import PasswordStrengthHint from './PasswordStrengthHint';
import { BusyLabel } from './StableLabel';
import { ChevronDown } from './icons';

interface ProtectedCompleteBackupProps {
    /** Resolves once the file picker saves or cancels. */
    onExport: (password: string) => Promise<boolean>;
    rowClass: string;
    labelClass: string;
    descClass: string;
}

const ProtectedCompleteBackup: React.FC<ProtectedCompleteBackupProps> = ({
    onExport,
    rowClass,
    labelClass,
    descClass,
}) => {
    const { t } = useTranslation();
    const { showDialog } = useDialog();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    // Prevent a second save before React renders the busy state.
    const inFlight = useRef(false);
    const restoreFocus = useRef(false);
    const rowRef = useRef<HTMLButtonElement>(null);
    const id = useId();
    const panelId = `${id}-panel`;
    const descId = `${id}-desc`;
    const passwordId = `${id}-password`;
    const confirmId = `${id}-confirm`;
    const strengthId = `${id}-strength`;
    const mismatchId = `${id}-mismatch`;

    useLauncherShortcutBlocker(password !== '' || confirm !== '' || saving);

    const level = newPasswordLevel(password);
    const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
    const passwordBlocked = tooShort || level === 'weak' || level === 'tooLong';
    const mismatch = confirm !== '' && confirm !== password;

    const close = () => {
        setPassword('');
        setConfirm('');
        restoreFocus.current = true;
        setOpen(false);
    };

    // Restore focus after the password fields unmount.
    useEffect(() => {
        if (open || !restoreFocus.current) return;
        restoreFocus.current = false;
        rowRef.current?.focus();
    }, [open]);

    const toggle = () => {
        if (inFlight.current) return;
        if (open) close();
        else setOpen(true);
    };

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (inFlight.current) return;
        if (!password || !confirm || mismatch || passwordBlocked) return;
        inFlight.current = true;
        setSaving(true);
        try {
            if (await onExport(password)) close();
        } catch {
            showDialog('alert', t('export.file_failed'));
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    };

    return (
        <>
            <button
                ref={rowRef}
                onClick={toggle}
                aria-expanded={open}
                aria-controls={panelId}
                aria-disabled={saving || undefined}
                className={rowClass}
            >
                <span>
                    <span className={labelClass}>{t('export.complete_protected_title')}</span>
                    <span id={descId} className={descClass}>
                        {t('export.complete_protected_desc')}
                    </span>
                </span>
                <span className="shrink-0 ml-6 mt-0.5 p-1 text-[var(--text-muted)]">
                    <ChevronDown size={16} className={`chev ${open ? 'rotate-180' : ''}`} />
                </span>
            </button>

            {/* The wrapper stays in the page so the row's aria-controls always
                names an element; the form inside it is unmounted when the row
                is folded, so no password field waits behind a closed panel. */}
            <div id={panelId} hidden={!open}>
                {open && (
                    <form onSubmit={handleSubmit} className="pb-[18px] space-y-3">
                        <div>
                            <label htmlFor={passwordId} className="field-label mb-1.5">
                                {t('export.complete_password')}
                            </label>
                            <input
                                id={passwordId}
                                type="password"
                                value={password}
                                onChange={e => setPassword(e.target.value)}
                                className="input-base"
                                autoComplete="new-password"
                                autoCorrect="off"
                                autoCapitalize="off"
                                spellCheck={false}
                                disabled={saving}
                                autoFocus
                                aria-describedby={strengthId}
                            />
                            <PasswordStrengthHint
                                id={strengthId}
                                level={tooShort ? 'tooShort' : level}
                                className="mt-1 empty:mt-0"
                            />
                        </div>

                        <div>
                            <label htmlFor={confirmId} className="field-label mb-1.5">
                                {t('export.complete_password_confirm')}
                            </label>
                            <input
                                id={confirmId}
                                type="password"
                                value={confirm}
                                onChange={e => setConfirm(e.target.value)}
                                className="input-base"
                                autoComplete="new-password"
                                autoCorrect="off"
                                autoCapitalize="off"
                                spellCheck={false}
                                disabled={saving}
                                aria-invalid={mismatch || undefined}
                                aria-describedby={mismatchId}
                            />
                            {/* Stays mounted and only changes its words, so a
                                second disagreement is heard again. */}
                            <p id={mismatchId} role="alert" className="field-hint is-error empty:mt-0">
                                {mismatch ? t('export.complete_password_mismatch') : ''}
                            </p>
                        </div>

                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={close} disabled={saving} className="btn-secondary">
                                {t('btn.cancel')}
                            </button>
                            <button
                                type="submit"
                                disabled={saving || !password || !confirm || mismatch || passwordBlocked}
                                aria-busy={saving || undefined}
                                aria-describedby={descId}
                                className="btn-primary"
                            >
                                <BusyLabel busy={saving}>{t('export.complete_protected_save')}</BusyLabel>
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </>
    );
};

export default ProtectedCompleteBackup;
