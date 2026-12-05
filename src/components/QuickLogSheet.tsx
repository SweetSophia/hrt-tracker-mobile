import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { DoseEvent } from '../../logic';
import { appBackOwners } from '../application/backNavigation';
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
}

/**
 * Elevated Crystal Sheet (native <dialog>) for 1-tap dose logging from any screen
 * without leaving the active view or losing scroll position. Integrates cleanly
 * with Android native Back navigation and launcher shortcut guards.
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
}) => {
    const { t } = useTranslation();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const titleId = useId();

    const [saving, setSaving] = useState(false);
    useLauncherShortcutBlocker(true);

    useLayoutEffect(() => {
        const dialog = dialogRef.current!;
        dialog.showModal();
        titleRef.current?.focus({ preventScroll: true });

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
            dialog.close();
        };
    }, []);

    const cancel = () => {
        if (!saving) onClose();
    };

    return (
        <dialog
            ref={dialogRef}
            className="crystal-sheet"
            data-prompt-area
            aria-labelledby={titleId}
            onCancel={e => {
                e.preventDefault();
                appBackOwners.handle();
            }}
            onClick={e => {
                if (e.target === e.currentTarget) cancel();
            }}
        >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b-(length:--hairline) border-[var(--border)] shrink-0">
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
            <div className="overflow-y-auto px-5 py-4 flex-1 min-h-0">
                <NativeBackScope active modal>
                    <DoseForm
                        eventToEdit={null}
                        onSave={async (ev, replacePreviousPatch) => {
                            setSaving(true);
                            try {
                                const saved = await onSave(ev, replacePreviousPatch);
                                if (saved && dialogRef.current?.open) onClose();
                                return saved;
                            } finally {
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
