package org.askarys.hrttracker.widgets;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import java.util.function.LongSupplier;
import org.askarys.hrttracker.reminders.ReminderSchedule;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONObject;

public final class DoseWidgetProvider extends AppWidgetProvider {
    static final String BOUNDARY = "org.askarys.hrttracker.WIDGET_BOUNDARY";
    static final String ACTION_TAP = "org.askarys.hrttracker.WIDGET_TAP";
    static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;

    static String text(JSONObject snapshot, String key, String fallback) {
        JSONObject labels = snapshot.optJSONObject("labels");
        if (labels == null)
            return fallback;
        String value = labels.optString(key, "");
        return value.isEmpty() ? fallback : value;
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
            if (ACTION_TAP.equals(action)) {
                handleSilentTap(context, intent, result);
                return;
            }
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
        long next = renderWidgets(context, manager, ids, System::currentTimeMillis);
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        PendingIntent boundary = PendingIntent.getBroadcast(
            context, 0, new Intent(context, DoseWidgetProvider.class).setAction(BOUNDARY), FLAGS);
        if (ids.length == 0) {
            alarms.cancel(boundary);
            return;
        }
        // RTC defers delivery until the device is awake. Exact access controls the timing within that limit.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC, next, boundary);
                return;
            } catch (SecurityException revoked) {
                // Access can change between the check and scheduling.
            }
        }
        alarms.set(AlarmManager.RTC, next, boundary);
    }

    static long renderWidgets(Context context, AppWidgetManager manager, int[] ids, LongSupplier clock) throws Exception {
        DoseWidgetState state = new DoseWidgetState(context);
        JSONObject snap = ids.length == 0 ? new JSONObject() : state.snapshot();
        long now = clock.getAsLong();
        TimeZone zone = TimeZone.getDefault();
        long next = ReminderSchedule.atTime(ReminderSchedule.dayAt(now, zone) + 1, 0, zone);
        for (int id : ids) {
            JSONObject binding = state.binding(id);
            JSONObject item = DoseWidgetState.item(snap, binding.optString("key"));
            String time = DoseWidgetState.timeChoice(binding);
            // After travel, a pinned time can have a local occurrence even after leaving the picker.
            JSONObject row = item == null ? null : DoseWidgetState.row(item, time, now);
            boolean configured = row != null || DoseWidgetState.hasTime(item, time)
                || (DoseWidgetState.QUICK_LOG.equals(time) && DoseWidgetState.hasQuickLog(item));
            DoseWidgetAppearance.Style style = DoseWidgetAppearance.styleOf(context, DoseWidgetState.theme(binding));
            updateWidget(context, manager, id, binding, item, time, configured, row, snap, now, style);
            if (row != null)
                next = nextRefreshAt(row, now, next);
        }
        return next;
    }

    static long nextRefreshAt(JSONObject row, long now, long next) {
        for (String field : new String[] {"ms", "reviewAt", "eventAt", "nextSlotAt", "nextRecordAt"}) {
            long edge = row.optLong(field);
            if (edge > now)
                next = Math.min(next, edge);
        }
        return next;
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int id, JSONObject binding,
        JSONObject item, String time, boolean configured, JSONObject row, JSONObject snap, long now,
        DoseWidgetAppearance.Style style) {
        Function<DoseWidgetAppearance.LayoutMode, RemoteViews> viewFor = mode ->
            render(context, id, binding, item, time, configured, row, snap, now, style, mode,
                DoseWidgetAppearance.layoutResource(mode));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews wideTall = render(context, id, binding, item, time, configured, row, snap, now, style,
                DoseWidgetAppearance.LayoutMode.TALL, R.layout.dose_widget_wide_tall);
            manager.updateAppWidget(id, responsiveLayouts(viewFor.apply(DoseWidgetAppearance.LayoutMode.COMPACT),
                viewFor.apply(DoseWidgetAppearance.LayoutMode.WIDE), viewFor.apply(DoseWidgetAppearance.LayoutMode.TALL),
                wideTall));
        } else {
            manager.updateAppWidget(id, legacyLayouts(manager.getAppWidgetOptions(id), viewFor));
        }
    }

    static RemoteViews legacyLayouts(Bundle options, Function<DoseWidgetAppearance.LayoutMode, RemoteViews> viewFor) {
        Bundle bounds = options == null ? Bundle.EMPTY : options;
        int minWidth = bounds.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int minHeight = bounds.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        int maxWidth = bounds.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minWidth);
        int maxHeight = bounds.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, minHeight);
        // Older launchers provide separate range endpoints for portrait and landscape.
        var portrait = DoseWidgetAppearance.layoutModeForSize(minWidth, maxHeight);
        var landscape = DoseWidgetAppearance.layoutModeForSize(maxWidth, minHeight);
        RemoteViews portraitView = viewFor.apply(portrait);
        return portrait == landscape ? portraitView : new RemoteViews(viewFor.apply(landscape), portraitView);
    }

    @android.annotation.TargetApi(Build.VERSION_CODES.S)
    static RemoteViews responsiveLayouts(RemoteViews compact, RemoteViews wide, RemoteViews tall, RemoteViews wideTall) {
        Map<SizeF, RemoteViews> layouts = new LinkedHashMap<>();
        layouts.put(new SizeF(110f, 56f), compact);
        layouts.put(new SizeF(DoseWidgetAppearance.WIDE_MIN_WIDTH_DP, 56f), wide);
        layouts.put(new SizeF(110f, DoseWidgetAppearance.TALL_MIN_HEIGHT_DP), tall);
        layouts.put(new SizeF(DoseWidgetAppearance.WIDE_MIN_WIDTH_DP, DoseWidgetAppearance.TALL_MIN_HEIGHT_DP), wideTall);
        return new RemoteViews(layouts);
    }

    private static RemoteViews render(Context context, int id, JSONObject binding, JSONObject item, String time,
        boolean configured, JSONObject row, JSONObject snap, long now, DoseWidgetAppearance.Style style,
        DoseWidgetAppearance.LayoutMode mode, int layoutId) {
        RemoteViews view = new RemoteViews(context.getPackageName(), layoutId);
        view.setInt(R.id.widget_root, "setBackgroundResource", style.backgroundRes);

        String name = configured ? item.optString("label") : context.getString(R.string.widget_name);
        view.setTextViewText(R.id.widget_name, name);
        view.setTextColor(R.id.widget_name, style.nameColor);

        PendingIntent reconfigure = configure(context, id);
        view.setOnClickPendingIntent(R.id.widget_name, reconfigure);

        String primary = row != null ? DoseWidgetState.primary(row, now) : configured ? "open" : "configure";
        boolean quickLog = DoseWidgetState.QUICK_LOG.equals(time);
        boolean logged = "logged".equals(primary);
        boolean undoable = (logged || quickLog) && row != null && row.optBoolean("undoable");
        boolean logNext = quickLog && undoable && "log".equals(primary);
        boolean actionable = "log".equals(primary) || "review".equals(primary) || "configure".equals(primary);
        String primaryLabel = text(snap, primary,
            context.getString("configure".equals(primary) ? R.string.widget_configure : R.string.widget_open));

        boolean compact = mode == DoseWidgetAppearance.LayoutMode.COMPACT;
        boolean completedQuickLog = quickLog && logged && !undoable;
        boolean upcomingWithUndo = quickLog && undoable && "upcoming".equals(primary);
        boolean compactDone = compact && logged && !completedQuickLog;
        if (compact) {
            view.setViewVisibility(R.id.widget_status_header, upcomingWithUndo ? View.VISIBLE : View.GONE);
            if (upcomingWithUndo) {
                view.setTextViewText(R.id.widget_status_header, primaryLabel);
                view.setTextColor(R.id.widget_status_header, style.mutedTextColor);
            }
        }
        if (!configured || (quickLog && !compactDone)) {
            view.setViewVisibility(R.id.widget_time, View.GONE);
        } else {
            view.setViewVisibility(R.id.widget_time, View.VISIBLE);
            view.setTextViewText(R.id.widget_time, quickLog ? "\u2713" : compactDone ? "\u2713 " + time : time);
            view.setContentDescription(R.id.widget_time, quickLog ? primaryLabel : null);
            view.setTextColor(R.id.widget_time, compactDone ? style.loggedTextColor : style.timeColor);
            if (mode == DoseWidgetAppearance.LayoutMode.TALL) {
                view.setInt(R.id.widget_time, "setBackgroundResource", style.mutedBgRes);
            }
        }

        if (logged || undoable) {
            // A completed Quick Log without actions uses the normal bottom slot on vertical tiles.
            boolean statusAtBottom = completedQuickLog && mode != DoseWidgetAppearance.LayoutMode.WIDE;
            String statusLabel = logged ? "\u2713 " + primaryLabel : primaryLabel;
            view.setViewVisibility(R.id.widget_primary, statusAtBottom ? View.VISIBLE : View.GONE);
            view.setOnClickPendingIntent(R.id.widget_primary, null);
            if (statusAtBottom) {
                view.setTextViewText(R.id.widget_primary, statusLabel);
                view.setTextColor(R.id.widget_primary, style.loggedTextColor);
                view.setInt(R.id.widget_primary, "setBackgroundResource", style.loggedBgRes);
            }
            boolean showActions = !completedQuickLog;
            view.setViewVisibility(R.id.widget_actions, showActions ? View.VISIBLE : View.GONE);

            boolean showLoggedInline = logged && !statusAtBottom && (!compact || (!quickLog && !undoable));
            boolean showInlineStatus = showLoggedInline || (upcomingWithUndo && !compact);
            view.setViewVisibility(R.id.widget_status_inline, showInlineStatus ? View.VISIBLE : View.GONE);
            if (showInlineStatus) {
                view.setTextViewText(R.id.widget_status_inline, statusLabel);
                view.setTextColor(R.id.widget_status_inline, logged ? style.loggedTextColor : style.mutedTextColor);
                if (mode == DoseWidgetAppearance.LayoutMode.TALL) {
                    view.setInt(R.id.widget_status_inline, "setBackgroundResource", logged ? style.loggedBgRes : style.mutedBgRes);
                }
            }
            secondary(context, view, id, binding, row, snap, style, R.id.widget_undo, "undo", undoable);
            secondary(context, view, id, binding, row, snap, style, R.id.widget_edit, logNext ? "log" : "edit", showActions);
        } else {
            view.setViewVisibility(R.id.widget_actions, View.GONE);
            view.setViewVisibility(R.id.widget_status_inline, View.GONE);
            view.setOnClickPendingIntent(R.id.widget_undo, null);
            view.setOnClickPendingIntent(R.id.widget_edit, null);

            view.setViewVisibility(R.id.widget_primary, View.VISIBLE);
            if (quickLog && row != null && row.optBoolean("rest"))
                primaryLabel = text(snap, "quickRest", context.getString(R.string.widget_quick_rest));
            view.setTextViewText(R.id.widget_primary, primaryLabel);
            view.setInt(R.id.widget_primary, "setBackgroundResource", actionable ? style.ctaBgRes : style.mutedBgRes);
            view.setTextColor(R.id.widget_primary, actionable ? style.ctaTextColor : style.mutedTextColor);

            view.setOnClickPendingIntent(R.id.widget_primary, null);
            if ("configure".equals(primary))
                view.setOnClickPendingIntent(R.id.widget_primary, reconfigure);
            else if (("open".equals(primary) || "upcoming".equals(primary))
                && !(quickLog && row != null && row.optBoolean("rest")))
                view.setOnClickPendingIntent(R.id.widget_primary, open(context));
            else if ("log".equals(primary) || "review".equals(primary))
                view.setOnClickPendingIntent(R.id.widget_primary, tap(context, id, binding, row, primary));
        }
        return view;
    }

    private static void secondary(Context c, RemoteViews v, int id, JSONObject binding, JSONObject row, JSONObject snap,
        DoseWidgetAppearance.Style style, int target, String kind, boolean visible) {
        v.setViewVisibility(target, visible ? View.VISIBLE : View.GONE);
        boolean next = "log".equals(kind);
        v.setTextViewText(target, next ? text(snap, "logNext", c.getString(R.string.widget_log_next)) : text(snap, kind, ""));
        v.setInt(target, "setBackgroundResource", next ? style.ctaBgRes : style.secondaryBgRes);
        v.setTextColor(target, next ? style.ctaTextColor : style.secondaryTextColor);
        v.setOnClickPendingIntent(target, visible ? tap(c, id, binding, row, kind) : null);
    }

    static PendingIntent configure(Context c, int id) {
        Intent intent = new Intent(c, DoseWidgetConfigure.class)
                            .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
                            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return PendingIntent.getActivity(c, id, intent, FLAGS);
    }

    private static PendingIntent open(Context c) {
        return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN), FLAGS);
    }

    private static void handleSilentTap(Context context, Intent intent, PendingResult result) {
        String token = null;
        String resolvedAction = null;
        try {
            int id = intent.getIntExtra("id", -1);
            if (DoseWidgetState.owns(context, id)) {
                DoseWidgetState state = new DoseWidgetState(context);
                JSONObject binding = state.binding(id);
                String key = binding.getString("key");
                JSONObject item = DoseWidgetState.item(state.snapshot(), key);
                long now = System.currentTimeMillis();
                JSONObject row = item == null ? null : DoseWidgetState.row(item, DoseWidgetState.timeChoice(binding), now);
                String action = DoseWidgetState.requestedAction(intent, binding, row, now);
                if (action != null) {
                    resolvedAction = action;
                    token = DoseWidgetState.enqueue(id, key, row.getString("slot"), action, row.optString("eventId", null));
                }
            }
            if (token == null) {
                refresh(context);
                result.finish();
                return;
            }
            if (("log".equals(resolvedAction) || "undo".equals(resolvedAction))
                && HrtDoseWidgetsPlugin.isReadyForSilent()) {
                final String openToken = token;
                final Context appContext = context.getApplicationContext();
                final Handler main = new Handler(Looper.getMainLooper());
                final AtomicBoolean settled = new AtomicBoolean(false);
                final Runnable fallback = () -> {
                    if (settled.compareAndSet(false, true)) {
                        HrtDoseWidgetsPlugin.cancelSilent(openToken);
                        fallbackToActivity(appContext, openToken, result);
                    }
                };
                boolean dispatched = HrtDoseWidgetsPlugin.dispatchSilent(openToken, returnToLauncher -> {
                    if (settled.compareAndSet(false, true)) {
                        main.removeCallbacks(fallback);
                        if (Boolean.TRUE.equals(returnToLauncher))
                            result.finish();
                        else
                            fallbackToActivity(appContext, openToken, result);
                    }
                });
                if (dispatched) {
                    main.postDelayed(fallback, 1200L);
                    return;
                }
            }
            fallbackToActivity(context.getApplicationContext(), token, result);
        } catch (Exception unavailable) {
            try {
                refresh(context);
            } catch (Exception ignored) { /* Another system update can retry an unavailable Keystore. */
            } finally {
                result.finish();
            }
        }
    }

    private static void fallbackToActivity(Context context, String token, PendingResult result) {
        DoseWidgetState.IO.execute(() -> {
            try {
                refresh(context);
            } catch (Exception ignored) { /* Another system update can retry an unavailable Keystore. */
            }
            try {
                context.startActivity(new Intent(context, MainActivity.class)
                        .putExtra(DoseWidgetTap.OPEN_TOKEN, token)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            } catch (Exception ignored) { /* Background launch may be restricted; widget now uses DoseWidgetTap. */
            } finally {
                result.finish();
            }
        });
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
        boolean silentBroadcast =
            ("log".equals(kind) || "undo".equals(kind)) && HrtDoseWidgetsPlugin.isReadyForSilent();
        if (silentBroadcast) {
            Intent intent = new Intent(c, DoseWidgetProvider.class)
                                .setAction(ACTION_TAP)
                                .setData(uri)
                                .putExtra("id", id)
                                .putExtra("generation", binding.optString("generation"))
                                .putExtra("slot", slot)
                                .putExtra("kind", kind)
                                .putExtra("eventId", event);
            return PendingIntent.getBroadcast(c, id, intent, FLAGS);
        }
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
