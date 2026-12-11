import React, { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { DoseEvent } from '../../logic';
import { appBackOwners, BACK_PRIORITY } from '../application/backNavigation';
import { acquireOverlayHistory } from '../hooks/navHistory';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { NativeBackScope, useNativeBackOwner } from '../hooks/useNativeBackOwner';
import ErrorBoundary from './ErrorBoundary';
import { Close } from './icons';
import type { DoseTemplate } from './DoseForm';
import type { QuickDose } from './dose_form/QuickDoseButtons';
import { useTranslation } from '../contexts/LanguageContext';
import type { PastDoseActions } from './PastDoseWizard';

// Imports can finish after dismissal. Recovery belongs to the mounted fallback.
const DoseForm = lazy(() => import('./DoseForm'));
const PastDoseWizard = lazy(() => import('./PastDoseWizard'));

function DoseFieldsFallback({ onCancel, failed = false }: { onCancel: () => void; failed?: boolean }) {
    const { t } = useTranslation();
    useNativeBackOwner(onCancel, true, BACK_PRIORITY.input);
    if (failed) {
        return (
            <>
                <p role="alert" className="field-hint is-error">
                    {t('error.body')}
                </p>
                <button type="button" className="btn-secondary mt-3" onClick={() => window.location.reload()}>
                    {t('error.reload')}
                </button>
            </>
        );
    }
    return (
        <p role="status" className="field-hint">
            {t('common.loading')}
        </p>
    );
}

function DoseFieldsBoundary({ children, onCancel }: { children: React.ReactNode; onCancel: () => void }) {
    return (
        <ErrorBoundary fallback={<DoseFieldsFallback onCancel={onCancel} failed />}>
            <Suspense fallback={<DoseFieldsFallback onCancel={onCancel} />}>{children}</Suspense>
        </ErrorBoundary>
    );
}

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
    pastDoseActions: PastDoseActions;
    startsWithPastDoses?: boolean;
    onOpenPastDoseHistory: () => void;
}

const isUsableFocusTarget = (el: HTMLElement | null | undefined): el is HTMLElement =>
    !!el &&
    el.isConnected &&
    !el.closest('[inert], [hidden]') &&
    el.getClientRects().length > 0 &&
    !el.matches(':disabled') &&
    getComputedStyle(el).visibility === 'visible';

function containFallbackFocus(dialog: HTMLDialogElement, title: HTMLElement) {
    const doc = dialog.ownerDocument;
    let lastFocused = title;
    const onFocus = (event: FocusEvent) => {
        if (!(event.target instanceof HTMLElement)) return;
        if (dialog.contains(event.target)) lastFocused = event.target;
        else (isUsableFocusTarget(lastFocused) ? lastFocused : title).focus({ preventScroll: true });
    };
    const onTab = (event: KeyboardEvent) => {
        if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        const stops = Array.from(
            dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]'),
        ).filter(el => el.tabIndex >= 0 && isUsableFocusTarget(el));
        const first = stops[0];
        const last = stops[stops.length - 1];
        const current = doc.activeElement;
        if (
            first &&
            dialog.contains(current) &&
            (event.shiftKey ? current !== first && current !== title : current !== last)
        )
            return;
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? title).focus();
    };
    doc.addEventListener('focusin', onFocus, true);
    doc.addEventListener('keydown', onTab, true);
    return () => {
        doc.removeEventListener('focusin', onFocus, true);
        doc.removeEventListener('keydown', onTab, true);
    };
}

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
    pastDoseActions,
    startsWithPastDoses = false,
    onOpenPastDoseHistory,
}) => {
    const { t } = useTranslation();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const titleId = useId();
    const onCloseRef = useRef(onClose);
    const returnFocusRef = useRef<HTMLElement | null>(returnFocusTo ?? null);
    const backdropPointerDownRef = useRef(false);
    const pastDoseTrigger = useRef<HTMLButtonElement | null>(null);

    const [native] = useState(
        () => typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function',
    );
    const [saving, setSaving] = useState(false);
    const [showPastDoses, setShowPastDoses] = useState(startsWithPastDoses);
    const [hasDraft, setHasDraft] = useState(false);
    const [unguardedRoot, setUnguardedRoot] = useState(false);
    const savingRef = useRef(false);
    useLauncherShortcutBlocker(true);

    useLayoutEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useLayoutEffect(() => {
        if (!hasDraft && !saving && !unguardedRoot && !showPastDoses) return;
        const protectDraft = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = true;
        };
        // Back/Forward can go directly to another document, bypassing popstate.
        window.addEventListener('beforeunload', protectDraft);
        return () => window.removeEventListener('beforeunload', protectDraft);
    }, [hasDraft, saving, showPastDoses, unguardedRoot]);

    useLayoutEffect(() => {
        const dialog = dialogRef.current!;
        const restoreTarget =
            returnFocusRef.current ??
            (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
                ? document.activeElement
                : null);
        const restoreBackground: (() => void)[] = [];
        if (native) dialog.showModal();
        else {
            dialog.setAttribute('open', '');
            dialog.setAttribute('data-dialog-fallback', '');
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
        }
        const title = titleRef.current;
        title?.focus({ preventScroll: true });
        const releaseFocus = !native && title ? containFallbackFocus(dialog, title) : undefined;
        if (!native) {
            const supportsInert = typeof dialog.inert === 'boolean';
            for (const sibling of dialog.ownerDocument.body.children) {
                if (sibling === dialog || sibling === backdropRef.current || !(sibling instanceof HTMLElement))
                    continue;
                if (!sibling.hasAttribute('inert')) {
                    sibling.setAttribute('inert', '');
                    restoreBackground.push(() => sibling.removeAttribute('inert'));
                }
                const hidden = sibling.getAttribute('aria-hidden');
                if (!supportsInert && hidden !== 'true') {
                    sibling.setAttribute('aria-hidden', 'true');
                    restoreBackground.push(() => {
                        if (hidden === null) sibling.removeAttribute('aria-hidden');
                        else sibling.setAttribute('aria-hidden', hidden);
                    });
                }
            }
        }

        const releaseHistory = acquireOverlayHistory(() => {
            // Honor nested modal owners (confirmation prompt, open selector) before closing the sheet.
            if (appBackOwners.hasActiveOwner(BACK_PRIORITY.modal + BACK_PRIORITY.input)) {
                appBackOwners.handle();
                return !dialog.isConnected;
            }
            if (savingRef.current) return false;
            flushSync(() => onCloseRef.current());
            return true;
        }, setUnguardedRoot);

        // Use the same priority order as system Back. The browser's default Escape
        // would otherwise close the dialog as well as an expanded input or prompt.
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing || !dialog.hasAttribute('open')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            appBackOwners.handle();
        };
        window.addEventListener('keydown', onEscape, true);
        return () => {
            window.removeEventListener('keydown', onEscape, true);
            releaseHistory();
            releaseFocus?.();
            if (native) dialog.close();
            else {
                dialog.removeAttribute('open');
                restoreBackground.forEach(restore => restore());
            }
            const focusTarget = isUsableFocusTarget(restoreTarget)
                ? restoreTarget
                : dialog.ownerDocument.getElementById('main-content');
            if (isUsableFocusTarget(focusTarget)) focusTarget.focus({ preventScroll: true });
        };
    }, [native]);

    useLayoutEffect(() => {
        if (showPastDoses) titleRef.current?.focus({ preventScroll: true });
        else if (isUsableFocusTarget(pastDoseTrigger.current)) pastDoseTrigger.current.focus({ preventScroll: true });
    }, [showPastDoses]);

    const setCommitBusy = (busy: boolean) => {
        savingRef.current = busy;
        setSaving(busy);
    };
    const cancel = () => {
        if (savingRef.current) return;
        if (showPastDoses && !startsWithPastDoses) setShowPastDoses(false);
        else onClose();
    };
    const resetBackdropPress = () => {
        backdropPointerDownRef.current = false;
    };
    const onBackdropClick = () => {
        const startedOnBackdrop = backdropPointerDownRef.current;
        resetBackdropPress();
        if (startedOnBackdrop) cancel();
    };

    const sheet = (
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
            onPointerCancel={resetBackdropPress}
            onClick={e => {
                if (isBackdropPoint(e, e.currentTarget)) onBackdropClick();
                else resetBackdropPress();
            }}
        >
            <div className="flex items-center justify-between gap-3 px-[min(1.25rem,5vw)] py-[min(1rem,3dvh)] border-b-(length:--hairline) border-[var(--border)] shrink-0">
                <h2
                    id={titleId}
                    ref={titleRef}
                    tabIndex={-1}
                    className="font-display text-lg font-semibold tracking-[-0.015em] text-[var(--text)]"
                >
                    {t(showPastDoses ? 'history.past.title' : 'modal.dose.add_title')}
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
                {!startsWithPastDoses && (
                    <div hidden={showPastDoses}>
                        <NativeBackScope active={!showPastDoses} modal>
                            <DoseFieldsBoundary onCancel={cancel}>
                                <DoseForm
                                    eventToEdit={null}
                                    onSave={async (ev, replacePreviousPatch) => {
                                        setCommitBusy(true);
                                        try {
                                            const saved = await onSave(ev, replacePreviousPatch);
                                            if (saved && dialogRef.current?.hasAttribute('open')) onClose();
                                            return saved;
                                        } finally {
                                            setCommitBusy(false);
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
                                    onAddPastDoses={trigger => {
                                        pastDoseTrigger.current = trigger;
                                        setShowPastDoses(true);
                                    }}
                                />
                            </DoseFieldsBoundary>
                        </NativeBackScope>
                    </div>
                )}
                {showPastDoses && (
                    <NativeBackScope active modal>
                        <DoseFieldsBoundary onCancel={cancel}>
                            <PastDoseWizard
                                actions={pastDoseActions}
                                onCancel={cancel}
                                onOpenHistory={onOpenPastDoseHistory}
                                onBusyChange={setCommitBusy}
                            />
                        </DoseFieldsBoundary>
                    </NativeBackScope>
                )}
            </div>
        </dialog>
    );

    if (native) return sheet;

    // Keep the fallback above the sidebar and the page's stacking context.
    return createPortal(
        <>
            {sheet}
            <div
                ref={backdropRef}
                className="crystal-sheet-backdrop"
                aria-hidden="true"
                onPointerDown={event => {
                    event.preventDefault();
                    backdropPointerDownRef.current = true;
                }}
                onPointerCancel={resetBackdropPress}
                onClick={onBackdropClick}
            />
        </>,
        document.body,
    );
};

export default QuickLogSheet;
