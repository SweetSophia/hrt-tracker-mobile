import React from 'react';

/**
 * The one on/off switch in the app, at iOS proportions: a 22px knob on a
 * 44×26 track at a 16px root. The checked travel subtracts the two 1px
 * track borders to keep the knob's inner inset equal at both ends as the
 * root size grows. Track colour and knob position move together.
 *
 * Give it `label` when nothing on screen names it, or `id` when a <label
 * htmlFor> beside it already does. `describedBy` points at a line that says
 * what the switch does, read after its name.
 */
const Switch: React.FC<{
    checked: boolean;
    onChange: (next: boolean) => void;
    label?: string;
    id?: string;
    describedBy?: string;
    disabled?: boolean;
}> = ({ checked, onChange, label, id, describedBy, disabled }) => (
    <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex switch-track h-[1.625rem] w-11 shrink-0 items-center rounded-full border disabled:opacity-60 ${checked ? 'bg-[var(--accent)] border-transparent' : 'bg-[var(--glass-track)]'}`}
    >
        <span
            className={`inline-block switch-knob size-[1.375rem] rounded-full shadow-[var(--shadow-xs)] ${checked ? 'translate-x-[calc(1.25rem_-_2px)]' : 'translate-x-0.5'}`}
        />
    </button>
);

export default Switch;
