import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import type { HelpCategory, HelpScreenshot, HelpTextKey } from '../content/help/catalog';
import { helpTopicImage } from '../content/help/images';
import { useTranslation } from '../contexts/LanguageContext';
import type { Lang } from '../i18n/languages';
import { PAST_DOSES_HELP_COPY } from '../i18n/pastDosesHelpCopy';

function Illustration({
    screenshot,
    lang,
    alt,
    lazy = false,
}: {
    screenshot: HelpScreenshot;
    lang: Lang;
    alt: string;
    lazy?: boolean;
}) {
    const src = helpTopicImage(screenshot.topic, lang);
    if (!src) return null;
    return (
        <figure className="-mx-2">
            <img
                src={src}
                alt={alt}
                width={screenshot.width}
                height={screenshot.heightByLanguage?.[lang] ?? screenshot.height}
                loading={lazy ? 'lazy' : undefined}
                decoding="async"
                className="mx-auto h-auto w-full max-w-80 rounded-[var(--radius-lg)] ring-1 ring-[var(--glass-border-strong)] shadow-[var(--shadow-md)]"
            />
        </figure>
    );
}

export default function Help({ category, onBack }: { category: HelpCategory; onBack: () => void }) {
    const { t, lang } = useTranslation();
    const guideCopy: Partial<Record<HelpTextKey, string>> = PAST_DOSES_HELP_COPY[lang];
    const text = (key: HelpTextKey) => guideCopy[key] ?? t(key);
    return (
        <div className="md:pb-32">
            <PageHeader title={t(category.titleKey)} onBack={onBack} reflow />
            <article className={`${PAGE_COLUMN} mt-3 space-y-5`}>
                <div className="glass-lens p-5 space-y-6">
                    <p className="text-sm leading-relaxed text-body">{text(category.introKey)}</p>
                    {category.screenshot && (
                        <Illustration
                            screenshot={category.screenshot}
                            lang={lang}
                            alt={text(category.screenshot.altKey)}
                        />
                    )}
                    {category.sections.map(section => (
                        <section key={section.id} className="space-y-2" aria-labelledby={section.id}>
                            <h2 id={section.id} className="text-base font-semibold text-body">
                                {text(section.titleKey)}
                            </h2>
                            {section.bodyKeys.map(key => (
                                <p key={key} className="text-sm leading-relaxed text-[var(--text-secondary)]">
                                    {text(key)}
                                </p>
                            ))}
                            {section.screenshot && (
                                <Illustration
                                    screenshot={section.screenshot}
                                    lang={lang}
                                    alt={text(section.screenshot.altKey)}
                                    lazy
                                />
                            )}
                        </section>
                    ))}
                </div>
            </article>
        </div>
    );
}
