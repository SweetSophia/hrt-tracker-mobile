package org.askarys.hrttracker.widgets;

import org.askarys.hrttracker.spike.R;

/** Surface themes and responsive breakpoints shared by the widget renderer and config activity. */
final class DoseWidgetAppearance {
    static final String LIGHT = "light";
    static final String DARK = "dark";
    static final String GLASS_LIGHT = "glass_light";
    static final String GLASS_DARK = "glass_dark";
    static final String[] THEMES = { LIGHT, DARK, GLASS_LIGHT, GLASS_DARK };

    static final int WIDE_MIN_WIDTH_DP = 210;
    static final int TALL_MIN_HEIGHT_DP = 118;

    enum LayoutMode {
        COMPACT,
        WIDE,
        TALL
    }

    static final class Style {
        final String id;
        final int backgroundRes;
        final int nameColor;
        final int timeColor;
        final int ctaBgRes;
        final int ctaTextColor;
        final int loggedBgRes;
        final int loggedTextColor;
        final int mutedBgRes;
        final int mutedTextColor;
        final int secondaryBgRes;
        final int secondaryTextColor;

        private Style(String id, int backgroundRes, int nameColor, int timeColor, int ctaBgRes, int ctaTextColor,
            int loggedBgRes, int loggedTextColor, int mutedBgRes, int mutedTextColor, int secondaryBgRes,
            int secondaryTextColor) {
            this.id = id;
            this.backgroundRes = backgroundRes;
            this.nameColor = nameColor;
            this.timeColor = timeColor;
            this.ctaBgRes = ctaBgRes;
            this.ctaTextColor = ctaTextColor;
            this.loggedBgRes = loggedBgRes;
            this.loggedTextColor = loggedTextColor;
            this.mutedBgRes = mutedBgRes;
            this.mutedTextColor = mutedTextColor;
            this.secondaryBgRes = secondaryBgRes;
            this.secondaryTextColor = secondaryTextColor;
        }
    }

    private DoseWidgetAppearance() {}

    static String normalizeTheme(String raw) {
        if (DARK.equals(raw) || GLASS_LIGHT.equals(raw) || GLASS_DARK.equals(raw))
            return raw;
        return LIGHT;
    }

    static boolean isTranslucent(String theme) {
        return GLASS_LIGHT.equals(theme) || GLASS_DARK.equals(theme);
    }

    static LayoutMode layoutModeForSize(int widthDp, int heightDp) {
        if (heightDp >= TALL_MIN_HEIGHT_DP)
            return LayoutMode.TALL;
        if (widthDp >= WIDE_MIN_WIDTH_DP)
            return LayoutMode.WIDE;
        return LayoutMode.COMPACT;
    }

    static int layoutResource(LayoutMode mode) {
        if (mode == LayoutMode.WIDE)
            return R.layout.dose_widget_wide;
        if (mode == LayoutMode.TALL)
            return R.layout.dose_widget;
        return R.layout.dose_widget_compact;
    }

    static Style styleOf(String rawTheme) {
        String theme = normalizeTheme(rawTheme);
        if (DARK.equals(theme)) {
            return new Style(DARK, R.drawable.dose_widget_bg_dark, 0xFFF5EFEA, 0xFFB0A69F,
                R.drawable.dose_widget_cta_dark, 0xFFFFFFFF, R.drawable.dose_widget_status_logged_dark, 0xFF84D3B1,
                R.drawable.dose_widget_status_muted_dark, 0xFFB5ABA4, R.drawable.dose_widget_secondary_dark,
                0xFFE6AC9B);
        }
        if (GLASS_LIGHT.equals(theme)) {
            return new Style(GLASS_LIGHT, R.drawable.dose_widget_bg_glass_light, 0xFF1B1715, 0xFF3E3530,
                R.drawable.dose_widget_cta_light, 0xFFFFFFFF, R.drawable.dose_widget_status_logged_glass_light,
                0xFF1D5D46, R.drawable.dose_widget_status_muted_glass_light, 0xFF3E3530,
                R.drawable.dose_widget_secondary_glass_light, 0xFF723425);
        }
        if (GLASS_DARK.equals(theme)) {
            return new Style(GLASS_DARK, R.drawable.dose_widget_bg_glass_dark, 0xFFFFFFFF, 0xFFD9D2CD,
                R.drawable.dose_widget_cta_dark, 0xFFFFFFFF, R.drawable.dose_widget_status_logged_glass_dark,
                0xFF9BE4C4, R.drawable.dose_widget_status_muted_glass_dark, 0xFFE6DFDA,
                R.drawable.dose_widget_secondary_glass_dark, 0xFFFFFFFF);
        }
        return new Style(LIGHT, R.drawable.dose_widget_bg_light, 0xFF2B231E, 0xFF6E5F57,
            R.drawable.dose_widget_cta_light, 0xFFFFFFFF, R.drawable.dose_widget_status_logged_light, 0xFF266B53,
            R.drawable.dose_widget_status_muted_light, 0xFF5F5149, R.drawable.dose_widget_secondary_light, 0xFF7F3D2D);
    }
}
