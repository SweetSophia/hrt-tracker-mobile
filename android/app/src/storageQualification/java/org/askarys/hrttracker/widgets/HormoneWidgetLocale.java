package org.askarys.hrttracker.widgets;

import android.content.Context;
import android.content.res.Configuration;
import android.icu.text.SimpleDateFormat;
import android.icu.util.Calendar;
import android.icu.util.GregorianCalendar;
import android.icu.util.TimeZone;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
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

    static String estimateTimestamp(Context context, long instant) {
        Locale locale = context.getResources().getConfiguration().getLocales().get(0);
        return estimateTimestamp(locale, TimeZone.getDefault(), DateFormat.is24HourFormat(context), instant);
    }

    static String estimateTimestamp(Locale locale, TimeZone zone, boolean use24Hour, long instant) {
        String skeleton = use24Hour ? "MdHm" : "Mdhm";
        if (repeatedWallTime(instant, zone)) skeleton += "O";
        SimpleDateFormat formatter = new SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale);
        formatter.setTimeZone(zone);
        return formatter.format(new Date(instant));
    }

    private static boolean repeatedWallTime(long instant, TimeZone zone) {
        GregorianCalendar wall = new GregorianCalendar(zone);
        wall.setTimeInMillis(instant);
        int year = wall.get(Calendar.YEAR);
        int month = wall.get(Calendar.MONTH);
        int day = wall.get(Calendar.DAY_OF_MONTH);
        int hour = wall.get(Calendar.HOUR_OF_DAY);
        int minute = wall.get(Calendar.MINUTE);
        int second = wall.get(Calendar.SECOND);
        wall.clear();
        wall.setRepeatedWallTimeOption(Calendar.WALLTIME_FIRST);
        wall.set(year, month, day, hour, minute, second);
        long first = wall.getTimeInMillis();
        wall.clear();
        wall.setRepeatedWallTimeOption(Calendar.WALLTIME_LAST);
        wall.set(year, month, day, hour, minute, second);
        return first != wall.getTimeInMillis();
    }

    private HormoneWidgetLocale() {}
}
