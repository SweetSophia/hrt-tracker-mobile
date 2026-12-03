package org.askarys.hrttracker.widgets;

import android.content.Context;
import android.content.res.Configuration;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

final class HormoneWidgetLocale {
    // Language codes stored in portable preferences before projections carried a locale tag.
    static String fromStoredLanguage(String language) {
        switch (language) {
            case "": case "zh": return "zh-CN";
            case "yue": return "zh-HK";
            case "de": return "de-DE";
            case "zh-TW": case "ja": case "ko": case "tr": case "ru": case "uk": return language;
            default: return "en";
        }
    }

    static String resourceTag(String tag) {
        switch (tag) {
            case "zh-HK": return "yue-Hant-HK";
            case "zh-CN": case "zh-TW": case "de-DE": case "en": case "ja": case "ko":
            case "tr": case "ru": case "uk": return tag;
            default: return "";
        }
    }

    static Context localized(Context context) {
        return localized(context, HormoneWidgetOptions.language(context));
    }

    static Context localized(Context context, String tag) {
        if (tag.isEmpty()) return context;
        Configuration config = new Configuration(context.getResources().getConfiguration());
        config.setLocale(Locale.forLanguageTag(tag));
        return context.createConfigurationContext(config);
    }

    static String timestamp(Context context, long asOf) {
        Locale locale = context.getResources().getConfiguration().getLocales().get(0);
        String skeleton = DateFormat.is24HourFormat(context) ? "Hm" : "hm";
        if (!DateUtils.isToday(asOf)) skeleton = "yMd" + skeleton;
        return new SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(new Date(asOf));
    }

    private HormoneWidgetLocale() {}
}
