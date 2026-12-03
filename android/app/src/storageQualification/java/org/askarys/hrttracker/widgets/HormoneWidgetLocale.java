package org.askarys.hrttracker.widgets;

import android.content.Context;
import android.content.res.Configuration;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

final class HormoneWidgetLocale {
    static String resourceTag(String tag) {
        switch (tag) {
            case "zh-HK": return "yue-Hant-HK";
            case "zh-CN": case "zh-TW": case "de-DE": case "en": case "ja": case "ko":
            case "tr": case "ru": case "uk": return tag;
            default: return "";
        }
    }

    static Context localized(Context context) {
        String tag = HormoneWidgetOptions.language(context);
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
