import PageHeader, { PAGE_COLUMN } from '../components/PageHeader';
import type { HelpCategory } from '../content/help/catalog';
import { helpTopicImage } from '../content/help/images';
import { useTranslation } from '../contexts/LanguageContext';

export default function Help({ category, onBack }: { category: HelpCategory; onBack: () => void }) {
    const { t, lang } = useTranslation();
    const image = category.screenshot && helpTopicImage(category.screenshot.topic, lang);
    return (
        <div className="md:pb-32">
            <PageHeader title={t(category.titleKey)} onBack={onBack} />
            <article className={PAGE_COLUMN + ' mt-3 space-y-8'}>
                <p className="text-sm leading-relaxed text-[var(--text)]">{t(category.introKey)}</p>
                {image && category.screenshot && (
                    <figure>
                        <img
                            src={image}
                            alt={t(category.screenshot.altKey)}
                            className="mx-auto h-auto w-full max-w-80 rounded-[var(--radius-lg)] ring-1 ring-[var(--border)]"
                        />
                    </figure>
                )}
                {category.sections.map(section => (
                    <section key={section.id} aria-labelledby={section.id}>
                        <h2 id={section.id} className="text-base font-medium text-[var(--text)]">
                            {t(section.titleKey)}
                        </h2>
                        <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">{t(section.bodyKey)}</p>
                    </section>
                ))}
            </article>
        </div>
    );
}
