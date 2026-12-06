import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DoseEvent } from '../../logic';
import { appBackOwners, BACK_PRIORITY } from '../application/backNavigation';
import { acquireOverlayHistory } from '../hooks/navHistory';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { NativeBackScope } from '../hooks/useNativeBackOwner';
import { Close } from './icons';
import DoseForm, { type DoseTemplate } from './DoseForm';
import type { QuickDose } from './dose_form/QuickDoseButtons';
import { useTranslation } from '../contexts/LanguageContext';

interface QuickLogSheetProps {
    children: React.ReactNode;
    onClose: () => void;
    onSave: (event: DoseEvent, replacePreviousPatch?: boolean) => Promise<boolean>;
    templates: DoseTemplate[];
    onSaveTemplate: (template: DoseTemplate) => Promise<boolean>;
    onDeleteTemplate: (id: string) => Promise<boolean>;
    quickDoses?: QuickDose[];
    onAddQuickDose?: (dose: QuickDose) => Promise<boolean>;
    onDeleteQuickDose?: (id: string) => Promise<boolean>;
    events: DoseEvent[];
    returnFocusTo?: HTMLElement | null;
}

const isUsableFocusTarget = (el: HTMLElement | null | undefined): el is HTMLElement =>
    !!el &&
    el.isConnected &&
    !el.closest('[inert], [hidden]') &&
    el.getClientRects().length > 0 &&
    !('disabled' in el && (el as HTMLButtonElement).disabled);

const isBackdropPoint = (
    event: React.PointerEvent<HTMLDialogElement> | React.MouseEvent<HTMLDialogElement>,
    dialog: HTMLDialogElement,
): boolean => {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
    );
};

/**
 * Elevated Crystal Sheet (native <dialog>) for 1-tap dose logging from any screen
 * without leaving the active view or losing scroll position. Integrates cleanly
 * with Android native Back navigation, browser history Back, and launcher shortcut guards.
 */
const QuickLogSheet: React.FC<QuickLogSheetProps> = ({
    children,
    onClose,
    onSave,
    templates,
    onSaveTemplate,
    onDeleteTemplate,
    quickDoses,
    onAddQuickDose,
    onDeleteQuickDose,
    events,
    returnFocusTo,
}) => {
    const { t } = useTranslation();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const titleId = useId();
    const onCloseRef = useRef(onClose);
    const returnFocusRef = useRef<HTMLElement | null>(returnFocusTo ?? null);
    const backdropPointerDownRef = useRef(false);

    const [saving, setSaving] = useState(false);
    const [hasDraft, setHasDraft] = useState(false);
    const [unguardedRoot, setUnguardedRoot] = useState(false);
    const savingRef = useRef(false);
    useLauncherShortcutBlocker(true);

    useLayoutEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useLayoutEffect(() => {
        if (!hasDraft && !saving && !unguardedRoot) return;
        const protectDraft = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = true;
        };
        // Back/Forward can go directly to another document, bypassing popstate.
        window.addEventListener('beforeunload', protectDraft);
        return () => window.removeEventListener('beforeunload', protectDraft);
    }, [hasDraft, saving, unguardedRoot]);

    useLayoutEffect(() => {
        const dialog = dialogRef.current!;
        const restoreTarget =
            returnFocusRef.current ??
            (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
                ? document.activeElement
                : null);
        dialog.showModal();
        titleRef.current?.focus({ preventScroll: true });

        const releaseHistory = acquireOverlayHistory(() => {
            // Honor nested modal owners (confirmation prompt, open selector) before closing the sheet.
            if (appBackOwners.hasActiveOwner(BACK_PRIORITY.modal + BACK_PRIORITY.input)) {
                appBackOwners.handle();
                return false;
            }
            if (savingRef.current) return false;
            flushSync(() => onCloseRef.current());
            return true;
        }, setUnguardedRoot);

        // Use the same priority order as system Back. The browser's default Escape
        // would otherwise close the dialog as well as an expanded input or prompt.
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing || !dialog.open) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            appBackOwners.handle();
        };
        window.addEventListener('keydown', onEscape, true);
        return () => {
            window.removeEventListener('keydown', onEscape, true);
            releaseHistory();
            dialog.close();
            const focusTarget = isUsableFocusTarget(restoreTarget)
                ? restoreTarget
                : dialog.ownerDocument.getElementById('main-content');
            if (isUsableFocusTarget(focusTarget)) focusTarget.focus({ preventScroll: true });
        };
    }, []);

    const cancel = () => {
        if (!savingRef.current) onClose();
    };

    return (
        <dialog
            ref={dialogRef}
            className="crystal-sheet"
            data-prompt-modal
            aria-labelledby={titleId}
            onCancel={e => {
                e.preventDefault();
                appBackOwners.handle();
            }}
            onPointerDown={e => {
                backdropPointerDownRef.current = isBackdropPoint(e, e.currentTarget);
            }}
            onPointerCancel={() => {
                backdropPointerDownRef.current = false;
            }}
            onClick={e => {
                const startedOnBackdrop = backdropPointerDownRef.current;
                backdropPointerDownRef.current = false;
                if (startedOnBackdrop && isBackdropPoint(e, e.currentTarget)) cancel();
            }}
        >
            <div className="flex items-center justify-between gap-3 px-[min(1.25rem,5vw)] py-[min(1rem,3dvh)] border-b-(length:--hairline) border-[var(--border)] shrink-0">
                <h2
                    id={titleId}
                    ref={titleRef}
                    tabIndex={-1}
                    className="font-display text-lg font-semibold tracking-[-0.015em] text-[var(--text)]"
                >
                    {t('modal.dose.add_title')}
                </h2>
                <button
                    type="button"
                    onClick={cancel}
                    disabled={saving}
                    aria-label={t('btn.cancel')}
                    className="btn-ghost logging-touch-target min-h-11 min-w-11 p-2"
                >
                    <Close size={20} />
                </button>
            </div>

            {children}
            <div data-prompt-area className="overflow-y-auto px-[min(1.25rem,5vw)] py-4 flex-1 min-h-0">
                <NativeBackScope active modal>
                    <DoseForm
                        eventToEdit={null}
                        onSave={async (ev, replacePreviousPatch) => {
                            savingRef.current = true;
                            setSaving(true);
                            try {
                                const saved = await onSave(ev, replacePreviousPatch);
                                if (saved && dialogRef.current?.open) onClose();
                                return saved;
                            } finally {
                                savingRef.current = false;
                                setSaving(false);
                            }
                        }}
                        onCancel={cancel}
                        onDelete={async () => false}
                        templates={templates}
                        onSaveTemplate={onSaveTemplate}
                        onDeleteTemplate={onDeleteTemplate}
                        isInline
                        hideHeader
                        onDraftPresenceChange={setHasDraft}
                        quickDoses={quickDoses}
                        onAddQuickDose={onAddQuickDose}
                        onDeleteQuickDose={onDeleteQuickDose}
                        events={events}
                    />
                </NativeBackScope>
            </div>
        </dialog>
    );
};

export default QuickLogSheet;
