package org.askarys.hrttracker.widgets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.drawable.GradientDrawable;
import android.view.View;
import android.widget.FrameLayout;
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
        HormoneWidgetOptions.setLanguage(context, HormoneWidgetLocale.resourceTag("de-DE"));
        Context localized = HormoneWidgetLocale.localized(context);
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
        Context base = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.setLocale(Locale.ENGLISH);
        Context context = base.createConfigurationContext(config);
        int description = HormoneWidgetGraph.description(new JSONArray("[[0.5,0],[1,1]]"));
        assertEquals("The last plotted estimate is higher than the first.", context.getString(description));
    }

    @Test public void modelTimestampDisplaysTheRefreshDeadline() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context base = instrumentation.getTargetContext();
        Configuration config = new Configuration(base.getResources().getConfiguration());
        config.setLocale(Locale.ENGLISH);
        Context context = base.createConfigurationContext(config);
        long asOf = System.currentTimeMillis();
        RemoteViews tile = HormoneWidgetProvider.layout(context, false, HormoneWidgetOptions.Source.ESTRADIOL,
            reading("48.0 pg/mL", asOf), R.string.hormone_widget_refresh, null, null, null);
        instrumentation.runOnMainSync(() -> {
            View host = tile.apply(context, new FrameLayout(context));
            TextView time = host.findViewById(R.id.hormone_widget_time);
            String deadline = "Refresh after " + HormoneWidgetLocale.timestamp(context, asOf + 3_600_000);
            assertEquals(deadline, time.getText().toString());
            assertEquals("As of " + HormoneWidgetLocale.timestamp(context, asOf) + "\n" + deadline,
                time.getContentDescription().toString());
        });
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
            HormoneWidgetProvider.emptyLabel(null, HormoneWidgetOptions.Source.ESTRADIOL_LAB));
        JSONObject snapshot = new JSONObject().put("mode", "transfem");
        assertEquals(R.string.hormone_widget_no_lab,
            HormoneWidgetProvider.emptyLabel(snapshot, HormoneWidgetOptions.Source.ESTRADIOL_LAB));
        assertEquals(R.string.hormone_widget_history_higher,
            HormoneWidgetGraph.description(new JSONArray("[[0,0],[1,1]]")));
        assertEquals(R.string.hormone_widget_history_lower,
            HormoneWidgetGraph.description(new JSONArray("[[0,1],[1,0]]")));
        assertEquals(R.string.hormone_widget_history_same,
            HormoneWidgetGraph.description(new JSONArray("[[0,1],[0.5,0],[1,1]]")));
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
        int width = dp(context, HormoneWidgetProvider.WIDTH_DP);
        int height = dp(context, HormoneWidgetProvider.HEIGHT_DP);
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
