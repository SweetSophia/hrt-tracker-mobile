import { createContext, createElement, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { appBackOwners, BACK_PRIORITY } from '../application/backNavigation';

// A modal owns Back ahead of every underlying page interaction. Null suspends a retained subtree.
const BackPriorityOffset = createContext<number | null>(0);

/** Retained, inert forms and all their nested inputs must relinquish native Back together. */
export function NativeBackScope({
    active,
    modal,
    children,
}: {
    active: boolean;
    modal?: boolean;
    children: ReactNode;
}) {
    const parent = useContext(BackPriorityOffset);
    const offset = active && parent !== null ? (modal ? BACK_PRIORITY.modal : parent) : null;
    return createElement(BackPriorityOffset.Provider, { value: offset }, children);
}

/** Adds native Back ownership without changing the component's web/Escape behavior. */
export function useNativeBackOwner(handle: () => void, active = true, priority: number = BACK_PRIORITY.form) {
    const offset = useContext(BackPriorityOffset);
    const current = useRef(handle);
    useLayoutEffect(() => {
        current.current = handle;
    });
    useLayoutEffect(() => {
        if (!active || offset === null) return;
        const rank = offset + priority;
        return appBackOwners.register(rank, () => {
            // Back callbacks can arrive together. Commit the modal layer's dismissal
            // and unregister it before the next callback chooses its owner.
            if (rank >= BACK_PRIORITY.modal) flushSync(() => current.current());
            else current.current();
        });
    }, [active, offset, priority]);
}
