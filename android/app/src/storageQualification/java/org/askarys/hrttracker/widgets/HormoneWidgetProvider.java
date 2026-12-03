package org.askarys.hrttracker.widgets;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateUtils;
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

    private static boolean matches(JSONObject estimate, EncryptedRecordStore records) throws Exception {
        return estimate.getLong("recordRevision") == records.revision(RECORDS)
            && estimate.getLong("preferencesRevision") == records.revision(PREFERENCES)
            && estimate.getString("mode").equals(records.read(DEVICE).entries.getOrDefault("hrt-mode", "transfem"));
    }

    public static void publish(Context context, JSONObject estimate, EncryptedRecordStore records) throws Exception {
        int[] ids = widgets(context);
        if (ids.length == 0) return;
        String mode = estimate.getString("mode");
        long publishedAt = estimate.getLong("publishedAt");
        if ((!mode.equals("transfem") && !mode.equals("transmasc"))
            || !fresh(publishedAt, System.currentTimeMillis())
            || estimate.toString().length() > 24576 || !matches(estimate, records))
            return;

        NativeSecretStore store = cache(context);
        String previous = store.get(ESTIMATE);
        if (previous != null) {
            JSONObject old = new JSONObject(previous);
            long previousTime = old.optLong("publishedAt");
            if (previousTime > publishedAt && fresh(previousTime, System.currentTimeMillis())
                && matches(old, records)) return;
        }
        JSONObject readings = new JSONObject();
        JSONObject incoming = estimate.getJSONObject("readings");
        for (HormoneWidgetOptions.Source source : HormoneWidgetOptions.Source.values()) {
            JSONObject reading = incoming.optJSONObject(source.key);
            if (!source.availableIn(mode) || reading == null) continue;
            long asOf = reading.optLong("asOf");
            String value = reading.optString("reading");
            if (asOf <= 0 || asOf > publishedAt || value.isEmpty() || value.length() > 48) continue;
            JSONArray series = reading.optJSONArray("series");
            JSONObject entry = new JSONObject().put("reading", value).put("asOf", asOf);
            if (!source.lab && HormoneWidgetGraph.valid(series)) entry.put("series", series);
            readings.put(source.key, entry);
        }
        JSONObject projection = new JSONObject().put("mode", mode).put("publishedAt", publishedAt)
            .put("recordRevision", estimate.getLong("recordRevision"))
            .put("preferencesRevision", estimate.getLong("preferencesRevision")).put("readings", readings);
        store.set(ESTIMATE, projection.toString());
        render(context, ids, projection);
    }

    public static void refresh(Context context, EncryptedRecordStore records, boolean cold) {
        int[] ids = widgets(context);
        if (ids.length == 0) {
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

    private static void render(Context context, int[] ids, JSONObject estimate) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("hrttracker://overview"), context, MainActivity.class);
        PendingIntent target = PendingIntent.getActivity(context, 0, open, FLAGS);
        final long now = System.currentTimeMillis();
        for (int id : ids) {
            HormoneWidgetOptions options = HormoneWidgetOptions.read(context, id);
            HormoneWidgetOptions.Source source = options.source.resolve(estimate == null ? "" : estimate.optString("mode"));
            boolean unsupported = estimate != null && !source.availableIn(estimate.optString("mode"));
            JSONObject reading = readingFor(estimate, source);
            if (reading != null) {
                long asOf = reading.optLong("asOf");
                if (source.lab ? asOf <= 0 || asOf > now : !fresh(asOf, now)) reading = null;
            }

            DoseWidgetAppearance.Style style = HormoneWidgetOptions.DEFAULT_THEME.equals(options.theme)
                ? null : DoseWidgetAppearance.styleOf(context, options.theme);
            PendingIntent settings = PendingIntent.getActivity(context, id,
                configure(context, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), FLAGS);
            RemoteViews compact = layout(context, false, source, reading, unsupported, style, target, settings);
            Bitmap graph = reading == null || source.lab ? null : HormoneWidgetGraph.draw(
                reading.optJSONArray("series"),
                style == null ? context.getColor(R.color.hormone_widget_line) : style.nameColor);
            if (graph == null) {
                manager.updateAppWidget(id, compact);
                continue;
            }
            RemoteViews wide = layout(context, true, source, reading, unsupported, style, target, settings);
            wide.setImageViewBitmap(R.id.hormone_widget_graph, graph);
            wide.setViewVisibility(R.id.hormone_widget_graph, View.VISIBLE);
            wide.setViewVisibility(R.id.hormone_widget_history, View.VISIBLE);
            // Full updates let the launcher release the previous graph bitmap.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                manager.updateAppWidget(id, new RemoteViews(Map.of(
                    new SizeF(110, 56), compact,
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
    }

    private static RemoteViews layout(Context context, boolean wide, HormoneWidgetOptions.Source source,
        JSONObject reading, boolean unsupported, DoseWidgetAppearance.Style style, PendingIntent open, PendingIntent settings) {
        RemoteViews view = new RemoteViews(context.getPackageName(),
            wide ? R.layout.hormone_widget_wide : R.layout.hormone_widget_compact);
        view.setOnClickPendingIntent(R.id.hormone_widget_root, open);
        view.setOnClickPendingIntent(R.id.hormone_widget_settings, settings);
        if (wide) {
            view.setOnClickPendingIntent(R.id.hormone_widget_wide_root, open);
            view.setInt(R.id.hormone_widget_root, "setBackgroundColor", Color.TRANSPARENT);
        }
        if (style != null) {
            view.setInt(wide ? R.id.hormone_widget_wide_root : R.id.hormone_widget_root,
                "setBackgroundResource", style.backgroundRes);
            view.setTextColor(R.id.hormone_widget_title, style.nameColor);
            view.setTextColor(R.id.hormone_widget_reading, style.nameColor);
            view.setTextColor(R.id.hormone_widget_settings, style.nameColor);
            view.setTextColor(R.id.hormone_widget_time, style.timeColor);
            if (wide) view.setTextColor(R.id.hormone_widget_history, style.timeColor);
        }
        if (source != HormoneWidgetOptions.Source.AUTOMATIC)
            view.setTextViewText(R.id.hormone_widget_title, context.getString(source.label));
        if (reading != null) {
            long asOf = reading.optLong("asOf");
            int flags = DateUtils.FORMAT_SHOW_TIME;
            if (!DateUtils.isToday(asOf)) flags |= DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_SHOW_YEAR;
            String time = DateUtils.formatDateTime(context, asOf, flags);
            view.setTextViewText(R.id.hormone_widget_reading, reading.optString("reading"));
            view.setTextViewText(R.id.hormone_widget_time,
                context.getString(source.lab ? R.string.hormone_widget_measured : R.string.hormone_widget_as_of, time));
            view.setViewVisibility(R.id.hormone_widget_time, View.VISIBLE);
        } else if (unsupported) {
            view.setTextViewText(R.id.hormone_widget_reading, context.getString(R.string.hormone_widget_unavailable));
        } else if (source.lab) {
            view.setTextViewText(R.id.hormone_widget_reading, context.getString(R.string.hormone_widget_no_lab));
        }
        return view;
    }
}
