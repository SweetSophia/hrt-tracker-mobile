package org.askarys.hrttracker.widgets;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Calendar;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONObject;

public final class DoseWidgetProvider extends AppWidgetProvider {
    static final String BOUNDARY = "org.askarys.hrttracker.WIDGET_BOUNDARY";
    static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
    static String text(JSONObject snapshot, String key, String fallback) {
        JSONObject labels = snapshot.optJSONObject("labels");
        return labels == null ? fallback : labels.optString(key, fallback);
    }
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        // Widget updates, resize, deletion, calendar changes, and our private boundary alarm all render from current
        // data.
        if (action == null)
            return;
        PendingResult result = goAsync();
        DoseWidgetState.IO.execute(() -> {
            try {
                if (AppWidgetManager.ACTION_APPWIDGET_DELETED.equals(action)) {
                    DoseWidgetState state = new DoseWidgetState(context);
                    int[] ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
                    if (ids != null)
                        for (int id : ids) state.remove(id);
                    int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
                    if (id > 0)
                        state.remove(id);
                }
                refresh(context);
            } catch (Exception unavailable) { /* Another system update can retry an unavailable Keystore. */
            } finally {
                result.finish();
            }
        });
    }
    static void refresh(Context context) throws Exception {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, DoseWidgetProvider.class));
        DoseWidgetState state = new DoseWidgetState(context);
        JSONObject snap = ids.length == 0 ? new JSONObject() : state.snapshot();
        long now = System.currentTimeMillis();
        Calendar midnight = Calendar.getInstance();
        midnight.setTimeInMillis(now);
        midnight.add(Calendar.DAY_OF_MONTH, 1);
        midnight.set(Calendar.HOUR_OF_DAY, 0);
        midnight.set(Calendar.MINUTE, 0);
        midnight.set(Calendar.SECOND, 0);
        midnight.set(Calendar.MILLISECOND, 0);
        long next = midnight.getTimeInMillis();
        for (int id : ids) {
            JSONObject binding = state.binding(id);
            JSONObject item = DoseWidgetState.item(snap, binding.optString("key"));
            String time = binding.optString("time");
            boolean configured = DoseWidgetState.hasTime(item, time);
            JSONObject row = configured ? DoseWidgetState.row(item, time, now) : null;
            RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.dose_widget);
            view.setTextViewText(
                R.id.widget_name, configured ? item.optString("label") : context.getString(R.string.widget_name));
            view.setTextViewText(R.id.widget_time, configured ? time : "");
            String primary = row != null ? DoseWidgetState.primary(row, now) : configured ? "open" : "configure";
            view.setTextViewText(R.id.widget_primary,
                text(snap, primary,
                    context.getString("configure".equals(primary) ? R.string.widget_choose : R.string.widget_open)));
            view.setOnClickPendingIntent(R.id.widget_primary, null);
            view.setOnClickPendingIntent(R.id.widget_name, configure(context, id));
            if ("configure".equals(primary))
                view.setOnClickPendingIntent(R.id.widget_primary, configure(context, id));
            else if ("open".equals(primary) || "upcoming".equals(primary))
                view.setOnClickPendingIntent(R.id.widget_primary, open(context));
            else if ("log".equals(primary) || "review".equals(primary))
                view.setOnClickPendingIntent(R.id.widget_primary, tap(context, id, binding, row, primary));
            boolean logged = "logged".equals(primary);
            secondary(
                context, view, id, binding, row, snap, R.id.widget_undo, "undo", logged && row.optBoolean("undoable"));
            secondary(context, view, id, binding, row, snap, R.id.widget_edit, "edit", logged);
            manager.updateAppWidget(id, view);
            if (row != null) {
                for (String field : new String[] {"ms", "reviewAt"}) {
                    long edge = row.optLong(field);
                    if (edge > now)
                        next = Math.min(next, edge);
                }
            }
        }
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms != null) {
            PendingIntent boundary = PendingIntent.getBroadcast(
                context, 0, new Intent(context, DoseWidgetProvider.class).setAction(BOUNDARY), FLAGS);
            if (ids.length == 0)
                alarms.cancel(boundary);
            else
                alarms.set(AlarmManager.RTC, next, boundary);
        }
    }
    private static void secondary(Context c, RemoteViews v, int id, JSONObject binding, JSONObject row, JSONObject snap,
        int target, String kind, boolean visible) {
        v.setViewVisibility(target, visible ? View.VISIBLE : View.GONE);
        v.setTextViewText(target, text(snap, kind, ""));
        v.setOnClickPendingIntent(target, visible ? tap(c, id, binding, row, kind) : null);
    }
    static PendingIntent configure(Context c, int id) {
        Intent intent = new Intent(c, DoseWidgetConfigure.class)
                            .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
                            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getActivity(c, id, intent, FLAGS);
    }
    private static PendingIntent open(Context c) {
        return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN), FLAGS);
    }
    private static PendingIntent tap(Context c, int id, JSONObject binding, JSONObject row, String kind) {
        String slot = row.optString("slot"), event = row.optString("eventId", null);
        Uri uri = new Uri.Builder()
                      .scheme("hrt-widget")
                      .authority("tile")
                      .appendPath(Integer.toString(id))
                      .appendPath(binding.optString("generation"))
                      .appendPath(slot)
                      .appendPath(kind)
                      .appendPath(event == null ? "" : event)
                      .build();
        Intent intent = new Intent(c, DoseWidgetTap.class)
                            .setData(uri)
                            .putExtra("id", id)
                            .putExtra("generation", binding.optString("generation"))
                            .putExtra("slot", slot)
                            .putExtra("kind", kind)
                            .putExtra("eventId", event);
        return PendingIntent.getActivity(c, id, intent, FLAGS);
    }
}
