import React from 'react';
import { COLOR_PALETTES, type ColorPalette } from '../appearance/palettes';
import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import Switch from '../components/Switch';
import Tick from '../components/Tick';
import { useTranslation } from '../contexts/LanguageContext';
import { APP_THEMES, type AppTheme } from '../constants';

interface AppearanceSettingsProps {
    theme: AppTheme;
    setTheme: (theme: AppTheme) => void;
    palette: ColorPalette;
    setPalette: (palette: ColorPalette) => void;
    reducedTransparency?: boolean;
    setReducedTransparency?: (reduced: boolean) => void;
    onBack: () => void;
}

const ROW =
    'flex min-h-12 w-full items-center justify-between gap-3 border-b-(length:--hairline) border-[var(--border)] py-3 text-start text-sm text-[var(--text)] last:border-b-0';
const COLUMN = `${PAGE_COLUMN} @max-[14rem]:px-[min(1.5rem,5cqi)]!`;

const SYSTEM_SOLID_SURFACES = '(prefers-reduced-transparency: reduce), (forced-colors: active)';
const subscribeSolidSurfaces = (notify: () => void) => {
    const media = window.matchMedia(SYSTEM_SOLID_SURFACES);
    media.addEventListener('change', notify);
    return () => media.removeEventListener('change', notify);
};
const systemUsesSolidSurfaces = () => window.matchMedia(SYSTEM_SOLID_SURFACES).matches;

const AppearanceSettings: React.FC<AppearanceSettingsProps> = ({
    theme,
    setTheme,
    palette,
    setPalette,
    reducedTransparency = false,
    setReducedTransparency,
    onBack,
}) => {
    const { t } = useTranslation();
    const paletteDisabled = theme === 'mono';
    const reducedId = React.useId();
    const systemSolid = React.useSyncExternalStore(subscribeSolidSurfaces, systemUsesSolidSurfaces);
    const reducedLabel = systemSolid
        ? `${t('appearance.reduced_transparency')} (${t('theme.system')})`
        : t('appearance.reduced_transparency');

    return (
        <div className="@container relative space-y-4 md:pb-32">
            <PageHeader
                onBack={onBack}
                title={t('settings.theme')}
                reflow
                className="@max-[14rem]:static!"
                columnClassName={COLUMN}
            />

            <div className={`${COLUMN} space-y-5 [overflow-wrap:anywhere]`}>
                {/* Live Atmospheric Glass Preview Card */}
                <div className="glass-lens glass-lens-hero p-5 @max-[14rem]:px-[min(1.25rem,5cqi)]!" aria-hidden="true">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-[var(--text-muted)]">
                            {t('appearance.live_preview')}
                        </span>
                        <span
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                            style={{
                                backgroundColor: 'var(--accent-subtle)',
                                color: 'var(--on-accent-subtle)',
                            }}
                        >
                            <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: 'var(--accent)' }}
                            />
                            <span className="min-w-0">
                                {t(`theme.${theme}`)}
                                {!paletteDisabled && ` (${t(`appearance.palette.${palette}`)})`}
                            </span>
                        </span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-baseline gap-2 tabular-nums">
                        <span className="font-display text-3xl font-semibold tracking-[-0.03em] text-[var(--text)] [text-shadow:var(--shadow-text-hero)]">
                            164.2
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">pg/mL</span>
                    </div>
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--glass-track)]">
                        <div
                            className="h-full w-3/5 rounded-full transition-colors"
                            style={{ backgroundColor: 'var(--chart-line)' }}
                        />
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
                        {t('appearance.preview_hint')}
                    </p>
                </div>

                <section aria-labelledby="appearance-display-mode" className="glass-lens px-4 py-3">
                    <h2 className="group-heading mb-1" id="appearance-display-mode">
                        {t('appearance.display_mode')}
                    </h2>
                    {APP_THEMES.map(value => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setTheme(value)}
                            aria-pressed={theme === value}
                            className={ROW}
                        >
                            <span className={theme === value ? 'font-semibold' : undefined}>{t(`theme.${value}`)}</span>
                            <Tick on={theme === value} />
                        </button>
                    ))}
                </section>

                <section
                    aria-labelledby="appearance-color-theme"
                    aria-describedby={paletteDisabled ? 'appearance-color-theme-note' : undefined}
                    className="glass-lens px-4 py-3"
                >
                    <h2 className="group-heading mb-1" id="appearance-color-theme">
                        {t('appearance.color_theme')}
                    </h2>
                    {paletteDisabled && (
                        <p className="mt-1 mb-1 text-sm text-[var(--text-muted)]" id="appearance-color-theme-note">
                            {t('appearance.color_theme_mono')}
                        </p>
                    )}
                    {COLOR_PALETTES.map(value => {
                        const selected = !paletteDisabled && palette === value;
                        return (
                            <button
                                key={value}
                                type="button"
                                onClick={() => setPalette(value)}
                                aria-pressed={paletteDisabled ? undefined : selected}
                                disabled={paletteDisabled}
                                className={`${ROW} disabled:text-[var(--text-muted)]`}
                            >
                                <span className={`flex items-center gap-3 ${selected ? 'font-semibold' : ''}`}>
                                    <span
                                        aria-hidden="true"
                                        className="size-4 shrink-0 rounded-full ring-1 ring-[var(--glass-border-strong)]"
                                        style={{ backgroundColor: `var(--palette-swatch-${value})` }}
                                    />
                                    {t(`appearance.palette.${value}`)}
                                </span>
                                <Tick on={selected} />
                            </button>
                        );
                    })}
                </section>

                {setReducedTransparency && (
                    <section aria-labelledby="appearance-glass-section" className="glass-lens px-4 py-3">
                        <h2 className="group-heading mb-1" id="appearance-glass-section">
                            {t('appearance.glass_section')}
                        </h2>
                        <div className="flex min-h-14 items-center justify-between gap-4 py-2 @max-[14rem]:flex-col @max-[14rem]:items-start">
                            <label htmlFor={reducedId} className={`min-w-0 ${systemSolid ? '' : 'cursor-pointer'}`}>
                                <span className="block text-sm text-[var(--text)]">{reducedLabel}</span>
                                <span
                                    id={`${reducedId}-desc`}
                                    className="mt-0.5 block text-xs text-[var(--text-muted)]"
                                >
                                    {t('appearance.reduced_transparency_desc')}
                                </span>
                            </label>
                            <Switch
                                id={reducedId}
                                checked={systemSolid || reducedTransparency}
                                disabled={systemSolid}
                                onChange={setReducedTransparency}
                                label={reducedLabel}
                                describedBy={`${reducedId}-desc`}
                            />
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
};

export default AppearanceSettings;
