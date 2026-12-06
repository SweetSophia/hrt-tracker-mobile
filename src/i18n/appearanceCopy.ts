import type { ColorPalette } from '../appearance/palettes';
import type { Lang } from './translations';

type AppearanceKey =
    | 'appearance.display_mode'
    | 'appearance.color_theme'
    | 'appearance.color_theme_mono'
    | `appearance.palette.${ColorPalette}`
    | 'appearance.glass_section'
    | 'appearance.reduced_transparency'
    | 'appearance.reduced_transparency_desc'
    | 'appearance.live_preview'
    | 'appearance.preview_hint';

export const APPEARANCE_COPY: Record<Lang, Record<AppearanceKey, string>> = {
    zh: {
        'appearance.display_mode': '显示模式',
        'appearance.color_theme': '主题配色',
        'appearance.color_theme_mono': '切换到其他显示模式后，会恢复你保存的主题配色。',
        'appearance.palette.terracotta': '陶土色',
        'appearance.palette.plum': '梅紫色',
        'appearance.palette.teal': '青绿色',
        'appearance.glass_section': '玻璃质感',
        'appearance.reduced_transparency': '降低透明度',
        'appearance.reduced_transparency_desc': '使用实心卡片表面替代磨砂玻璃模糊，提升清晰度与省电效果。',
        'appearance.live_preview': '实时预览',
        'appearance.preview_hint': '磨砂玻璃层次与光晕会随主题模式和配色实时更新。',
    },
    'zh-TW': {
        'appearance.display_mode': '顯示模式',
        'appearance.color_theme': '主題配色',
        'appearance.color_theme_mono': '切換到其他顯示模式後，就會恢復你儲存的主題配色。',
        'appearance.palette.terracotta': '陶土色',
        'appearance.palette.plum': '梅紫色',
        'appearance.palette.teal': '青綠色',
        'appearance.glass_section': '玻璃質感',
        'appearance.reduced_transparency': '降低透明度',
        'appearance.reduced_transparency_desc': '以實心卡片表面取代霧面玻璃模糊，提升清晰度並節省電力。',
        'appearance.live_preview': '即時預覽',
        'appearance.preview_hint': '霧面玻璃層次與環境光暈會隨顯示模式與配色即時更新。',
    },
    yue: {
        'appearance.display_mode': '顯示模式',
        'appearance.color_theme': '主題配色',
        'appearance.color_theme_mono': '轉去其他顯示模式，就會用返你儲存嘅主題配色。',
        'appearance.palette.terracotta': '陶土色',
        'appearance.palette.plum': '梅紫色',
        'appearance.palette.teal': '青綠色',
        'appearance.glass_section': '玻璃質感',
        'appearance.reduced_transparency': '減低透明度',
        'appearance.reduced_transparency_desc': '用實色卡片取代磨砂玻璃模糊，更清晰又更慳電。',
        'appearance.live_preview': '即時預覽',
        'appearance.preview_hint': '磨砂玻璃層次同光暈會跟住顯示模式同配色即時更新。',
    },
    en: {
        'appearance.display_mode': 'Display mode',
        'appearance.color_theme': 'Color theme',
        'appearance.color_theme_mono': 'Your saved color theme returns when you switch to another display mode.',
        'appearance.palette.terracotta': 'Terracotta',
        'appearance.palette.plum': 'Plum',
        'appearance.palette.teal': 'Teal',
        'appearance.glass_section': 'Glass surfaces',
        'appearance.reduced_transparency': 'Reduce transparency',
        'appearance.reduced_transparency_desc': 'Use solid surfaces instead of frosted glass blur for extra clarity.',
        'appearance.live_preview': 'Live preview',
        'appearance.preview_hint': 'Frosted glass depth and ambient glow adapt to your display mode and color theme.',
    },
    de: {
        'appearance.display_mode': 'Darstellungsmodus',
        'appearance.color_theme': 'Farbschema',
        'appearance.color_theme_mono':
            'Wenn du zu einem anderen Darstellungsmodus wechselst, wird dein gespeichertes Farbschema wieder verwendet.',
        'appearance.palette.terracotta': 'Terrakotta',
        'appearance.palette.plum': 'Pflaumenviolett',
        'appearance.palette.teal': 'Petrol',
        'appearance.glass_section': 'Glasoberflächen',
        'appearance.reduced_transparency': 'Transparenz reduzieren',
        'appearance.reduced_transparency_desc':
            'Verwendet deckende Flächen statt Milchglas-Weichzeichnung für höhere Lesbarkeit.',
        'appearance.live_preview': 'Live-Vorschau',
        'appearance.preview_hint':
            'Milchglas-Tiefe und Hintergrundschein passen sich dem Darstellungsmodus und Farbschema an.',
    },
    ja: {
        'appearance.display_mode': '表示モード',
        'appearance.color_theme': 'カラーテーマ',
        'appearance.color_theme_mono': '別の表示モードに切り替えると、保存したカラーテーマに戻ります。',
        'appearance.palette.terracotta': 'テラコッタ',
        'appearance.palette.plum': 'プラム',
        'appearance.palette.teal': 'ティール',
        'appearance.glass_section': 'ガラス表現',
        'appearance.reduced_transparency': '透明度を下げる',
        'appearance.reduced_transparency_desc': 'すりガラスのぼかしをオフにして不透明なカードで表示します。',
        'appearance.live_preview': 'ライブプレビュー',
        'appearance.preview_hint': 'ガラスの質感と背景の光は表示モードとカラーテーマに合わせて変化します。',
    },
    ko: {
        'appearance.display_mode': '화면 모드',
        'appearance.color_theme': '색상 테마',
        'appearance.color_theme_mono': '다른 화면 모드로 바꾸면 저장한 색상 테마가 다시 적용됩니다.',
        'appearance.palette.terracotta': '테라코타',
        'appearance.palette.plum': '자두색',
        'appearance.palette.teal': '청록색',
        'appearance.glass_section': '글래스 표면',
        'appearance.reduced_transparency': '투명도 줄이기',
        'appearance.reduced_transparency_desc': '반투명 흐림 효과 대신 선명한 단색 표면을 사용합니다.',
        'appearance.live_preview': '실시간 미리보기',
        'appearance.preview_hint': '유리 질감과 배경 빛이 화면 모드와 색상 테마에 맞춰 바뀝니다.',
    },
    tr: {
        'appearance.display_mode': 'Görünüm modu',
        'appearance.color_theme': 'Renk teması',
        'appearance.color_theme_mono': 'Başka bir görünüm moduna geçtiğinizde kayıtlı renk temanız yeniden uygulanır.',
        'appearance.palette.terracotta': 'Terrakota',
        'appearance.palette.plum': 'Erik moru',
        'appearance.palette.teal': 'Petrol yeşili',
        'appearance.glass_section': 'Cam yüzeyler',
        'appearance.reduced_transparency': 'Saydamlığı azalt',
        'appearance.reduced_transparency_desc': 'Daha yüksek netlik için buzlu cam yerine düz yüzeyler kullanır.',
        'appearance.live_preview': 'Canlı önizleme',
        'appearance.preview_hint': 'Buzlu cam derinliği ve arka plan parıltısı seçtiğiniz tema ve renge uyum sağlar.',
    },
    ru: {
        'appearance.display_mode': 'Режим оформления',
        'appearance.color_theme': 'Цветовая тема',
        'appearance.color_theme_mono': 'При смене режима оформления сохранённая цветовая тема снова применится.',
        'appearance.palette.terracotta': 'Терракотовый',
        'appearance.palette.plum': 'Сливовый',
        'appearance.palette.teal': 'Сине-зелёный',
        'appearance.glass_section': 'Стеклянные поверхности',
        'appearance.reduced_transparency': 'Уменьшить прозрачность',
        'appearance.reduced_transparency_desc':
            'Использовать непрозрачные карточки вместо размытого стекла для чёткости.',
        'appearance.live_preview': 'Предпросмотр',
        'appearance.preview_hint':
            'Глубина матового стекла и фоновое свечение подстраиваются под режим и цветовую тему.',
    },
    uk: {
        'appearance.display_mode': 'Режим оформлення',
        'appearance.color_theme': 'Колірна тема',
        'appearance.color_theme_mono':
            'Збережена колірна тема повернеться після перемикання на інший режим оформлення.',
        'appearance.palette.terracotta': 'Теракотовий',
        'appearance.palette.plum': 'Сливовий',
        'appearance.palette.teal': 'Синьо-зелений',
        'appearance.glass_section': 'Скляні поверхні',
        'appearance.reduced_transparency': 'Зменшити прозорість',
        'appearance.reduced_transparency_desc': 'Використовувати суцільні поверхні замість матового скла для чіткості.',
        'appearance.live_preview': 'Попередній перегляд',
        'appearance.preview_hint': 'Глибина матового скла та фонове сяйво підлаштовуються під режим і колірну тему.',
    },
};
