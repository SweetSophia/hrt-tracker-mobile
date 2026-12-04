package org.askarys.hrttracker.widgets;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Map;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.askarys.hrttracker.storage.EncryptedRecordStore;
import org.askarys.hrttracker.storage.HrtNativeStoragePlugin;
import org.askarys.hrttracker.storage.NativeSecretStore;
import org.json.JSONArray;
import org.json.JSONObject;

/** Read-only launcher projection. Cache and record operations run on the native storage queue. */
public final class HormoneWidgetProvider extends AppWidgetProvider {
    private static final long MAX_AGE_MS = 60 * 60_000L;
    static final int WIDTH_DP = 200;
    static final int HEIGHT_DP = 184;
    private static final String EXPIRY = "org.askarys.hrttracker.HORMONE_WIDGET_EXPIRY";
    private static final String RECORDS = "records:v1:[\"offline\",\"local\"]";
    private static final String PREFERENCES = "preferences:v1";
    private static final String DEVICE = "device-preferences:v1";
    private static final String ESTIMATE = "estimate";
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;

    @Override public void onReceive(Context context, Intent intent) {
        if (AppWidgetManager.ACTION_APPWIDGET_DELETED.equals(intent.getAction())) {
            int[] ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
            if (ids != null) {
                HormoneWidgetOptions.remove(context, ids);
            } else {
                int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
                if (id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                    HormoneWidgetOptions.remove(context, new int[] { id });
                }
            }
        }
        PendingResult result = goAsync();
        HrtNativeStoragePlugin.refreshHormoneWidget(context.getApplicationContext(), result::finish);
    }

    static boolean owns(Context context, int id) {
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(context).getAppWidgetInfo(id);
        return info != null && new ComponentName(context, HormoneWidgetProvider.class).equals(info.provider);
    }

    static Intent configure(Context context, int id) {
        return new Intent(context, HormoneWidgetConfigure.class)
            .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
    }

    private static NativeSecretStore cache(Context context) {
        return new NativeSecretStore(context, "hormone-widget");
    }

    private static int[] widgets(Context context) {
        return AppWidgetManager.getInstance(context)
            .getAppWidgetIds(new ComponentName(context, HormoneWidgetProvider.class));
    }

    static boolean fresh(long asOf, long now) {
        return asOf > 0 && asOf <= now && now - asOf < MAX_AGE_MS;
    }

    static long expiryFor(long asOf, long now, boolean measured) {
        return !measured && fresh(asOf, now) ? asOf + MAX_AGE_MS : Long.MAX_VALUE;
    }

    public static void updateLanguage(Context context, String tag, EncryptedRecordStore records) {
        if (HormoneWidgetOptions.setLanguage(context, HormoneWidgetLocale.resourceTag(tag))) {
            refresh(context, records, false);
        }
    }

    private static boolean matches(JSONObject estimate, EncryptedRecordStore records) throws Exception {
        return estimate.getLong("recordRevision") == records.revision(RECORDS)
            && estimate.getLong("preferencesRevision") == records.revision(PREFERENCES)
            && estimate.getString("mode").equals(records.read(DEVICE).entries.getOrDefault("hrt-mode", "transfem"));
    }

    public static void publish(Context context, JSONObject estimate, EncryptedRecordStore records) throws Exception {
        String mode = estimate.getString("mode");
        long publishedAt = estimate.getLong("publishedAt");
        long now = System.currentTimeMillis();
        String locale = estimate.optString("locale");
        int[] ids = widgets(context);
        if (ids.length == 0 || HormoneWidgetLocale.resourceTag(locale).isEmpty()) return;
        if ((!mode.equals("transfem") && !mode.equals("transmasc"))
            || !fresh(publishedAt, now)
            || estimate.toString().length() > 24576 || !matches(estimate, records))
            return;

        NativeSecretStore store = cache(context);
        String previous = store.get(ESTIMATE);
        JSONObject old = previous == null ? null : new JSONObject(previous);
        if (old != null && old.optLong("publishedAt") > publishedAt
            && fresh(old.optLong("publishedAt"), now) && matches(old, records)) return;

        String legacyLocale = "";
        if (old != null && !old.has("locale") && !estimate.optBoolean("modelReady", true)) {
            var preferences = records.read(PREFERENCES);
            if (old.optLong("preferencesRevision", -1) == preferences.revision) {
                legacyLocale = HormoneWidgetLocale.fromStoredLanguage(preferences.entries.getOrDefault("hrt-lang", ""));
            }
        }
        JSONObject readings = projectReadings(estimate, old, now, legacyLocale);
        JSONObject projection = new JSONObject().put("mode", mode).put("publishedAt", publishedAt)
            .put("recordRevision", estimate.getLong("recordRevision"))
            .put("preferencesRevision", estimate.getLong("preferencesRevision"))
            .put("modelReady", estimate.optBoolean("modelReady"))
            .put("locale", locale).put("readings", readings);
        store.set(ESTIMATE, projection.toString());
        render(context, ids, projection);
    }

    static JSONObject projectReadings(JSONObject update, JSONObject old, long now, String legacyLocale) throws Exception {
        String mode = update.getString("mode");
        long publishedAt = update.getLong("publishedAt");
        boolean keepEstimates = !update.optBoolean("modelReady", true) && old != null
            && mode.equals(old.optString("mode"))
            && update.getLong("recordRevision") == old.optLong("recordRevision", -1)
            && update.getLong("preferencesRevision") == old.optLong("preferencesRevision", -1)
            && update.optString("locale").equals(old.optString("locale", legacyLocale));

        JSONObject readings = new JSONObject();
        JSONObject incoming = update.getJSONObject("readings");
        for (HormoneWidgetOptions.Source source : HormoneWidgetOptions.Source.values()) {
            if (!source.availableIn(mode)) continue;
            JSONObject reading = incoming.optJSONObject(source.key);
            if (keepEstimates && !source.lab && reading == null) {
                JSONObject previous = readingFor(old, source);
                if (previous != null && fresh(previous.optLong("asOf"), now)) reading = previous;
            }
            if (reading == null) continue;
            long asOf = reading.optLong("asOf");
            String value = reading.optString("reading");
            if (asOf <= 0 || asOf > publishedAt || value.isEmpty() || value.length() > 48) continue;
            JSONArray series = reading.optJSONArray("series");
            JSONObject entry = new JSONObject().put("reading", value).put("asOf", asOf);
            if (!source.lab && HormoneWidgetGraph.valid(series)) entry.put("series", series);
            readings.put(source.key, entry);
        }
        return readings;
    }

    public static void refresh(Context context, EncryptedRecordStore records, boolean cold) {
        int[] ids = widgets(context);
        if (ids.length == 0) {
            scheduleRefresh(context, Long.MAX_VALUE);
            if (cold) {
                try { cache(context).remove(ESTIMATE); } catch (Exception ignored) { /* Nothing is displayed. */ }
            }
            return;
        }
        JSONObject visible = null;
        try {
            String saved = cache(context).get(ESTIMATE);
            if (saved != null) {
                JSONObject cached = new JSONObject(saved);
                // The old single-estimate cache has the same revision fields and is read as Automatic.
                if (cold) records.initialize();
                if (matches(cached, records)) visible = cached;
            }
        } catch (Exception | LinkageError unavailable) {
            // A failed read must also clear the old RemoteViews. Never log the projection.
        }
        render(context, ids, visible);
    }

    static JSONObject readingFor(JSONObject estimate, HormoneWidgetOptions.Source source) {
        if (estimate == null) return null;
        String mode = estimate.optString("mode");
        if (!source.availableIn(mode)) return null;
        JSONObject readings = estimate.optJSONObject("readings");
        if (readings != null) return readings.optJSONObject(source.key);
        if (source == HormoneWidgetOptions.Source.AUTOMATIC.resolve(mode) && estimate.has("reading")) return estimate;
        return null;
    }

    record EmptyState(int label, long nextRefresh) {
        EmptyState(int label) { this(label, Long.MAX_VALUE); }
    }

    static EmptyState emptyState(JSONObject projection, HormoneWidgetOptions.Source source, long now) {
        if (projection == null) return new EmptyState(R.string.hormone_widget_refresh);
        if (!source.availableIn(projection.optString("mode"))) return new EmptyState(R.string.hormone_widget_unavailable);
        if (source.lab) return new EmptyState(R.string.hormone_widget_no_lab);
        if (projection.optBoolean("modelReady") && readingFor(projection, source) == null) {
            long expiry = expiryFor(projection.optLong("publishedAt"), now, false);
            if (expiry != Long.MAX_VALUE) return new EmptyState(R.string.hormone_widget_no_estimate, expiry);
        }
        return new EmptyState(R.string.hormone_widget_refresh);
    }

    private static void render(Context context, int[] ids, JSONObject estimate) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        String tag = estimate == null ? "" : HormoneWidgetLocale.resourceTag(estimate.optString("locale"));
        Context localized = tag.isEmpty() ? HormoneWidgetLocale.localized(context)
            : HormoneWidgetLocale.localized(context, tag);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("hrttracker://overview"), context, MainActivity.class);
        PendingIntent target = PendingIntent.getActivity(context, 0, open, FLAGS);
        final long now = System.currentTimeMillis();
        long next = Long.MAX_VALUE;
        for (int id : ids) {
            PendingIntent settings = PendingIntent.getActivity(context, id,
                configure(context, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK), FLAGS);
            HormoneWidgetOptions options = HormoneWidgetOptions.readSaved(context, id);
            if (options == null) {
                manager.updateAppWidget(id, setupLayout(localized, settings));
                continue;
            }
            HormoneWidgetOptions.Source source = options.source.resolve(estimate == null ? "" : estimate.optString("mode"));
            JSONObject reading = readingFor(estimate, source);
            if (reading != null) {
                long asOf = reading.optLong("asOf");
                if (source.lab ? asOf <= 0 || asOf > now : !fresh(asOf, now)) reading = null;
                else next = Math.min(next, expiryFor(asOf, now, source.lab));
            }

            DoseWidgetAppearance.Style style = HormoneWidgetOptions.DEFAULT_THEME.equals(options.theme)
                ? null : DoseWidgetAppearance.styleOf(context, options.theme);
            EmptyState empty = emptyState(estimate, source, now);
            next = Math.min(next, empty.nextRefresh());
            RemoteViews compact = layout(localized, false, source, reading, empty.label(), style, target, settings);
            JSONArray series = reading == null || source.lab ? null : reading.optJSONArray("series");
            int graphColor = followsHostTheme(style) ? Color.WHITE
                : style == null ? context.getColor(R.color.hormone_widget_line) : style.nameColor;
            Bitmap graph = HormoneWidgetGraph.draw(series, graphColor);
            if (graph == null) {
                manager.updateAppWidget(id, compact);
                continue;
            }
            RemoteViews wide = layout(localized, true, source, reading, empty.label(), style, target, settings);
            bindGraph(localized, wide, graph, series, style);
            // Full updates let the launcher release the previous graph bitmap.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                manager.updateAppWidget(id, new RemoteViews(Map.of(
                    new SizeF(WIDTH_DP, HEIGHT_DP), compact,
                    new SizeF(HormoneWidgetGraph.WIDTH_DP, HormoneWidgetGraph.HEIGHT_DP), wide)));
            } else {
                Bundle sizes = manager.getAppWidgetOptions(id);
                RemoteViews portrait = HormoneWidgetGraph.fits(sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
                    sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)) ? wide : compact;
                RemoteViews landscape = HormoneWidgetGraph.fits(sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH),
                    sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)) ? wide : compact;
                manager.updateAppWidget(id, portrait == landscape ? portrait : new RemoteViews(landscape, portrait));
            }
        }
        scheduleRefresh(context, next);
    }

    static RemoteViews setupLayout(Context context, PendingIntent settings) {
        return layout(context, false, HormoneWidgetOptions.Source.AUTOMATIC, null, R.string.hormone_widget_settings,
            null, settings, settings);
    }

    private static boolean followsHostTheme(DoseWidgetAppearance.Style style) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && style == null;
    }

    static void bindGraph(Context context, RemoteViews view, Bitmap graph, JSONArray series,
        DoseWidgetAppearance.Style style) {
        view.setImageViewBitmap(R.id.hormone_widget_graph, graph);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            view.setColorStateList(R.id.hormone_widget_graph, "setImageTintList",
                followsHostTheme(style) ? R.color.hormone_widget_line : 0);
        }
        view.setContentDescription(R.id.hormone_widget_graph,
            context.getString(R.string.hormone_widget_history) + "\n"
                + context.getText(HormoneWidgetGraph.description(series)));
        view.setViewVisibility(R.id.hormone_widget_graph, View.VISIBLE);
        view.setViewVisibility(R.id.hormone_widget_history, View.VISIBLE);
    }

    private static int background(Context context, DoseWidgetAppearance.Style style) {
        if (style != null) return style.backgroundRes;
        if (followsHostTheme(style)) return R.drawable.hormone_widget_background;
        // Older hosts can replay only resolved text colors. Keep the matching surface with them.
        int mode = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES ? R.drawable.hormone_widget_background_legacy_dark
            : R.drawable.hormone_widget_background_legacy_light;
    }

    private static void setTextColor(RemoteViews view, int id, int color, DoseWidgetAppearance.Style style) {
        if (followsHostTheme(style)) view.setColor(id, "setTextColor", R.color.hormone_widget_text);
        else view.setTextColor(id, color);
    }

    private static void scheduleRefresh(Context context, long next) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent expiry = PendingIntent.getBroadcast(context, 0,
            new Intent(context, HormoneWidgetProvider.class).setAction(EXPIRY), FLAGS);
        if (next == Long.MAX_VALUE) {
            alarms.cancel(expiry);
            return;
        }
        // A widget can update while the device is awake. Periodic updates also recheck freshness.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC, next, expiry);
                return;
            } catch (SecurityException revoked) { /* Exact-alarm access changed since the check. */ }
        }
        alarms.set(AlarmManager.RTC, next, expiry);
    }

    static RemoteViews layout(Context context, boolean wide, HormoneWidgetOptions.Source source,
        JSONObject reading, int emptyLabel, DoseWidgetAppearance.Style style, PendingIntent open, PendingIntent settings) {
        RemoteViews view = new RemoteViews(context.getPackageName(),
            wide ? R.layout.hormone_widget_wide : R.layout.hormone_widget_compact);
        view.setOnClickPendingIntent(R.id.hormone_widget_root, open);
        view.setOnClickPendingIntent(R.id.hormone_widget_settings, settings);
        if (wide) {
            view.setOnClickPendingIntent(R.id.hormone_widget_wide_root, open);
            view.setInt(R.id.hormone_widget_root, "setBackgroundColor", Color.TRANSPARENT);
        }
        int nameColor = style == null ? context.getColor(R.color.hormone_widget_text) : style.nameColor;
        int timeColor = style == null ? nameColor : style.timeColor;
        int surface = wide ? R.id.hormone_widget_wide_root : R.id.hormone_widget_root;
        if (followsHostTheme(style)) {
            // A reused host view skips loading a background if its resource ID is unchanged.
            view.setInt(surface, "setBackgroundResource", 0);
        }
        view.setInt(surface, "setBackgroundResource", background(context, style));
        setTextColor(view, R.id.hormone_widget_title, nameColor, style);
        setTextColor(view, R.id.hormone_widget_reading, nameColor, style);
        setTextColor(view, R.id.hormone_widget_status, nameColor, style);
        setTextColor(view, R.id.hormone_widget_settings, nameColor, style);
        setTextColor(view, R.id.hormone_widget_time, timeColor, style);
        view.setContentDescription(R.id.hormone_widget_settings, context.getText(R.string.hormone_widget_settings));
        if (wide) {
            setTextColor(view, R.id.hormone_widget_history, timeColor, style);
            view.setTextViewText(R.id.hormone_widget_history, context.getText(R.string.hormone_widget_history));
        }
        int title = source == HormoneWidgetOptions.Source.AUTOMATIC ? R.string.hormone_widget_name : source.label;
        view.setTextViewText(R.id.hormone_widget_title, context.getText(title));
        view.setViewVisibility(R.id.hormone_widget_reading, reading == null ? View.GONE : View.VISIBLE);
        view.setViewVisibility(R.id.hormone_widget_status, reading == null ? View.VISIBLE : View.GONE);
        if (reading != null) {
            long asOf = reading.optLong("asOf");
            view.setTextViewText(R.id.hormone_widget_reading, reading.optString("reading"));
            view.setTextViewText(R.id.hormone_widget_status, "");
            if (source.lab) {
                view.setTextViewText(R.id.hormone_widget_time, context.getString(R.string.hormone_widget_measured,
                    HormoneWidgetLocale.timestamp(context, asOf)));
                view.setContentDescription(R.id.hormone_widget_time, null);
            } else {
                String deadline = context.getString(R.string.hormone_widget_refresh_after,
                    HormoneWidgetLocale.estimateTimestamp(context, asOf + MAX_AGE_MS));
                String sampleTime = context.getString(R.string.hormone_widget_as_of,
                    HormoneWidgetLocale.estimateTimestamp(context, asOf));
                view.setTextViewText(R.id.hormone_widget_time, deadline);
                view.setContentDescription(R.id.hormone_widget_time, sampleTime + "\n" + deadline);
            }
            view.setViewVisibility(R.id.hormone_widget_time, View.VISIBLE);
        } else {
            view.setTextViewText(R.id.hormone_widget_status, context.getText(emptyLabel));
            view.setTextViewText(R.id.hormone_widget_reading, "");
            view.setTextViewText(R.id.hormone_widget_time, "");
            view.setContentDescription(R.id.hormone_widget_time, null);
            view.setViewVisibility(R.id.hormone_widget_time, View.GONE);
        }
        return view;
    }
}
