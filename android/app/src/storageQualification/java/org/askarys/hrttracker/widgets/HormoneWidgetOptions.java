package org.askarys.hrttracker.widgets;

import android.content.Context;
import android.content.SharedPreferences;
import org.askarys.hrttracker.spike.R;

final class HormoneWidgetOptions {
    static final String DEFAULT_THEME = "app_default";
    static final String AUTO = "auto";
    static final String[] THEMES = {
        DEFAULT_THEME, DoseWidgetAppearance.LIGHT, DoseWidgetAppearance.DARK,
        DoseWidgetAppearance.GLASS_LIGHT, DoseWidgetAppearance.GLASS_DARK,
    };

    enum Source {
        AUTOMATIC(AUTO, R.string.hormone_widget_auto, false),
        ESTRADIOL("estradiol", R.string.hormone_widget_estradiol, false),
        TESTOSTERONE("testosterone", R.string.hormone_widget_testosterone, false),
        CYPROTERONE("cyproterone", R.string.hormone_widget_cyproterone, false),
        ESTRADIOL_LAB("estradiol-lab", R.string.hormone_widget_estradiol_lab, true),
        TESTOSTERONE_LAB("testosterone-lab", R.string.hormone_widget_testosterone_lab, true);

        final String key;
        final int label;
        final boolean lab;

        Source(String key, int label, boolean lab) {
            this.key = key;
            this.label = label;
            this.lab = lab;
        }

        static Source read(String key) {
            for (Source source : values()) if (source.key.equals(key)) return source;
            return AUTOMATIC;
        }

        Source resolve(String mode) {
            if (this != AUTOMATIC) return this;
            if ("transfem".equals(mode)) return ESTRADIOL;
            if ("transmasc".equals(mode)) return TESTOSTERONE;
            return AUTOMATIC;
        }

        boolean availableIn(String mode) {
            return lab || (this == TESTOSTERONE && "transmasc".equals(mode))
                || ((this == ESTRADIOL || this == CYPROTERONE) && "transfem".equals(mode));
        }
    }

    final Source source;
    final String theme;

    HormoneWidgetOptions(Source source, String theme) {
        this.source = source;
        this.theme = normalizeTheme(theme);
    }

    private static SharedPreferences preferences(Context context) {
        // Only display choices and the app language are kept here. Readings use encrypted storage.
        return context.getSharedPreferences("hormone-widget-options", Context.MODE_PRIVATE);
    }

    static String language(Context context) {
        return preferences(context).getString("locale", "");
    }

    static boolean setLanguage(Context context, String locale) {
        if (locale.isEmpty() || locale.equals(language(context))) return false;
        SharedPreferences options = preferences(context);
        options.edit().putString("locale", locale).apply();
        return true;
    }

    static HormoneWidgetOptions readSaved(Context context, int id) {
        SharedPreferences options = preferences(context);
        String key = options.getString("source-" + id, null);
        Source source = Source.read(key);
        if (!source.key.equals(key)) return null;
        return new HormoneWidgetOptions(source, options.getString("theme-" + id, DEFAULT_THEME));
    }

    void save(Context context, int id) {
        preferences(context).edit().putString("source-" + id, source.key).putString("theme-" + id, theme).apply();
    }

    static void remove(Context context, int[] ids) {
        SharedPreferences.Editor editor = preferences(context).edit();
        for (int id : ids) editor.remove("source-" + id).remove("theme-" + id);
        editor.apply();
    }

    static String normalizeTheme(String raw) {
        for (String theme : THEMES) if (theme.equals(raw)) return theme;
        return DEFAULT_THEME;
    }

    static int themeLabel(String theme) {
        switch (theme) {
            case DoseWidgetAppearance.LIGHT: return R.string.widget_theme_light;
            case DoseWidgetAppearance.DARK: return R.string.widget_theme_dark;
            case DoseWidgetAppearance.GLASS_LIGHT: return R.string.widget_theme_glass_light;
            case DoseWidgetAppearance.GLASS_DARK: return R.string.widget_theme_glass_dark;
            default: return R.string.hormone_widget_default_theme;
        }
    }
}
