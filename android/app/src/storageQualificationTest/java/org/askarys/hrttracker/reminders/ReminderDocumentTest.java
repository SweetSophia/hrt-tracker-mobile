package org.askarys.hrttracker.reminders;

import static org.askarys.hrttracker.storage.StorageBridgeTest.evaluate;
import static org.askarys.hrttracker.storage.StorageBridgeTest.waitFor;
import static org.junit.Assert.*;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import org.askarys.hrttracker.spike.MainActivity;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;

public final class ReminderDocumentTest {
    @Test public void reloadReleasesTheOldDocumentsUncommittedDeletion() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertTrue(context.getPackageName().endsWith(".storagequalification"));
        SharedPreferences prefs = context.getSharedPreferences("hrt_dose_reminders", Context.MODE_PRIVATE);
        assertFalse("Use a fresh qualification install", DoseReminders.enabled(context));
        String plan = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        JSONArray rules = new JSONArray().put(new JSONObject().put("planKey", plan).put("firstDay", 20000)
            .put("intervalDays", 1).put("minuteOfDay", 600).put("excludedDays", new JSONArray()));
        JSONObject text = new JSONObject().put("title", "Test").put("body", "Test").put("channel", "Test");
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            // Isolate the native bridge from the tracker's own automatic schedule submission.
            activity.onActivity(a -> a.getBridge().getWebView().loadUrl("https://localhost/reminder-document-test.html"));
            String ready = "document.title === 'Reminder document test' && Boolean(window.Capacitor?.Plugins?.HrtDoseReminders)";
            waitFor(activity, ready);
            assertTrue(DoseReminders.setEnabled(context, true));
            String plugin = "Capacitor.Plugins.HrtDoseReminders";
            evaluate(activity, "window.oldDocument=true; " + plugin
                + ".openScheduleSession().then(s => window.sessionToken=s.documentToken); void 0");
            waitFor(activity, "typeof window.sessionToken === 'string'");
            JSONObject old = new JSONObject().put("documentToken",
                new JSONTokener(evaluate(activity, "window.sessionToken")).nextValue())
                .put("recordRevision", 1).put("planKey", plan);
            JSONObject snapshot = new JSONObject().put("recordRevision", 1).put("rules", rules).put("text", text);
            syncSchedule(activity, plugin, snapshot);
            assertEquals(1, new JSONObject(prefs.getString("config", "")).getJSONArray("rules").length());
            evaluate(activity, plugin + ".cancelPlan(" + old + ").then(() => window.canceled=true); void 0");
            waitFor(activity, "window.canceled === true");
            syncSchedule(activity, plugin, snapshot);
            assertEquals(0, new JSONObject(prefs.getString("config", "")).getJSONArray("rules").length());

            activity.onActivity(a -> a.getBridge().getWebView().reload());
            waitFor(activity, "!window.oldDocument && " + ready);
            evaluate(activity, plugin + ".openScheduleSession().then(s => window.sessionToken=s.documentToken); void 0");
            waitFor(activity, "typeof window.sessionToken === 'string'");
            // Replay a request from the old document after the new one has opened its session.
            evaluate(activity, plugin + ".cancelPlan(" + old + ").then(() => window.late='accepted',"
                + "e => window.late=e.code); void 0");
            waitFor(activity, "typeof window.late === 'string'");
            assertEquals("\"REMINDERS_UNAVAILABLE\"", evaluate(activity, "window.late"));
            syncSchedule(activity, plugin, snapshot);
            JSONArray restored = new JSONObject(prefs.getString("config", "")).getJSONArray("rules");
            assertEquals("The new document should restore the saved plan", 1, restored.length());
            assertEquals(plan, restored.getJSONObject(0).getString("planKey"));
        } finally {
            DoseReminders.setEnabled(context, false);
        }
    }

    private static void syncSchedule(ActivityScenario<MainActivity> activity, String plugin, JSONObject snapshot)
        throws Exception {
        evaluate(activity, "window.synced=false; " + plugin
            + ".syncSchedule({..." + snapshot + ", documentToken:window.sessionToken})"
            + ".then(() => window.synced=true); void 0");
        waitFor(activity, "window.synced === true");
    }
}
