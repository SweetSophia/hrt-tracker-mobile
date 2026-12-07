import React, { useEffect, useRef, useState } from 'react';
import androidAppIcon from '../../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png';
import Doodle, { NAV_DOODLES } from './Doodle';
import { ChevronDown, ChevronUp, Plus } from './icons';
import { getBuildTarget } from '../platform/runtime';
import { currentInputMode } from '../utils/inputMode';
import { useTranslation } from '../contexts/LanguageContext';

interface NavItem {
    id: string;
    label: string;
    icon: React.ElementType; // Changed from ReactElement to ElementType
    /** A small accent dot for a page with something to do. */
    badge?: boolean;
}

interface SidebarProps {
    navItems: NavItem[];
    currentView: string;
    onViewChange: (view: any) => void;
    modelReady?: boolean;
    onQuickLog?: (trigger?: HTMLElement | null) => void;
    quickLogLabel?: string;
}

const Sidebar: React.FC<SidebarProps> = ({
    navItems,
    currentView,
    onViewChange,
    modelReady = true,
    onQuickLog,
    quickLogLabel,
}) => {
    const { lang } = useTranslation();
    const mobile = getBuildTarget() === 'mobile';
    const isZh = lang === 'zh' || lang === 'zh-TW' || lang === 'yue';
    // Opened by a finger (a touch laptop's screen): hover is off while the
    // last input was touch, so the app icon at the top opens the labels, and
    // a tap anywhere else, or a mouse leaving, closes them again.
    const [open, setOpen] = useState(false);
    const navRef = useRef<HTMLElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [scrollHint, setScrollHint] = useState({ up: false, down: false });

    useEffect(() => {
        if (!open) return;
        const onDown = (e: PointerEvent) => {
            if (!navRef.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', onDown, true);
        return () => document.removeEventListener('pointerdown', onDown, true);
    }, [open]);

    useEffect(() => {
        const el = listRef.current;
        if (!el) return;
        const update = () => {
            const up = el.scrollTop > 2;
            const down = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
            setScrollHint(prev => (prev.up === up && prev.down === down ? prev : { up, down }));
        };
        update();
        el.addEventListener('scroll', update, { passive: true });
        const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
        ro?.observe(el);
        return () => {
            el.removeEventListener('scroll', update);
            ro?.disconnect();
        };
    }, [navItems.length]);

    return (
        // With a mouse the sidebar rests as a strip of icons and opens over the
        // page while it's pointed at (motion.css, "the sidebar"). The <nav>
        // only holds the strip's room in the layout; the panel inside it is
        // what widens, so the page never reflows under the pointer.
        <nav
            ref={navRef}
            data-open={open || undefined}
            onPointerLeave={e => {
                if (e.pointerType === 'mouse') setOpen(false);
            }}
            className="side-nav hidden md:block relative w-[calc(var(--sidebar-width)+var(--safe-inline-start))] h-full shrink-0"
        >
            <div className="side-panel glass absolute inset-y-0 start-0 z-40 flex w-full flex-col ps-[var(--safe-inline-start)] border-e border-[var(--glass-border)] shadow-[var(--shadow-sm)]">
                {/* Logo: the app icon in a rounded tile, then the name. */}
                <div className="px-[1.375rem] pt-6 pb-5 touch-short:pt-4 touch-short:pb-3">
                    <div className="flex items-center gap-3.5 font-sans text-sm leading-none tracking-[-0.02em]">
                        {/* Out of the tab order and hidden from screen readers:
                            a keyboard opens the panel by moving focus into it,
                            and every item already says its name. */}
                        <button
                            type="button"
                            tabIndex={-1}
                            aria-hidden="true"
                            onClick={() => {
                                if (currentInputMode() === 'touch') setOpen(o => !o);
                            }}
                            className="tap-target shrink-0 cursor-default rounded-[0.5625rem]"
                        >
                            <img
                                src={mobile ? androidAppIcon : '/pwa-192x192.png'}
                                alt=""
                                width={36}
                                height={36}
                                className="block size-9 max-w-none rounded-[0.5625rem] shadow-[var(--shadow-xs)]"
                            />
                        </button>
                        {/* The visual wordmark is hidden when the rail collapses. */}
                        <span className="sr-only">{isZh ? '喵值' : 'MiaoTracker'}</span>
                        <span className="side-label" aria-hidden="true">
                            {isZh ? (
                                <span className="font-semibold text-[var(--text)]">喵值</span>
                            ) : (
                                <>
                                    <span className="font-semibold text-[var(--text)]">Miao</span>
                                    <span className="font-normal text-[var(--text-muted)]">Tracker</span>
                                </>
                            )}
                        </span>
                    </div>
                </div>

                {/* On a wide but short touch screen (a phone turned sideways) the
                    Overview puts its reading here, between the name and the
                    pages, so the whole page beside it can go to the chart. The
                    Overview fills this through a portal; elsewhere it is empty
                    and takes no room. */}
                <div
                    id="sidebar-status"
                    className="hidden touch-short:block empty:hidden"
                    style={modelReady ? undefined : { visibility: 'hidden', opacity: 0 }}
                    aria-hidden={!modelReady || undefined}
                />

                {/* Navigation Items. The current page sits on a filled pill with
                    the rest lift to full text on hover; every drawing is in
                    colour. In the narrow strip each pill is a square with its
                    drawing in the middle. Subtle up/down scroll indicators
                    appear only when overflow hides entries (e.g. phone landscape). */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                    <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-0 -top-2 z-10 flex justify-center transition-opacity duration-150 motion-reduce:transition-none ${scrollHint.up ? 'opacity-100' : 'opacity-0'}`}
                    >
                        <span className="grid h-4 w-7 place-items-center rounded-full border border-[var(--glass-border-strong)] bg-[var(--glass-elevated)] text-[var(--text-secondary)] shadow-[var(--shadow-xs)]">
                            <ChevronUp size={12} strokeWidth={2.25} />
                        </span>
                    </div>
                    <div
                        ref={listRef}
                        data-more-up={scrollHint.up || undefined}
                        data-more-down={scrollHint.down || undefined}
                        className="side-nav-scroll flex-1 px-3 py-1 space-y-1 overflow-y-auto overflow-x-hidden scroll-py-5"
                    >
                        {navItems.map(item => {
                            const isActive = currentView === item.id;
                            const Icon = item.icon;
                            const doodle = NAV_DOODLES[item.id];
                            return (
                                <button
                                    key={item.id}
                                    onClick={() => {
                                        setOpen(false);
                                        onViewChange(item.id);
                                    }}
                                    aria-current={isActive ? 'page' : undefined}
                                    aria-label={item.label}
                                    className={`w-full h-14 touch-short:h-11 flex items-center gap-3.5 px-2.5 rounded-[var(--radius-md)] text-sm transition-colors duration-150 motion-reduce:transition-none
                                ${
                                    isActive
                                        ? 'font-semibold text-[var(--text)] bg-[var(--accent-subtle)] border border-[var(--glass-border)] shadow-[inset_0_1px_0_var(--glass-edge-shine)]'
                                        : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] border border-transparent'
                                }`}
                                >
                                    <span className="relative grid size-9 shrink-0 place-items-center">
                                        {doodle ? (
                                            <Doodle name={doodle} size={2.25} />
                                        ) : (
                                            <Icon
                                                size={22}
                                                className={isActive ? 'text-[var(--accent-ink)]' : ''}
                                                strokeWidth={isActive ? 2 : 1.75}
                                            />
                                        )}
                                        {item.badge && (
                                            <span
                                                aria-hidden="true"
                                                className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-[var(--accent)]"
                                            />
                                        )}
                                    </span>
                                    <span className="side-label">{item.label}</span>
                                </button>
                            );
                        })}
                    </div>
                    <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-0 -bottom-2 z-10 flex justify-center transition-opacity duration-150 motion-reduce:transition-none ${scrollHint.down ? 'opacity-100' : 'opacity-0'}`}
                    >
                        <span className="grid h-4 w-7 place-items-center rounded-full border border-[var(--glass-border-strong)] bg-[var(--glass-elevated)] text-[var(--text-secondary)] shadow-[var(--shadow-xs)]">
                            <ChevronDown size={12} strokeWidth={2.25} />
                        </span>
                    </div>
                </div>

                {onQuickLog && (
                    <div className="px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t-(length:--hairline) border-[var(--border)]">
                        <button
                            type="button"
                            onClick={e => {
                                setOpen(false);
                                onQuickLog(e.currentTarget);
                            }}
                            aria-label={quickLogLabel ?? 'Quick log'}
                            className="w-full h-11 flex items-center justify-center gap-2 px-2.5 rounded-full bg-[var(--accent)] text-[var(--on-accent)] font-semibold text-sm shadow-[var(--shadow-sm)] hover:bg-[var(--accent-hover)] active:scale-[0.98] transition-all forced-colors:border forced-colors:border-[ButtonText]"
                        >
                            <Plus size={18} strokeWidth={2.25} className="shrink-0" />
                            <span className="side-label">{quickLogLabel}</span>
                        </button>
                    </div>
                )}
            </div>
        </nav>
    );
};

export default Sidebar;
