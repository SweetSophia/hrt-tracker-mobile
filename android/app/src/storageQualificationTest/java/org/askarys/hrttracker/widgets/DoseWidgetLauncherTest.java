package org.askarys.hrttracker.widgets;

import static org.junit.Assert.*;

import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.LinearLayout;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import java.time.LocalDate;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicReference;
import org.askarys.hrttracker.reminders.ReminderSchedule;
import org.askarys.hrttracker.spike.R;
import org.askarys.hrttracker.storage.NativeSecretStore;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class DoseWidgetLauncherTest {
    @Test
    @SdkSuppress(minSdkVersion = 36)
    public void installedDoseWidgetAllowsHomeScreenAndOptsOutOfKeyguard() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        ComponentName provider = new ComponentName(context, DoseWidgetProvider.class);
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(context).getInstalledProviders().stream()
            .filter(widget -> provider.equals(widget.provider))
            .findFirst().orElseThrow(() -> new AssertionError("Dose widget provider is missing"));

        assertTrue("The dose widget must be available on the home screen",
            (info.widgetCategory & AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN) != 0);
        assertEquals(0, info.widgetCategory & AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD);
        assertTrue("The dose widget must explicitly opt out of the lock screen",
            (info.widgetCategory & AppWidgetProviderInfo.WIDGET_CATEGORY_NOT_KEYGUARD) != 0);
    }

    @Test
    @SdkSuppress(minSdkVersion = 29) // UiAutomation.adoptShellPermissionIdentity
    public void pinnedEveningTileShowsItsSkipWhenTravelReturnsToTheOldSchedule() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        AppWidgetHost host = new AppWidgetHost(context, 47);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, DoseWidgetProvider.class);
        int id = host.allocateAppWidgetId();
        TimeZone original = TimeZone.getDefault();
        NativeSecretStore files = new NativeSecretStore(context, "dose-widgets");
        String oldSnapshot = files.get("snapshot");
        DoseWidgetState state = new DoseWidgetState(context);
        try {
            var automation = instrumentation.getUiAutomation();
            automation.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET");
            try {
                assertTrue(manager.bindAppWidgetIdIfAllowed(id, provider));
            } finally {
                automation.dropShellPermissionIdentity();
            }
            TimeZone source = TimeZone.getTimeZone("Pacific/Kiritimati");
            TimeZone destination = TimeZone.getTimeZone("Etc/GMT+12");
            int day = ReminderSchedule.dayAt(System.currentTimeMillis(), destination);
            JSONObject item = new JSONObject().put("key", "synthetic-travel").put("label", "Test medication")
                .put("times", new JSONArray().put("08:00"))
                .put("rules", new JSONArray()
                    .put(new JSONObject().put("minuteOfDay", 1200).put("intervalDays", 1)
                        .put("firstDay", day).put("untilDay", day + 1))
                    .put(new JSONObject().put("minuteOfDay", 480).put("intervalDays", 1).put("firstDay", day + 1)))
                .put("historyAt", new JSONArray())
                .put("rows", new JSONArray().put(new JSONObject().put("state", "skipped")
                    .put("slot", LocalDate.ofEpochDay(day) + "T20:00")
                    .put("ms", ReminderSchedule.atTime(day, 1200, source))));
            JSONObject snapshot = new JSONObject().put("items", new JSONArray().put(item))
                .put("labels", new JSONObject().put("skipped", "Skipped").put("configure", "Configure"));
            state.bind(id, "synthetic-travel", "20:00");
            TimeZone.setDefault(source);
            state.publish(snapshot);
            TimeZone.setDefault(destination);
            DoseWidgetProvider.refresh(context);
            assertEquals("Skipped", renderedAction(host, context, manager.getAppWidgetInfo(id), id));

            TimeZone.setDefault(source);
            DoseWidgetProvider.refresh(context);
            assertEquals("Configure", renderedAction(host, context, manager.getAppWidgetInfo(id), id));
        } finally {
            TimeZone.setDefault(original);
            if (oldSnapshot == null) files.remove("snapshot");
            else files.set("snapshot", oldSnapshot);
            state.remove(id);
            host.deleteAppWidgetId(id);
            DoseWidgetProvider.refresh(context);
        }
    }

    private static String renderedAction(AppWidgetHost host, Context context, AppWidgetProviderInfo info, int id) {
        AtomicReference<String> label = new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            TextView action = host.createView(context, id, info).findViewById(R.id.widget_primary);
            if (action != null) label.set(action.getText().toString());
        });
        return label.get();
    }

    @Test
    public void cachedFutureHistoryEntryBecomesEditableAtItsRecordedTime() throws Exception {
        JSONObject row = new JSONObject().put("state", "scheduled").put("ms", 80).put("reviewAt", 140)
            .put("eventAt", 95).put("eventId", "history-dose");
        assertEquals(80L, DoseWidgetProvider.nextRefreshAt(row, 79, 200));
        assertEquals(95L, DoseWidgetProvider.nextRefreshAt(row, 94, 200));
        assertEquals("upcoming", DoseWidgetState.primary(row, 94));
        String primary = DoseWidgetState.primary(row, 95);
        assertEquals("logged", primary);
        assertEquals("edit", DoseWidgetState.action("edit", primary, false, "history-dose", row.getString("eventId")));
        assertNull(DoseWidgetState.action("log", primary, false, null, "history-dose"));
        assertNull(DoseWidgetState.action("undo", primary, false, "history-dose", "history-dose"));
        assertEquals(140L, DoseWidgetProvider.nextRefreshAt(row, 95, 200));
        row.put("state", "logged");
        assertEquals("upcoming", DoseWidgetState.primary(row, 94));
        row.remove("eventAt");
        assertEquals("logged", DoseWidgetState.primary(row, 95));
        row.put("state", "scheduled");
        assertEquals("upcoming", DoseWidgetState.primary(row, 95));
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void launcherPicksCompactWideAndBothTallSizes() {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        instrumentation.runOnMainSync(() -> {
            String pkg = context.getPackageName();
            RemoteViews variants = DoseWidgetProvider.responsiveLayouts(
                new RemoteViews(pkg, R.layout.dose_widget_compact),
                new RemoteViews(pkg, R.layout.dose_widget_wide),
                new RemoteViews(pkg, R.layout.dose_widget));
            AppWidgetHostView host = new AppWidgetHostView(context);
            host.setPadding(0, 0, 0, 0);
            host.updateAppWidget(variants);
            resize(context, host, 110, 56);
            View primary = host.findViewById(R.id.widget_primary);
            Rect button = new Rect();
            primary.getDrawingRect(button);
            host.offsetDescendantRectToMyCoords(primary, button);
            assertTrue("The whole button must fit the declared minimum height", button.bottom <= host.getHeight());
            resize(context, host, 150, 76);
            assertEquals(LinearLayout.VERTICAL, root(host).getOrientation());
            assertNotSame(root(host), host.findViewById(R.id.widget_status_inline).getParent());
            resize(context, host, 245, 76);
            assertEquals(LinearLayout.HORIZONTAL, root(host).getOrientation());
            resize(context, host, 150, 145);
            assertSame("Narrow/tall must expose the separate status row", root(host),
                host.findViewById(R.id.widget_status_inline).getParent());
            resize(context, host, 245, 145);
            assertSame(root(host), host.findViewById(R.id.widget_status_inline).getParent());
        });
    }

    @Test
    public void legacyHostUsesTheAvailableSpaceInEachOrientation() {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        instrumentation.runOnMainSync(() -> {
            Bundle bounds = new Bundle();
            bounds.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 150);
            bounds.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 245);
            bounds.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 76);
            bounds.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 145);
            RemoteViews variants = DoseWidgetProvider.legacyLayouts(bounds, mode ->
                new RemoteViews(context.getPackageName(), DoseWidgetAppearance.layoutResource(mode)));
            var orientation = new Configuration(context.getResources().getConfiguration());
            orientation.orientation = Configuration.ORIENTATION_PORTRAIT;
            View portrait = variants.apply(context.createConfigurationContext(orientation), null);
            assertSame(portrait, portrait.findViewById(R.id.widget_status_inline).getParent());
            orientation.orientation = Configuration.ORIENTATION_LANDSCAPE;
            var landscape = (LinearLayout) variants.apply(context.createConfigurationContext(orientation), null);
            assertEquals(LinearLayout.HORIZONTAL, landscape.getOrientation());
        });
    }

    @Test
    public void repeatedTapCannotUndoJustLoggedDoseOrClaimTheSameCommandTwice() throws Exception {
        String slot = "2026-12-02T08:00";
        String token = DoseWidgetState.enqueue(11, "example", slot, "log", null);
        assertNotNull(token);
        assertNull("Duplicate tiles must share one pending command",
            DoseWidgetState.enqueue(12, "example", slot, "log", null));
        assertEquals(token, DoseWidgetState.take().getString("token"));
        assertTrue(DoseWidgetState.finish(token));
        assertNull(DoseWidgetState.enqueue(11, "example", slot, "undo", "saved"));
        assertNull(DoseWidgetState.enqueue(11, "example", slot, "edit", "saved"));
        SystemClock.sleep(ViewConfiguration.getDoubleTapTimeout() + 10);
        assertNotNull("A deliberate later Undo still works", DoseWidgetState.enqueue(11, "example", slot, "undo", "saved"));
        assertTrue(DoseWidgetState.finish(DoseWidgetState.take().getString("token")));
    }

    private static LinearLayout root(AppWidgetHostView host) {
        return host.findViewById(R.id.widget_root);
    }

    private static void resize(Context context, AppWidgetHostView host, int widthDp, int heightDp) {
        float density = context.getResources().getDisplayMetrics().density;
        int w = Math.round(widthDp * density);
        int h = Math.round(heightDp * density);
        host.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        host.layout(0, 0, w, h);
    }
}
