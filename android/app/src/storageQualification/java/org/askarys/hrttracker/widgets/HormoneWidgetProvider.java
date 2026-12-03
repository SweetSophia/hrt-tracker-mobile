package org.askarys.hrttracker.widgets;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.text.format.DateUtils;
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

/** A read-only launcher projection. All cache and record operations run on the native storage queue. */
public final class HormoneWidgetProvider extends AppWidgetProvider {
    private static final long MAX_AGE_MS = 60 * 60_000L;
    private static final String RECORDS = "records:v1:[\"offline\",\"local\"]";
    private static final String PREFERENCES = "preferences:v1";
    private static final String DEVICE = "device-preferences:v1";
    private static final String ESTIMATE = "estimate";

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        HrtNativeStoragePlugin.refreshHormoneWidget(context.getApplicationContext(), result::finish);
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
        String hormone = estimate.getString("hormone");
        String reading = estimate.getString("reading");
        JSONArray series = estimate.optJSONArray("series");
        if (series != null && series.length() > 97) return;
        if (estimate.toString().length() > 8192) return;
        long asOf = estimate.getLong("asOf");
        if ((!mode.equals("transfem") && !mode.equals("transmasc"))
            || hormone.isEmpty() || hormone.length() > 64 || reading.isEmpty() || reading.length() > 48
            || !fresh(asOf, System.currentTimeMillis()) || !matches(estimate, records))
            return;

        NativeSecretStore store = cache(context);
        String previous = store.get(ESTIMATE);
        if (previous != null) {
            JSONObject old = new JSONObject(previous);
            if (old.optLong("asOf") >= asOf && fresh(old.optLong("asOf"), System.currentTimeMillis())
                && matches(old, records)) return;
        }
        JSONObject projection = new JSONObject()
            .put("mode", mode).put("hormone", hormone).put("reading", reading).put("asOf", asOf)
            .put("recordRevision", estimate.getLong("recordRevision"))
            .put("preferencesRevision", estimate.getLong("preferencesRevision")).put("series", series);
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
                if (fresh(cached.optLong("asOf"), System.currentTimeMillis())) {
                    // A stored projection exists only after an initialized record store has published one.
                    if (cold) records.initialize();
                    if (matches(cached, records)) visible = cached;
                }
            }
        } catch (Exception | LinkageError unavailable) {
            // A failed read must also clear the old RemoteViews. Never log the projection.
        }
        render(context, ids, visible);
    }

    private static void render(Context context, int[] ids, JSONObject estimate) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("hrttracker://overview"), context, MainActivity.class);
        PendingIntent target = PendingIntent.getActivity(context, 0, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        RemoteViews compact = new RemoteViews(context.getPackageName(), R.layout.hormone_widget_compact);
        compact.setOnClickPendingIntent(R.id.hormone_widget_root, target);
        showEstimate(context, compact, estimate);
        Bitmap graph = estimate == null ? null : HormoneWidgetGraph.draw(
            estimate.optJSONArray("series"), context.getColor(R.color.hormone_widget_line));
        if (graph == null) {
            manager.updateAppWidget(ids, compact);
            return;
        }

        RemoteViews wide = new RemoteViews(context.getPackageName(), R.layout.hormone_widget_wide);
        wide.setOnClickPendingIntent(R.id.hormone_widget_wide_root, target);
        wide.setOnClickPendingIntent(R.id.hormone_widget_root, target);
        wide.setImageViewBitmap(R.id.hormone_widget_graph, graph);
        wide.setViewVisibility(R.id.hormone_widget_graph, View.VISIBLE);
        wide.setViewVisibility(R.id.hormone_widget_history, View.VISIBLE);
        showEstimate(context, wide, estimate);
        // Full updates let the launcher release the previous graph bitmap.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            manager.updateAppWidget(ids, new RemoteViews(Map.of(
                new SizeF(110, 56), compact,
                new SizeF(HormoneWidgetGraph.WIDTH_DP, HormoneWidgetGraph.HEIGHT_DP), wide)));
        } else {
            for (int id : ids) {
                Bundle sizes = manager.getAppWidgetOptions(id);
                RemoteViews portrait = HormoneWidgetGraph.fits(sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
                    sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)) ? wide : compact;
                RemoteViews landscape = HormoneWidgetGraph.fits(sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH),
                    sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)) ? wide : compact;
                manager.updateAppWidget(id, portrait == landscape ? portrait : new RemoteViews(landscape, portrait));
            }
        }
    }

    private static void showEstimate(Context context, RemoteViews view, JSONObject estimate) {
        if (estimate != null) {
            long asOf = estimate.optLong("asOf");
            int flags = DateUtils.FORMAT_SHOW_TIME;
            if (!DateUtils.isToday(asOf)) flags |= DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_ABBREV_MONTH;
            String time = DateUtils.formatDateTime(context, asOf, flags);
            view.setTextViewText(R.id.hormone_widget_title,
                context.getString(R.string.hormone_widget_label, estimate.optString("hormone")));
            view.setTextViewText(R.id.hormone_widget_reading, estimate.optString("reading"));
            view.setTextViewText(R.id.hormone_widget_time, context.getString(R.string.hormone_widget_as_of, time));
            view.setViewVisibility(R.id.hormone_widget_time, View.VISIBLE);
        }
    }
}
