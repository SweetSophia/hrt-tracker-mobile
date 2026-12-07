package org.askarys.hrttracker.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.icu.util.TimeZone;
import android.os.Build;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Calendar;
import java.util.Locale;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class HormoneWidgetHostTest {
    private static final long MODEL_TIME = 1796126400000L;

    @Test public void setupDoesNotShowHealthDataBeforeTheWidgetSelectionIsSaved() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Context isolated = new ContextWrapper(base) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(name + "-approval-test", mode);
            }
        };
        int[] ids = { 1 };
        HormoneWidgetOptions.remove(isolated, ids);
        try {
            assertNull(HormoneWidgetOptions.readSaved(isolated, ids[0]));
            var selection = new HormoneWidgetOptions(HormoneWidgetOptions.Source.AUTOMATIC,
                HormoneWidgetOptions.DEFAULT_THEME);
            selection.save(isolated, ids[0]);
            assertEquals(selection.source, HormoneWidgetOptions.readSaved(isolated, ids[0]).source);
        } finally {
            HormoneWidgetOptions.remove(isolated, ids);
        }
        assertNull(HormoneWidgetOptions.readSaved(isolated, ids[0]));

        RemoteViews populated = HormoneWidgetProvider.layout(base, false, HormoneWidgetOptions.Source.ESTRADIOL,
            reading("48.0 pg/mL", MODEL_TIME), R.string.hormone_widget_refresh, null, null, null);
        RemoteViews setup = HormoneWidgetProvider.setupLayout(base, null);
        instrumentation.runOnMainSync(() -> {
            View host = populated.apply(base, new FrameLayout(base));
            setup.reapply(base, host);
            TextView title = host.findViewById(R.id.hormone_widget_title);
            TextView reading = host.findViewById(R.id.hormone_widget_reading);
            TextView time = host.findViewById(R.id.hormone_widget_time);
            TextView status = host.findViewById(R.id.hormone_widget_status);
            assertEquals(base.getString(R.string.hormone_widget_name), title.getText().toString());
            assertEquals(base.getString(R.string.hormone_widget_settings), status.getText().toString());
            assertEquals("", reading.getText().toString());
            assertEquals(View.GONE, reading.getVisibility());
            assertEquals("", time.getText().toString());
            assertEquals(View.GONE, time.getVisibility());
        });
    }

    @Test public void defaultThemeResolvesColorsWhenAppliedInNightMode() throws Exception {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Context day = withNightMode(base, Configuration.UI_MODE_NIGHT_NO);
        Context night = withNightMode(base, Configuration.UI_MODE_NIGHT_YES);
        RemoteViews tile = HormoneWidgetProvider.layout(day, false, HormoneWidgetOptions.Source.AUTOMATIC,
            null, R.string.hormone_widget_refresh, null, null, null);
        instrumentation.runOnMainSync(() -> {
            View host = tile.apply(night, new FrameLayout(night));
            TextView status = host.findViewById(R.id.hormone_widget_status);
            assertEquals(night.getColor(R.color.hormone_widget_background),
                ((GradientDrawable) host.getBackground()).getColor().getDefaultColor());
            assertEquals(night.getColor(R.color.hormone_widget_text), status.getCurrentTextColor());
        });
    }

    @SuppressWarnings("deprecation")
    @Test public void reapplyingTheSameViewReloadsTheDayNightBackground() {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S);
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Context day = withNightMode(base, Configuration.UI_MODE_NIGHT_NO);
        Context night = withNightMode(base, Configuration.UI_MODE_NIGHT_YES);
        RemoteViews tile = HormoneWidgetProvider.layout(day, false, HormoneWidgetOptions.Source.AUTOMATIC,
            null, R.string.hormone_widget_refresh, null, null, null);
        Context[] themes = { night, day };
        Configuration[] configs = new Configuration[themes.length];
        int[] backgrounds = new int[themes.length];
        int[] foregrounds = new int[themes.length];
        for (int i = 0; i < themes.length; i++) {
            configs[i] = new Configuration(themes[i].getResources().getConfiguration());
            backgrounds[i] = themes[i].getColor(R.color.hormone_widget_background);
            foregrounds[i] = themes[i].getColor(R.color.hormone_widget_text);
        }
        instrumentation.runOnMainSync(() -> {
            View host = tile.apply(day, new FrameLayout(day));
            var resources = host.getResources();
            Configuration initial = new Configuration(resources.getConfiguration());
            try {
                for (int i = 0; i < themes.length; i++) {
                    // Simulate a launcher updating the configuration without inflating a new widget view.
                    resources.updateConfiguration(configs[i], resources.getDisplayMetrics());
                    tile.reapply(themes[i], host);
                    TextView status = host.findViewById(R.id.hormone_widget_status);
                    assertEquals(foregrounds[i], status.getCurrentTextColor());
                    assertEquals(backgrounds[i], ((GradientDrawable) host.getBackground()).getColor().getDefaultColor());
                }
            } finally {
                resources.updateConfiguration(initial, resources.getDisplayMetrics());
            }
        });
    }

    private static Context withNightMode(Context base, int mode) {
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.uiMode = (config.uiMode & ~Configuration.UI_MODE_NIGHT_MASK) | mode;
        return base.createConfigurationContext(config);
    }

    @Test public void reapplyClearsPreviousReadingAndRestoresDefaultStyle() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        JSONObject lab = reading("1234.5 pmol/L", MODEL_TIME);
        RemoteViews populated = HormoneWidgetProvider.layout(context, false,
            HormoneWidgetOptions.Source.ESTRADIOL_LAB, lab, R.string.hormone_widget_no_lab,
            DoseWidgetAppearance.styleOf(context, DoseWidgetAppearance.DARK), null, null);
        RemoteViews refresh = HormoneWidgetProvider.layout(context, false,
            HormoneWidgetOptions.Source.ESTRADIOL, null, R.string.hormone_widget_refresh, null, null, null);
        instrumentation.runOnMainSync(() -> {
            View host = populated.apply(context, new FrameLayout(context));
            TextView title = host.findViewById(R.id.hormone_widget_title);
            TextView reading = host.findViewById(R.id.hormone_widget_reading);
            TextView status = host.findViewById(R.id.hormone_widget_status);
            TextView time = host.findViewById(R.id.hormone_widget_time);
            assertEquals("1234.5 pmol/L", reading.getText().toString());
            assertEquals(View.VISIBLE, time.getVisibility());
            refresh.reapply(context, host);
            assertEquals(context.getString(R.string.hormone_widget_estradiol), title.getText().toString());
            assertEquals("", reading.getText().toString());
            assertEquals(View.GONE, reading.getVisibility());
            assertEquals(context.getString(R.string.hormone_widget_refresh), status.getText().toString());
            assertEquals("", time.getText().toString());
            assertEquals(View.GONE, time.getVisibility());
            assertEquals(context.getColor(R.color.hormone_widget_text), status.getCurrentTextColor());
            assertEquals(context.getColor(R.color.hormone_widget_background),
                ((GradientDrawable) host.getBackground()).getColor().getDefaultColor());
            populated.reapply(context, host);
            assertEquals("1234.5 pmol/L", reading.getText().toString());
            assertEquals(View.GONE, status.getVisibility());
            assertEquals("", status.getText().toString());
        });
    }

    @Test public void compactKeepsDatedReadingAndSettingsTargetAtLargeFontSize() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.fontScale = 2f;
        Context context = base.createConfigurationContext(config);
        Context localized = HormoneWidgetLocale.localized(context, "de-DE");
        Calendar previousDay = Calendar.getInstance();
        previousDay.add(Calendar.DAY_OF_YEAR, -2);
        JSONObject lab = reading("1234,5 pmol/L", previousDay.getTimeInMillis());
        RemoteViews tiles = HormoneWidgetProvider.layout(localized, false,
            HormoneWidgetOptions.Source.ESTRADIOL_LAB, lab, R.string.hormone_widget_no_lab, null, null, null);
        RemoteViews unavailable = HormoneWidgetProvider.layout(localized, false,
            HormoneWidgetOptions.Source.ESTRADIOL, null, R.string.hormone_widget_unavailable, null, null, null);
        instrumentation.runOnMainSync(() -> {
            View host = tiles.apply(context, new FrameLayout(context));
            measureCompact(context, host);
            View settings = host.findViewById(R.id.hormone_widget_settings);
            TextView time = host.findViewById(R.id.hormone_widget_time);
            assertEquals("Widget-Einstellungen", settings.getContentDescription().toString());
            assertEquals(dp(context, 48), settings.getWidth());
            assertEquals(dp(context, 48), settings.getHeight());
            assertTrue(time.getText().toString().contains(Integer.toString(previousDay.get(Calendar.YEAR))));
            assertCompleteText(host.findViewById(R.id.hormone_widget_reading));
            assertCompleteText(time);
            unavailable.reapply(context, host);
            measureCompact(context, host);
            TextView status = host.findViewById(R.id.hormone_widget_status);
            assertEquals("In diesem Modus nicht verfügbar", status.getText().toString());
            assertCompleteText(status);
        });
    }

    @Test public void talksAboutPlottedPointsEvenWithPartialHistory() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.setLocale(Locale.ENGLISH);
        Context context = base.createConfigurationContext(config);
        Context day = withNightMode(context, Configuration.UI_MODE_NIGHT_NO);
        Context night = withNightMode(context, Configuration.UI_MODE_NIGHT_YES);
        JSONArray points = new JSONArray("[[0.5,0],[1,1]]");
        JSONObject estimate = reading("48.0 pg/mL", MODEL_TIME);
        RemoteViews wide = HormoneWidgetProvider.layout(day, true, HormoneWidgetOptions.Source.ESTRADIOL,
            estimate, R.string.hormone_widget_refresh, null, null, null);
        HormoneWidgetProvider.bindGraph(day, wide, HormoneWidgetGraph.draw(points, Color.WHITE), points, null);
        DoseWidgetAppearance.Style dark = DoseWidgetAppearance.styleOf(day, DoseWidgetAppearance.DARK);
        RemoteViews themed = HormoneWidgetProvider.layout(day, true, HormoneWidgetOptions.Source.ESTRADIOL,
            estimate, R.string.hormone_widget_refresh, dark, null, null);
        HormoneWidgetProvider.bindGraph(day, themed, HormoneWidgetGraph.draw(points, dark.nameColor), points, dark);
        instrumentation.runOnMainSync(() -> {
            View host = wide.apply(night, new FrameLayout(night));
            measure(night, host, HormoneWidgetGraph.WIDTH_DP, HormoneWidgetGraph.HEIGHT_DP);
            ImageView graph = host.findViewById(R.id.hormone_widget_graph);
            assertEquals("Last 24 hours\nThe last plotted estimate is higher than the first.",
                graph.getContentDescription().toString());
            assertGraphProportions(graph);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                assertEquals(night.getColor(R.color.hormone_widget_line), graph.getImageTintList().getDefaultColor());
                themed.reapply(night, host);
                assertTrue(graph.getImageTintList() == null);
            }
        });
    }

    private static void assertGraphProportions(ImageView graph) {
        assertEquals(View.VISIBLE, graph.getVisibility());
        Drawable drawable = graph.getDrawable();
        assertNotNull(drawable);
        assertTrue(drawable.getIntrinsicWidth() > 0 && drawable.getIntrinsicHeight() > 0);
        RectF drawn = new RectF(drawable.getBounds());
        graph.getImageMatrix().mapRect(drawn);
        assertTrue(drawn.width() > 0 && drawn.height() > 0);
        float bitmapRatio = (float) drawable.getIntrinsicWidth() / drawable.getIntrinsicHeight();
        assertEquals(bitmapRatio, drawn.width() / drawn.height(), 0.02f);
        // ImageView translates by its padding before applying this matrix.
        int contentWidth = graph.getWidth() - graph.getPaddingLeft() - graph.getPaddingRight();
        int contentHeight = graph.getHeight() - graph.getPaddingTop() - graph.getPaddingBottom();
        assertTrue("Graph drawing exceeds its content area: " + drawn,
            drawn.left >= -1f && drawn.top >= -1f && drawn.right <= contentWidth + 1f
                && drawn.bottom <= contentHeight + 1f);
    }

    @Test public void modelTimestampDisplaysTheRefreshDeadline() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Calendar past = Calendar.getInstance();
        past.set(2020, Calendar.DECEMBER, 30, 23, 59, 0);
        long asOf = past.getTimeInMillis();
        String[] tags = { "en-US", "tr-TR", "de-DE", "zh-CN", "zh-TW", "yue-Hant-HK", "ja", "ko", "ru", "uk" };
        for (String tag : tags) {
            Locale locale = Locale.forLanguageTag(tag);
            Configuration config = new Configuration(base.getResources().getConfiguration());
            config.setLocale(locale);
            config.fontScale = 2f;
            Context context = base.createConfigurationContext(config);
            RemoteViews tile = HormoneWidgetProvider.layout(context, false, HormoneWidgetOptions.Source.ESTRADIOL,
                reading("48.0 pg/mL", asOf), R.string.hormone_widget_refresh, null, null, null);
            instrumentation.runOnMainSync(() -> {
                View host = tile.apply(context, new FrameLayout(context));
                measureCompact(context, host);
                TextView time = host.findViewById(R.id.hormone_widget_time);
                String deadline = context.getString(R.string.hormone_widget_refresh_after,
                    HormoneWidgetLocale.estimateTimestamp(context, asOf + 3_600_000));
                assertEquals(deadline, time.getText().toString());
                assertTrue(deadline, deadline.contains("31"));
                String sample = context.getString(R.string.hormone_widget_as_of,
                    HormoneWidgetLocale.estimateTimestamp(context, asOf));
                assertEquals(sample + "\n" + deadline, time.getContentDescription().toString());
                assertCompleteText(host.findViewById(R.id.hormone_widget_reading));
                assertCompleteText(time);
            });
        }
    }

    @Test public void estimateTimesSeparateTheTwoOccurrencesOfTheFallBackHour() {
        Calendar utc = Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        utc.clear();
        utc.set(2026, Calendar.NOVEMBER, 1, 5, 30);
        long first = utc.getTimeInMillis();
        TimeZone zone = TimeZone.getTimeZone("America/New_York");
        String early = HormoneWidgetLocale.estimateTimestamp(Locale.US, zone, false, first);
        String late = HormoneWidgetLocale.estimateTimestamp(Locale.US, zone, false, first + 3_600_000);
        assertTrue(early, early.contains("11/1") && early.contains("1:30") && early.contains("GMT-4"));
        assertTrue(late, late.contains("11/1") && late.contains("1:30") && late.contains("GMT-5"));
        String normal = HormoneWidgetLocale.estimateTimestamp(Locale.US, zone, true, first + 7_200_000);
        assertTrue(normal, normal.contains("11/1") && normal.contains("02:30") && !normal.contains("GMT"));
    }

    @Test public void pendingOnlyRetainsFreshEstimatesForTheSameInputs() throws Exception {
        long now = MODEL_TIME + 1_000;
        JSONObject old = update(MODEL_TIME, true, new JSONObject()
            .put("estradiol", reading("48.0 pg/mL", MODEL_TIME))
            .put("testosterone-lab", reading("50 ng/dL", MODEL_TIME)));
        JSONObject pending = update(now, false, new JSONObject().put("estradiol-lab", reading("50 pg/mL", now)));
        JSONObject kept = HormoneWidgetProvider.projectReadings(pending, old, now, "");
        assertEquals(MODEL_TIME, kept.getJSONObject("estradiol").getLong("asOf"));
        assertEquals(now, kept.getJSONObject("estradiol-lab").getLong("asOf"));
        assertFalse(kept.has("testosterone-lab"));
        assertFalse(HormoneWidgetProvider.projectReadings(pending, old, MODEL_TIME + 3_600_000, "").has("estradiol"));
        assertFalse(HormoneWidgetProvider.projectReadings(pending.put("modelReady", true), old, now, "").has("estradiol"));
        pending.put("modelReady", false);
        for (String revision : new String[] { "recordRevision", "preferencesRevision" }) {
            assertFalse(HormoneWidgetProvider.projectReadings(pending.put(revision, 2), old, now, "").has("estradiol"));
            pending.put(revision, 1);
        }
        assertFalse(HormoneWidgetProvider.projectReadings(pending.put("locale", "de-DE"), old, now, "").has("estradiol"));
    }

    @Test public void pendingKeepsALegacyEstimateOnlyWithMatchingStoredLanguage() throws Exception {
        long now = MODEL_TIME + 1_000;
        JSONObject old = update(MODEL_TIME, true, new JSONObject()
            .put("estradiol", reading("48,0 pg/mL", MODEL_TIME)));
        old.remove("locale");
        JSONObject pending = update(now, false, new JSONObject()).put("locale", "de-DE");
        String oldLocale = HormoneWidgetLocale.fromStoredLanguage("de");
        JSONObject kept = HormoneWidgetProvider.projectReadings(pending, old, now, oldLocale);
        assertEquals("48,0 pg/mL", kept.getJSONObject("estradiol").getString("reading"));
        assertFalse(HormoneWidgetProvider.projectReadings(pending, old, now, "").has("estradiol"));
        assertFalse(HormoneWidgetProvider.projectReadings(pending.put("locale", "en"), old, now, oldLocale)
            .has("estradiol"));
        assertFalse(HormoneWidgetProvider.projectReadings(pending.put("locale", "de-DE").put("preferencesRevision", 2),
            old, now, oldLocale).has("estradiol"));
    }

    @Test public void uninitializedLabAndGraphTrendHaveDistinctLabels() throws Exception {
        assertEquals(R.string.hormone_widget_refresh,
            HormoneWidgetProvider.emptyState(null, HormoneWidgetOptions.Source.ESTRADIOL_LAB, MODEL_TIME).label());
        JSONObject snapshot = new JSONObject().put("mode", "transfem");
        assertEquals(R.string.hormone_widget_no_lab,
            HormoneWidgetProvider.emptyState(snapshot, HormoneWidgetOptions.Source.ESTRADIOL_LAB, MODEL_TIME).label());
        assertEquals(R.string.hormone_widget_history_higher,
            HormoneWidgetGraph.description(new JSONArray("[[0,0],[1,1]]")));
        assertEquals(R.string.hormone_widget_history_lower,
            HormoneWidgetGraph.description(new JSONArray("[[0,1],[1,0]]")));
        assertEquals(R.string.hormone_widget_history_same,
            HormoneWidgetGraph.description(new JSONArray("[[0,1],[0.5,0],[1,1]]")));
        assertEquals(R.string.hormone_widget_history_same,
            HormoneWidgetGraph.description(new JSONArray("[[0,0.505],[1,0.495]]")));
        assertEquals(R.string.hormone_widget_history_same,
            HormoneWidgetGraph.description(new JSONArray("[[0,0.495],[1,0.505]]")));
        assertEquals(R.string.hormone_widget_history_lower,
            HormoneWidgetGraph.description(new JSONArray("[[0,0.55],[1,0.45]]")));
        assertEquals(R.string.hormone_widget_history_higher,
            HormoneWidgetGraph.description(new JSONArray("[[0,0.45],[1,0.55]]")));
    }

    @Test public void completedModelWithoutAnEstimateShowsStatusUntilItsRefreshDeadline() throws Exception {
        var source = HormoneWidgetOptions.Source.CYPROTERONE;
        JSONObject snapshot = update(MODEL_TIME, false, new JSONObject());
        long expiresAt = MODEL_TIME + 60 * 60_000L;
        var refresh = new HormoneWidgetProvider.EmptyState(R.string.hormone_widget_refresh, Long.MAX_VALUE);
        assertEquals(refresh, HormoneWidgetProvider.emptyState(null, source, MODEL_TIME));
        assertEquals(refresh, HormoneWidgetProvider.emptyState(snapshot, source, MODEL_TIME));
        snapshot.put("modelReady", true);
        snapshot = new JSONObject(snapshot.toString());
        assertEquals(new HormoneWidgetProvider.EmptyState(R.string.hormone_widget_no_estimate, expiresAt),
            HormoneWidgetProvider.emptyState(snapshot, source, expiresAt - 1));
        assertEquals(refresh, HormoneWidgetProvider.emptyState(snapshot, source, expiresAt));
        assertEquals(new HormoneWidgetProvider.EmptyState(R.string.hormone_widget_no_lab, Long.MAX_VALUE),
            HormoneWidgetProvider.emptyState(snapshot, HormoneWidgetOptions.Source.ESTRADIOL_LAB, expiresAt - 1));
        // A reading still in the snapshot may simply be expired and need a refresh.
        snapshot.getJSONObject("readings").put(source.key, reading("1.2 ng/mL", MODEL_TIME));
        assertEquals(refresh, HormoneWidgetProvider.emptyState(snapshot, source, expiresAt));
        snapshot.put("mode", "transmasc");
        assertEquals(new HormoneWidgetProvider.EmptyState(R.string.hormone_widget_unavailable, Long.MAX_VALUE),
            HormoneWidgetProvider.emptyState(snapshot, source, expiresAt - 1));
    }

    private static JSONObject update(long time, boolean ready, JSONObject readings) throws Exception {
        return new JSONObject().put("mode", "transfem").put("locale", "en").put("publishedAt", time)
            .put("recordRevision", 1).put("preferencesRevision", 1).put("modelReady", ready).put("readings", readings);
    }

    private static JSONObject reading(String value, long asOf) throws Exception {
        return new JSONObject().put("reading", value).put("asOf", asOf);
    }

    private static int dp(Context context, int value) {
        return Math.round(context.getResources().getDisplayMetrics().density * value);
    }

    private static void measureCompact(Context context, View host) {
        // Launchers can keep these bounds for already-pinned tiles after an upgrade.
        measure(context, host, 200, 184);
    }

    private static void measure(Context context, View host, int widthDp, int heightDp) {
        int width = dp(context, widthDp);
        int height = dp(context, heightDp);
        host.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        host.layout(0, 0, width, height);
    }

    private static void assertCompleteText(TextView text) {
        assertTrue(text.getText() + " needs " + text.getLayout().getHeight() + "px, has " + text.getHeight() + "px",
            text.getHeight() >= text.getLayout().getHeight());
        for (int line = 0; line < text.getLineCount(); line++)
            assertEquals(text.getText().toString(), 0, text.getLayout().getEllipsisCount(line));
    }
}
