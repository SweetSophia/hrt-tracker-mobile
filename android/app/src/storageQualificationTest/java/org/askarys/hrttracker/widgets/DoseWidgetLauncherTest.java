package org.askarys.hrttracker.widgets;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.isEnabled;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.hamcrest.Matchers.not;
import static org.junit.Assert.*;

import android.app.Activity;
import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.Layout;
import android.util.TypedValue;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.LinearLayout;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.askarys.hrttracker.reminders.ReminderSchedule;
import org.askarys.hrttracker.spike.R;
import org.askarys.hrttracker.storage.NativeSecretStore;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class DoseWidgetLauncherTest {
    private static final String LONG_MEDICATION_NAME =
        "Estradiol transdermal extended-release patch with a long medication label";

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
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            DoseWidgetState.IO.submit(() -> {
                TimeZone original = TimeZone.getDefault();
                try {
                    TimeZone source = TimeZone.getTimeZone("Pacific/Kiritimati");
                    TimeZone destination = TimeZone.getTimeZone("Etc/GMT+12");
                    long now = Instant.parse("2026-03-05T10:30:00Z").toEpochMilli();
                    int day = ReminderSchedule.dayAt(now, destination);
                    JSONObject item = new JSONObject().put("key", "synthetic-travel").put("label", "Test medication")
                        .put("times", new JSONArray().put("08:00"))
                        .put("rules", new JSONArray()
                            .put(new JSONObject().put("minuteOfDay", 1200).put("intervalDays", 1)
                                .put("firstDay", day).put("untilDay", day + 1))
                            .put(new JSONObject().put("minuteOfDay", 480).put("intervalDays", 1)
                                .put("firstDay", day + 1)))
                        .put("historyAt", new JSONArray())
                        .put("rows", new JSONArray().put(new JSONObject().put("state", "skipped")
                            .put("slot", LocalDate.ofEpochDay(day) + "T20:00")
                            .put("ms", ReminderSchedule.atTime(day, 1200, source))));
                    JSONObject snapshot = new JSONObject().put("items", new JSONArray().put(item))
                        .put("labels", new JSONObject().put("skipped", "Skipped").put("configure", "Configure"));
                    tile.state.bind(tile.id, "synthetic-travel", "20:00");
                    TimeZone.setDefault(source);
                    tile.state.publish(snapshot);
                    TimeZone.setDefault(destination);
                    assertEquals("Skipped", tile.renderedAction(now));

                    TimeZone.setDefault(source);
                    assertEquals("Configure", tile.renderedAction(now));
                } finally {
                    TimeZone.setDefault(original);
                }
                return null;
            }).get(10, TimeUnit.SECONDS);
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 29)
    public void changingBackgroundKeepsThePinnedMedicationAndTime() throws Exception {
        int day = ReminderSchedule.dayAt(System.currentTimeMillis(), TimeZone.getDefault());
        JSONObject retained = new JSONObject().put("key", "evening").put("label", "Evening test medication")
            .put("times", new JSONArray())
            .put("historyAt", new JSONArray())
            .put("rules", new JSONArray().put(new JSONObject().put("minuteOfDay", 1200).put("intervalDays", 1)
                .put("firstDay", day - 1).put("untilDay", day + 2)));
        JSONObject other = new JSONObject().put("key", "morning").put("label", "Other test medication")
            .put("times", new JSONArray().put("09:00"));
        JSONObject current = new JSONObject(retained.toString()).put("times", new JSONArray().put("20:00"));
        for (JSONArray items : new JSONArray[] { new JSONArray().put(other).put(retained),
                                                new JSONArray().put(retained),
                                                new JSONArray().put(other).put(current) }) {
            try (WidgetFixture tile = new WidgetFixture()) {
                tile.bindToProvider();
                JSONObject snapshot = configurationSnapshot(items);
                DoseWidgetState.IO.submit(() -> {
                    tile.state.bind(tile.id, "evening", "20:00");
                    tile.state.publish(snapshot);
                    return null;
                }).get(10, TimeUnit.SECONDS);
                try (ActivityScenario<DoseWidgetConfigure> activity =
                         ActivityScenario.launchActivityForResult(tile.configureIntent())) {
                    waitForWidgetIo();
                    activateControl(activity, "Dark test style");
                    activateControl(activity, "Save test tile");
                    waitForWidgetIo();
                    assertSaved(activity, tile.id);
                }
                JSONObject binding = tile.state.binding(tile.id);
                assertEquals("evening", binding.getString("key"));
                assertEquals("20:00", binding.getString("time"));
                assertEquals(DoseWidgetAppearance.DARK, DoseWidgetState.theme(binding));
            }
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 29)
    public void changingBackgroundAfterTravelKeepsTheQuickLogPinWithoutEnablingStaleActions() throws Exception {
        TimeZone original = TimeZone.getDefault();
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            long now = System.currentTimeMillis();
            TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"));
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            tile.publish(quickSnapshot(now, "ready", false));
            TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Honolulu"));

            try (ActivityScenario<DoseWidgetConfigure> activity =
                     ActivityScenario.launchActivityForResult(tile.configureIntent())) {
                waitForWidgetIo();
                activateControl(activity, "Dark test style");
                activateControl(activity, "Save test tile");
                waitForWidgetIo();
                assertSaved(activity, tile.id);
            }
            JSONObject binding = tile.state.binding(tile.id);
            assertEquals("quick-dose", binding.getString("key"));
            assertEquals(DoseWidgetState.QUICK_LOG, DoseWidgetState.timeChoice(binding));
            assertEquals(DoseWidgetAppearance.DARK, DoseWidgetState.theme(binding));
            assertEquals("Open test tracker", tile.renderedAction(now));
        } finally {
            TimeZone.setDefault(original);
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 29)
    public void aChosenDoseCanBeSavedWhenItReturnsAfterReload() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            JSONObject morning = new JSONObject().put("key", "morning").put("label", "Morning test medication")
                .put("times", new JSONArray().put("08:00"));
            JSONObject evening = new JSONObject().put("key", "evening").put("label", "Evening test medication")
                .put("times", new JSONArray().put("20:00"));
            JSONObject full = configurationSnapshot(new JSONArray().put(morning).put(evening));
            tile.publish(full);
            try (ActivityScenario<DoseWidgetConfigure> activity =
                     ActivityScenario.launchActivityForResult(tile.configureIntent())) {
                waitForWidgetIo();
                onView(withText("Evening test medication")).perform(scrollTo(), click());
                activity.moveToState(Lifecycle.State.CREATED);
                tile.publish(configurationSnapshot(new JSONArray().put(morning)));
                activity.moveToState(Lifecycle.State.RESUMED);
                waitForWidgetIo();
                onView(withText("Save test tile")).check(matches(not(isEnabled())));

                activity.moveToState(Lifecycle.State.CREATED);
                tile.publish(full);
                activity.moveToState(Lifecycle.State.RESUMED);
                waitForWidgetIo();
                onView(withText("Save test tile")).check(matches(isEnabled())).perform(click());
                waitForWidgetIo();
                assertSaved(activity, tile.id);
            }
            JSONObject binding = tile.state.binding(tile.id);
            assertEquals("evening", binding.getString("key"));
            assertEquals("20:00", binding.getString("time"));
        }
    }

    private static JSONObject configurationSnapshot(JSONArray items) throws JSONException {
        return new JSONObject().put("items", items)
            .put("labels", new JSONObject().put("themeDark", "Dark test style").put("save", "Save test tile"));
    }

    private static JSONObject quickSnapshot(long now, String projectedState, boolean undoable) throws JSONException {
        JSONObject quick = new JSONObject().put("version", 3).put("revision", 6).put("timeZone", TimeZone.getDefault().getID())
            .put("states", new JSONArray().put(new JSONObject().put("at", now).put("state", projectedState)));
        if (undoable)
            quick.put("undo", new JSONObject().put("eventId", "widget-dose").put("eventAt", now));
        JSONObject item = new JSONObject().put("key", "quick-dose").put("label", "Test medication")
            .put("quickLog", quick);
        JSONObject snapshot = configurationSnapshot(new JSONArray().put(item));
        snapshot.getJSONObject("labels").put("logged", "Logged").put("upcoming", "Upcoming").put("undo", "Undo")
            .put("edit", "Edit").put("open", "Open test tracker");
        return snapshot;
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void completedCompactScheduledDoseKeepsLoggedBesideEditWhenUndoIsUnavailable() throws Exception {
        long now = System.currentTimeMillis();
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "scheduled-dose", "00:00");
            JSONObject snapshot = loggedScheduledSnapshot(now);
            JSONObject row = snapshot.getJSONArray("items").getJSONObject(0).getJSONArray("rows").getJSONObject(0);
            snapshot.getJSONObject("labels").put("logged", "Erfasst").put("undo", "Rückgängig")
                .put("edit", "Bearbeiten");

            for (boolean undoable : new boolean[] {false, true}) {
                row.put("undoable", undoable);
                tile.publish(snapshot);
                DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
                InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                    AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                    host.setPadding(0, 0, 0, 0);
                    resize(tile.context, host, 150, 76);
                    TextView time = host.findViewById(R.id.widget_time);
                    TextView status = host.findViewById(R.id.widget_status_inline);
                    TextView edit = host.findViewById(R.id.widget_edit);
                    assertEquals("✓ 00:00", time.getText().toString());
                    assertEquals(undoable ? View.GONE : View.VISIBLE, status.getVisibility());
                    if (!undoable) {
                        assertEquals("✓ Erfasst", status.getText().toString());
                        assertSame(host.findViewById(R.id.widget_actions), status.getParent());
                        assertEquals(0, status.getLayout().getEllipsisCount(0));
                    }
                    assertEquals(View.GONE, host.findViewById(R.id.widget_status_header).getVisibility());
                    assertEquals(undoable ? View.VISIBLE : View.GONE, host.findViewById(R.id.widget_undo).getVisibility());
                    assertEquals(View.VISIBLE, edit.getVisibility());
                    assertEquals("Bearbeiten", edit.getText().toString());
                });
                assertLocalizedActionsFit(tile, undoable ? "Rückgängig" : null, "Bearbeiten");
            }
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void minimumWidgetSizesFitLocalizedQuickLogActions() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            JSONObject logged = quickSnapshot(now, "taken", true);
            logged.getJSONArray("items").getJSONObject(0).put("label", LONG_MEDICATION_NAME);
            logged.getJSONObject("labels").put("undo", "Скасувати").put("edit", "Редагувати");
            tile.publish(logged);
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
            assertLocalizedActionsFit(tile, "Скасувати", "Редагувати");

            JSONObject ready = quickSnapshot(now, "ready", true);
            ready.getJSONArray("items").getJSONObject(0).put("label", LONG_MEDICATION_NAME);
            ready.getJSONObject("labels").put("undo", "撤销").put("logNext", "记录下一次");
            tile.publish(ready);
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
            assertLocalizedActionsFit(tile, "撤销", "记录下一次");
        }
    }

    private record LocalizedActions(String languageTag, String medication, String undo, String edit, String logged) {}

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void localizedDoseActionsRemainReadableWithLargeFonts() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        ArrayList<String> failures = new ArrayList<>();
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            long now = System.currentTimeMillis();
            for (JSONObject snapshot : new JSONObject[] {quickSnapshot(now, "taken", true), loggedScheduledSnapshot(now)}) {
                JSONObject item = snapshot.getJSONArray("items").getJSONObject(0);
                boolean quick = item.has("quickLog");
                tile.state.bind(tile.id, item.getString("key"), quick ? DoseWidgetState.QUICK_LOG : "00:00");
                for (LocalizedActions labels : new LocalizedActions[] {
                    new LocalizedActions("de", "Estradiol-Depottransdermalpflaster zur wöchentlichen Anwendung",
                        "Rückgängig", "Bearbeiten", "Erfasst"),
                    new LocalizedActions("uk", "Трансдермальний пластир естрадіолу тривалої дії",
                        "Скасувати", "Редагувати", "Записано"),
                    new LocalizedActions("ja", "エストラジオール経皮吸収型持続放出貼付剤", "取り消す", "編集", "記録済み")
                }) {
                    item.put("label", labels.medication());
                    snapshot.getJSONObject("labels").put("undo", labels.undo()).put("edit", labels.edit())
                        .put("logged", labels.logged());
                    tile.publish(snapshot);
                    DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
                    instrumentation.runOnMainSync(() -> measureLocalizedActions(tile, labels, quick, failures));
                }
            }
        }
        assertTrue(String.join("\n", failures), failures.isEmpty());
    }

    private static JSONObject loggedScheduledSnapshot(long now) throws JSONException {
        TimeZone zone = TimeZone.getDefault();
        int day = ReminderSchedule.dayAt(now, zone);
        long due = ReminderSchedule.atTime(day, 0, zone);
        JSONObject row = new JSONObject().put("slot", LocalDate.ofEpochDay(day) + "T00:00").put("ms", due)
            .put("state", "logged").put("eventAt", due).put("eventId", "history-dose").put("undoable", true);
        JSONObject item = new JSONObject().put("key", "scheduled-dose").put("label", LONG_MEDICATION_NAME)
            .put("times", new JSONArray().put("00:00")).put("rows", new JSONArray().put(row));
        return configurationSnapshot(new JSONArray().put(item));
    }

    private static void measureLocalizedActions(
        WidgetFixture tile, LocalizedActions labels, boolean quick, ArrayList<String> failures
    ) {
        for (float scale : new float[] {1f, 1.3f, 2f}) {
            Configuration config = new Configuration(tile.context.getResources().getConfiguration());
            config.fontScale = scale;
            config.setLocale(Locale.forLanguageTag(labels.languageTag()));
            Context context = tile.context.createConfigurationContext(config);
            var metrics = context.getResources().getDisplayMetrics();
            AppWidgetProviderInfo info = tile.manager.getAppWidgetInfo(tile.id);
            AppWidgetHostView resized = tile.host.createView(context, tile.id, info);
            for (int[] size : new int[][] {{110, 56}, {150, 76}, {210, 56}, {110, 118}, {160, 145}, {245, 170}}) {
                AppWidgetHostView fresh = tile.host.createView(context, tile.id, info);
                for (AppWidgetHostView host : new AppWidgetHostView[] {resized, fresh}) {
                    resizeWithHostPadding(context, host, size[0], size[1]);
                    String scenario = size[0] + "x" + size[1] + "dp at font scale " + scale + ", " + labels.languageTag()
                        + (quick ? ", Quick Log" : ", scheduled") + (host == fresh ? ", fresh" : ", resized");
                    for (int id : new int[] {R.id.widget_undo, R.id.widget_edit}) {
                        try {
                            String label = id == R.id.widget_undo ? labels.undo() : labels.edit();
                            assertCompleteAction(host, id, label);
                            TextView action = host.findViewById(id);
                            assertTrue(label + " falls below 11dp", action.getTextSize() >= Math.round(11 * metrics.density));
                            if (scale == 1f && (size[0] == 150 || size[0] == 245)) {
                                float preferred = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 12, metrics);
                                assertEquals("Action size with room for 12sp", preferred, action.getTextSize(), 1f);
                            } else if (size[0] == 245) {
                                assertTrue("Roomy tile should grow its labels at larger font scales",
                                    action.getTextSize() > Math.round(12 * metrics.density));
                            }
                        } catch (AssertionError failure) {
                            failures.add(scenario + ": " + failure.getMessage());
                        }
                    }
                }
            }
        }
    }

    private static void assertLocalizedActionsFit(WidgetFixture tile, String undoLabel, String editLabel) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            Configuration config = new Configuration(tile.context.getResources().getConfiguration());
            config.fontScale = 1f;
            Context context = tile.context.createConfigurationContext(config);
            AppWidgetHostView host = tile.host.createView(context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
            host.setPadding(0, 0, 0, 0);
            for (int[] size : new int[][] {{110, 56}, {150, 76}, {210, 56}, {110, 118}}) {
                resize(context, host, size[0], size[1]);
                TextView name = host.findViewById(R.id.widget_name);
                assertEquals(LONG_MEDICATION_NAME, name.getText().toString());
                assertEquals(1, name.getLineCount());
                assertTrue(name.getLayout().getEllipsisCount(0) > 0);
                if (undoLabel != null) assertCompleteAction(host, R.id.widget_undo, undoLabel);
                assertCompleteAction(host, R.id.widget_edit, editLabel);
            }
        });
    }

    private static void assertCompleteAction(AppWidgetHostView host, int id, String label) {
        TextView action = host.findViewById(id);
        assertNotNull(label, action);
        assertEquals(label, View.VISIBLE, action.getVisibility());
        assertTrue(action.isClickable());
        assertEquals(label, action.getText().toString());
        Layout text = action.getLayout();
        assertNotNull(label, text);
        int height = action.getHeight() - action.getCompoundPaddingTop() - action.getCompoundPaddingBottom();
        int width = action.getWidth() - action.getCompoundPaddingLeft() - action.getCompoundPaddingRight();
        assertTrue(label + " text needs " + text.getHeight() + "px but has " + height + "px", text.getHeight() <= height);
        assertEquals(label, label.length(), text.getLineEnd(text.getLineCount() - 1));
        for (int line = 0; line < text.getLineCount(); line++) {
            assertEquals(label + " ellipsized at " + text.getEllipsizedWidth() + "px with " + width + "px available",
                0, text.getEllipsisCount(line));
            assertTrue(label + " exceeds the available width", text.getLineMax(line) <= width + 1);
        }
        Rect bounds = new Rect();
        action.getDrawingRect(bounds);
        host.offsetDescendantRectToMyCoords(action, bounds);
        assertTrue(label, bounds.left >= host.getPaddingLeft() && bounds.top >= host.getPaddingTop()
            && bounds.right <= host.getWidth() - host.getPaddingRight()
            && bounds.bottom <= host.getHeight() - host.getPaddingBottom());
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void nonUndoableQuickLogShowsOneCompletedLabelAndNoEmptyActionsInEverySize() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            tile.publish(quickSnapshot(now, "taken", false));
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);

            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                host.setPadding(0, 0, 0, 0);
                for (int[] size : new int[][] {{150, 76}, {245, 76}, {245, 145}}) {
                    resize(tile.context, host, size[0], size[1]);
                    boolean wide = size[0] == 245 && size[1] == 76;
                    TextView status = host.findViewById(wide ? R.id.widget_status_inline : R.id.widget_primary);
                    assertEquals(View.GONE, host.findViewById(wide ? R.id.widget_primary : R.id.widget_status_inline)
                        .getVisibility());
                    assertEquals(View.GONE, host.findViewById(R.id.widget_actions).getVisibility());
                    assertEquals(View.GONE, host.findViewById(R.id.widget_time).getVisibility());
                    if (size[0] == 150)
                        assertEquals(View.GONE, host.findViewById(R.id.widget_status_header).getVisibility());
                    assertEquals(View.VISIBLE, status.getVisibility());
                    assertEquals("✓ Logged", status.getText().toString());
                    if (wide) {
                        assertEquals(0, status.getPaddingStart());
                    } else {
                        Rect bounds = new Rect();
                        status.getDrawingRect(bounds);
                        host.offsetDescendantRectToMyCoords(status, bounds);
                        assertEquals(host.getHeight() - root(host).getPaddingBottom(), bounds.bottom);
                    }
                }
            });
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void reservedQuickLogShowsUpcomingTogetherWithUndoAndEditInEverySize() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            tile.publish(quickSnapshot(now, "reserved", true));
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);

            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                host.setPadding(0, 0, 0, 0);
                for (int[] size : new int[][] {{150, 76}, {245, 76}, {245, 145}}) {
                    resize(tile.context, host, size[0], size[1]);
                    boolean compact = size[0] == 150;
                    TextView status = host.findViewById(compact ? R.id.widget_status_header : R.id.widget_status_inline);
                    assertEquals(View.VISIBLE, status.getVisibility());
                    assertEquals("Upcoming", status.getText().toString());
                    assertEquals(0, status.getLayout().getEllipsisCount(0));
                    if (compact)
                        assertEquals(View.GONE, host.findViewById(R.id.widget_status_inline).getVisibility());
                    assertEquals(View.GONE, host.findViewById(R.id.widget_time).getVisibility());
                    assertEquals(View.GONE, host.findViewById(R.id.widget_primary).getVisibility());
                    assertEquals(View.VISIBLE, host.findViewById(R.id.widget_actions).getVisibility());
                    assertEquals(View.VISIBLE, host.findViewById(R.id.widget_undo).getVisibility());
                    TextView edit = host.findViewById(R.id.widget_edit);
                    assertEquals(View.VISIBLE, edit.getVisibility());
                    assertEquals("Edit", edit.getText().toString());
                }
            });
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void minimumWidthQuickLogKeepsSpaceForTheMedicationNameWithALocalizedStatus() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            JSONObject snapshot = quickSnapshot(now, "reserved", true);
            snapshot.getJSONObject("labels").put("upcoming", "Später fällig");
            tile.publish(snapshot);
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);

            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                host.setPadding(0, 0, 0, 0);
                resize(tile.context, host, 110, 56);
                int headerWidth = host.findViewById(R.id.widget_header).getWidth();
                View name = host.findViewById(R.id.widget_name);
                assertTrue("The medication name should retain at least half the compact header",
                    name.getWidth() >= (headerWidth - 1) / 2);
                TextView status = host.findViewById(R.id.widget_status_header);
                assertEquals(View.VISIBLE, status.getVisibility());
                assertEquals("Später fällig", status.getText().toString());
                assertEquals(View.VISIBLE, host.findViewById(R.id.widget_actions).getVisibility());
            });
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void cachedQuickLogFromAnOlderApkOffersOpenUntilTheWebViewPublishes() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            JSONObject cached = quickSnapshot(now, "rest", false);
            cached.getJSONObject("labels").put("quickRest", "No dose today");
            cached.getJSONArray("items").getJSONObject(0).getJSONObject("quickLog").put("version", 2);
            tile.publish(cached);

            // Package replacement uses the same persisted snapshot render path.
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                TextView action = host.findViewById(R.id.widget_primary);
                assertEquals(View.VISIBLE, action.getVisibility());
                assertEquals("Open test tracker", action.getText().toString());
                assertTrue(action.isClickable());
                assertEquals(View.GONE, host.findViewById(R.id.widget_actions).getVisibility());
            });

            JSONObject current = quickSnapshot(now, "ready", false);
            current.getJSONObject("labels").put("log", "Log test dose");
            tile.publish(current);
            assertEquals("Log test dose", tile.renderedAction(now));
            assertEquals(DoseWidgetState.QUICK_LOG, DoseWidgetState.timeChoice(tile.state.binding(tile.id)));
        }
    }

    @Test
    @SdkSuppress(minSdkVersion = 31)
    public void quickLogRendersRestDayAndNextDoseActions() throws Exception {
        try (WidgetFixture tile = new WidgetFixture()) {
            tile.bindToProvider();
            tile.state.bind(tile.id, "quick-dose", DoseWidgetState.QUICK_LOG);
            long now = System.currentTimeMillis();
            JSONObject rest = quickSnapshot(now, "rest", false);
            rest.getJSONObject("labels").put("quickRest", "No dose today");
            tile.publish(rest);
            assertEquals("No dose today", tile.renderedAction(now));

            JSONObject next = quickSnapshot(now, "ready", true);
            next.getJSONObject("labels").put("logNext", "Log next");
            tile.publish(next);
            DoseWidgetProvider.renderWidgets(tile.context, tile.manager, new int[] {tile.id}, () -> now);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                AppWidgetHostView host = tile.host.createView(tile.context, tile.id, tile.manager.getAppWidgetInfo(tile.id));
                TextView action = host.findViewById(R.id.widget_edit);
                assertEquals(View.VISIBLE, host.findViewById(R.id.widget_actions).getVisibility());
                assertEquals(View.VISIBLE, host.findViewById(R.id.widget_undo).getVisibility());
                assertEquals(View.VISIBLE, action.getVisibility());
                assertEquals("Log next", action.getText().toString());
                assertEquals(View.GONE, host.findViewById(R.id.widget_status_inline).getVisibility());
            });
        }
    }

    @Test
    public void quickLogRequiresTheCurrentBindingSlotAndReceiptForUndoAndEdit() throws Exception {
        String slot = "quick:20802:6";
        long now = 100;
        JSONObject binding = new JSONObject().put("generation", "current");
        JSONObject row = new JSONObject().put("slot", slot).put("state", "pending")
            .put("quickLog", true).put("eventId", "dose").put("undoable", true);
        Intent tap = new Intent().putExtra("generation", "current").putExtra("slot", slot).putExtra("eventId", "dose");
        assertEquals("log", DoseWidgetState.requestedAction(tap.putExtra("kind", "log"), binding, row, now));
        for (String action : new String[] {"undo", "edit"}) {
            for (String state : new String[] {"pending", "scheduled"}) {
                row.put("state", state);
                tap.putExtra("kind", action);
                assertEquals(action, DoseWidgetState.requestedAction(tap, binding, row, now));
                assertNull(DoseWidgetState.requestedAction(new Intent(tap).putExtra("eventId", "other"), binding, row, now));
                assertNull(DoseWidgetState.requestedAction(new Intent(tap).putExtra("generation", "old"), binding, row, now));
                assertNull(DoseWidgetState.requestedAction(new Intent(tap).putExtra("slot", "quick:20802:5"), binding, row, now));
            }
        }
        assertNull(DoseWidgetState.requestedAction(tap.putExtra("kind", "log"), binding, row, now));
        assertNull(DoseWidgetState.requestedAction(tap.putExtra("kind", "undo"), binding, row.put("undoable", false), now));
    }

    private static void assertSaved(ActivityScenario<DoseWidgetConfigure> activity, int widgetId) {
        var result = activity.getResult();
        assertEquals(Activity.RESULT_OK, result.getResultCode());
        assertNotNull(result.getResultData());
        assertEquals(widgetId, result.getResultData().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1));
    }

    private static void activateControl(ActivityScenario<DoseWidgetConfigure> activity, String label) {
        activity.onActivity(screen -> {
            ArrayList<View> labels = new ArrayList<>();
            screen.getWindow().getDecorView().findViewsWithText(labels, label, View.FIND_VIEWS_WITH_TEXT);
            assertEquals("Visible label count for " + label, 1, labels.size());
            View text = labels.get(0);
            View control = text.isClickable() ? text : (View) text.getParent();
            assertTrue(control.isShown() && control.isEnabled() && control.performClick());
        });
    }

    private static void waitForWidgetIo() throws Exception {
        DoseWidgetState.IO.submit(() -> {}).get(10, TimeUnit.SECONDS);
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }

    private static final class WidgetFixture implements AutoCloseable {
        final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        final DoseWidgetState state = new DoseWidgetState(context);
        final AppWidgetHost host = new AppWidgetHost(context, 47);
        final AppWidgetManager manager = AppWidgetManager.getInstance(context);
        final int id;
        private final NativeSecretStore files = new NativeSecretStore(context, "dose-widgets");
        private final String oldSnapshot;

        WidgetFixture() throws Exception {
            oldSnapshot = DoseWidgetState.IO.submit(() -> files.get("snapshot")).get(10, TimeUnit.SECONDS);
            id = host.allocateAppWidgetId();
        }

        void bindToProvider() {
            var automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
            automation.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET");
            try {
                assertTrue(manager.bindAppWidgetIdIfAllowed(id, new ComponentName(context, DoseWidgetProvider.class)));
            } finally {
                automation.dropShellPermissionIdentity();
            }
        }

        Intent configureIntent() {
            return new Intent(context, DoseWidgetConfigure.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        }

        void publish(JSONObject snapshot) throws Exception {
            DoseWidgetState.IO.submit(() -> {
                state.publish(snapshot);
                return null;
            }).get(10, TimeUnit.SECONDS);
        }

        String renderedAction(long now) throws Exception {
            DoseWidgetProvider.renderWidgets(context, manager, new int[] {id}, () -> now);
            AtomicReference<String> label = new AtomicReference<>();
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                TextView action = host.createView(context, id, manager.getAppWidgetInfo(id))
                    .findViewById(R.id.widget_primary);
                if (action != null) label.set(action.getText().toString());
            });
            return label.get();
        }

        @Override public void close() throws Exception {
            try {
                DoseWidgetState.IO.submit(() -> {
                    try {
                        if (oldSnapshot == null) files.remove("snapshot");
                        else files.set("snapshot", oldSnapshot);
                    } finally {
                        state.remove(id);
                    }
                    return null;
                }).get(10, TimeUnit.SECONDS);
            } finally {
                host.deleteAppWidgetId(id);
            }
        }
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
                new RemoteViews(pkg, R.layout.dose_widget),
                new RemoteViews(pkg, R.layout.dose_widget_wide_tall));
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

    @Test
    public void quickLogDebouncesTheSameMedicationAcrossNewRevisionsAndTiles() throws Exception {
        String key = "untimed-medication";
        String token = DoseWidgetState.enqueue(21, key, "quick:20789:1", "log", null);
        assertNotNull(token);
        assertEquals(token, DoseWidgetState.take().getString("token"));
        assertTrue(DoseWidgetState.finish(token));
        assertNull(DoseWidgetState.enqueue(21, key, "quick:20789:2", "undo", "saved"));
        assertNull(DoseWidgetState.enqueue(22, key, "quick:20789:2", "log", "saved"));
        SystemClock.sleep(ViewConfiguration.getDoubleTapTimeout() + 10);
        assertNotNull(DoseWidgetState.enqueue(21, key, "quick:20789:2", "log", "saved"));
        assertTrue(DoseWidgetState.finish(DoseWidgetState.take().getString("token")));
    }

    private static LinearLayout root(AppWidgetHostView host) {
        return host.findViewById(R.id.widget_root);
    }

    private static void resize(Context context, AppWidgetHostView host, int widthDp, int heightDp) {
        float density = context.getResources().getDisplayMetrics().density;
        measureHost(host, Math.round(widthDp * density), Math.round(heightDp * density));
    }

    private static void resizeWithHostPadding(Context context, AppWidgetHostView host, int widthDp, int heightDp) {
        float density = context.getResources().getDisplayMetrics().density;
        measureHost(host, Math.round(widthDp * density) + host.getPaddingLeft() + host.getPaddingRight(),
            Math.round(heightDp * density) + host.getPaddingTop() + host.getPaddingBottom());
    }

    private static void measureHost(AppWidgetHostView host, int w, int h) {
        host.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        host.layout(0, 0, w, h);
    }
}
