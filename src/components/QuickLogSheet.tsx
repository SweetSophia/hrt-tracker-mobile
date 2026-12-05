import React, { useEffect, useId, useRef } from 'react';
import { DoseEvent } from '../../logic';
import { BACK_PRIORITY } from '../application/backNavigation';
import { useLauncherShortcutBlocker } from '../hooks/useLauncherShortcut';
import { NativeBackScope, useNativeBackOwner } from '../hooks/useNativeBackOwner';
import { Close } from './icons';
import DoseForm, { type DoseTemplate } from './DoseForm';
import type { QuickDose } from './dose_form/QuickDoseButtons';
import { useTranslation } from '../contexts/LanguageContext';

interface QuickLogSheetProps {
    isOpen: boolean;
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
    isOpen,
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

    useNativeBackOwner(onClose, isOpen, BACK_PRIORITY.form);
    useLauncherShortcutBlocker(isOpen);

    useEffect(() => {
        const dlg = dialogRef.current;
        if (!dlg) return;
        if (isOpen) {
            if (!dlg.open && typeof dlg.showModal === 'function') {
                dlg.showModal();
                titleRef.current?.focus({ preventScroll: true });
            }
        } else if (dlg.open) {
            dlg.close();
        }
    }, [isOpen]);

    return (
        <dialog
            ref={dialogRef}
            className="crystal-sheet"
            aria-labelledby={titleId}
            onCancel={e => {
                e.preventDefault();
                onClose();
            }}
            onClick={e => {
                if (e.target === e.currentTarget) onClose();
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
                    onClick={onClose}
                    aria-label={t('btn.close')}
                    className="btn-ghost logging-touch-target min-h-11 min-w-11 p-2"
                >
                    <Close size={20} />
                </button>
            </div>

            {isOpen && (
                <div className="overflow-y-auto px-5 py-4 flex-1 min-h-0">
                    <NativeBackScope active={isOpen}>
                        <DoseForm
                            key="quick-log-sheet"
                            eventToEdit={null}
                            onSave={async (ev, replacePreviousPatch) => {
                                const saved = await onSave(ev, replacePreviousPatch);
                                if (saved) onClose();
                                return saved;
                            }}
                            onCancel={onClose}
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
            )}
        </dialog>
    );
};

export default QuickLogSheet;
