package org.askarys.hrttracker.widgets;

import android.content.Context;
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

        private Style(Context context, String id, int backgroundRes, int nameColorRes, int timeColorRes, int ctaBgRes,
            int ctaTextColorRes, int loggedBgRes, int loggedTextColorRes, int mutedBgRes, int mutedTextColorRes,
            int secondaryBgRes, int secondaryTextColorRes) {
            this.id = id;
            this.backgroundRes = backgroundRes;
            this.nameColor = context.getColor(nameColorRes);
            this.timeColor = context.getColor(timeColorRes);
            this.ctaBgRes = ctaBgRes;
            this.ctaTextColor = context.getColor(ctaTextColorRes);
            this.loggedBgRes = loggedBgRes;
            this.loggedTextColor = context.getColor(loggedTextColorRes);
            this.mutedBgRes = mutedBgRes;
            this.mutedTextColor = context.getColor(mutedTextColorRes);
            this.secondaryBgRes = secondaryBgRes;
            this.secondaryTextColor = context.getColor(secondaryTextColorRes);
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

    static Style styleOf(Context context, String rawTheme) {
        String theme = normalizeTheme(rawTheme);
        if (DARK.equals(theme)) {
            return new Style(context, DARK, R.drawable.dose_widget_bg_dark,
                R.color.dose_widget_dark_name, R.color.dose_widget_dark_time,
                R.drawable.dose_widget_cta_dark, R.color.dose_widget_cta_text,
                R.drawable.dose_widget_status_logged_dark, R.color.dose_widget_dark_logged,
                R.drawable.dose_widget_status_muted_dark, R.color.dose_widget_dark_muted,
                R.drawable.dose_widget_secondary_dark, R.color.dose_widget_dark_secondary);
        }
        if (GLASS_LIGHT.equals(theme)) {
            return new Style(context, GLASS_LIGHT, R.drawable.dose_widget_bg_glass_light,
                R.color.dose_widget_glass_light_name, R.color.dose_widget_glass_light_time,
                R.drawable.dose_widget_cta_light, R.color.dose_widget_cta_text,
                R.drawable.dose_widget_status_logged_glass_light, R.color.dose_widget_glass_light_logged,
                R.drawable.dose_widget_status_muted_glass_light, R.color.dose_widget_glass_light_muted,
                R.drawable.dose_widget_secondary_glass_light, R.color.dose_widget_glass_light_secondary);
        }
        if (GLASS_DARK.equals(theme)) {
            return new Style(context, GLASS_DARK, R.drawable.dose_widget_bg_glass_dark,
                R.color.dose_widget_glass_dark_name, R.color.dose_widget_glass_dark_time,
                R.drawable.dose_widget_cta_dark, R.color.dose_widget_cta_text,
                R.drawable.dose_widget_status_logged_glass_dark, R.color.dose_widget_glass_dark_logged,
                R.drawable.dose_widget_status_muted_glass_dark, R.color.dose_widget_glass_dark_muted,
                R.drawable.dose_widget_secondary_glass_dark, R.color.dose_widget_glass_dark_secondary);
        }
        return new Style(context, LIGHT, R.drawable.dose_widget_bg_light,
            R.color.dose_widget_light_name, R.color.dose_widget_light_time,
            R.drawable.dose_widget_cta_light, R.color.dose_widget_cta_text,
            R.drawable.dose_widget_status_logged_light, R.color.dose_widget_light_logged,
            R.drawable.dose_widget_status_muted_light, R.color.dose_widget_light_muted,
            R.drawable.dose_widget_secondary_light, R.color.dose_widget_light_secondary);
    }
}
