package org.askarys.hrttracker.widgets;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.os.SystemClock;
import android.view.ViewConfiguration;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.askarys.hrttracker.storage.NativeSecretStore;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Records are owned by the web record controller. Only the launcher projection and tile bindings are cached here. */
final class DoseWidgetState {
    static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private final NativeSecretStore files;
    private static final ArrayDeque<JSONObject> opens = new ArrayDeque<>();
    private static String claimed;
    private static int lastQuickTile = AppWidgetManager.INVALID_APPWIDGET_ID;
    private static String lastQuickSlot;
    private static long lastQuickTap;

    DoseWidgetState(Context context) {
        files = new NativeSecretStore(context, "dose-widgets");
    }

    JSONObject snapshot() throws Exception {
        String stored = files.get("snapshot");
        if (stored == null)
            return new JSONObject();
        JSONObject snapshot = new JSONObject(stored);
        // UTC instants in this projection describe local slots in the publishing time zone.
        if (!TimeZone.getDefault().getID().equals(snapshot.optString("zone")))
            return new JSONObject();
        return snapshot;
    }
    void publish(JSONObject snapshot) throws Exception {
        snapshot.put("zone", TimeZone.getDefault().getID());
        String value = snapshot.toString();
        if (!value.equals(files.get("snapshot")))
            files.set("snapshot", value);
    }
    JSONObject binding(int id) throws Exception {
        String value = files.get("tile-" + id);
        return value == null ? new JSONObject() : new JSONObject(value);
    }
    void bind(int id, String key, String time) throws Exception {
        bind(id, key, time, DoseWidgetAppearance.LIGHT);
    }
    void bind(int id, String key, String time, String theme) throws Exception {
        files.set("tile-" + id,
            new JSONObject()
                .put("key", key)
                .put("time", time)
                .put("theme", DoseWidgetAppearance.normalizeTheme(theme))
                .put("generation", UUID.randomUUID().toString())
                .toString());
    }
    static String theme(JSONObject binding) {
        return DoseWidgetAppearance.normalizeTheme(binding == null ? null : binding.optString("theme"));
    }
    void remove(int id) throws Exception {
        files.remove("tile-" + id);
    }
    static boolean owns(Context context, int id) {
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(context).getAppWidgetInfo(id);
        return info != null && new ComponentName(context, DoseWidgetProvider.class).equals(info.provider);
    }
    static JSONArray array(JSONObject o, String name) {
        JSONArray value = o.optJSONArray(name);
        return value == null ? new JSONArray() : value;
    }
    static JSONObject item(JSONObject snapshot, String key) {
        JSONArray items = array(snapshot, "items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && key.equals(item.optString("key")))
                return item;
        }
        return null;
    }
    static boolean hasTime(JSONObject item, String time) {
        if (item == null)
            return false;
        JSONArray times = array(item, "times");
        for (int i = 0; i < times.length(); i++)
            if (time.equals(times.optString(i)))
                return true;
        return false;
    }
    static JSONObject row(JSONObject item, String time, long now) {
        String day = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(now);
        JSONArray rows = array(item, "rows");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row != null && (day + "T" + time).equals(row.optString("slot")))
                return row;
        }
        return null;
    }
    static String primary(String state, long now, long due, long reviewAt, long eventAt) {
        if (eventAt > 0 && ("scheduled".equals(state) || "logged".equals(state)))
            return now >= eventAt ? "logged" : "upcoming";
        if ("logged".equals(state) || "skipped".equals(state))
            return state;
        if ("scheduled".equals(state))
            return "upcoming";
        if (!"pending".equals(state))
            return "open";
        if (now < due)
            return "upcoming";
        return reviewAt > 0 && now >= reviewAt ? "review" : "log";
    }
    static String primary(JSONObject row, long now) {
        return primary(row.optString("state"), now, row.optLong("ms"), row.optLong("reviewAt"), row.optLong("eventAt"));
    }
    static String action(String tap, String primary, boolean undoable, String expectedEvent, String actualEvent) {
        if ("log".equals(tap) && ("log".equals(primary) || "review".equals(primary)))
            return primary;
        if ("review".equals(tap) && "review".equals(primary))
            return tap;
        if ("logged".equals(primary) && expectedEvent != null && expectedEvent.equals(actualEvent)
            && ("edit".equals(tap) || ("undo".equals(tap) && undoable)))
            return tap;
        return null;
    }
    // A cold tap creates the process before it launches the WebView. No externally supplied URL or Intent is a command.
    static synchronized String enqueue(int tileId, String key, String slot, String kind, String eventId) throws JSONException {
        long now = SystemClock.elapsedRealtime();
        // Log and Undo occupy the same space. A fast second tap can reach the freshly painted button.
        if (tileId == lastQuickTile && slot.equals(lastQuickSlot) && now - lastQuickTap <= ViewConfiguration.getDoubleTapTimeout())
            return null;
        for (JSONObject entry : opens) {
            if (key.equals(entry.getString("key")) && slot.equals(entry.getString("slot"))
                && kind.equals(entry.getString("kind"))
                && java.util.Objects.equals(eventId, entry.optString("eventId", null)))
                return null;
        }
        if ("log".equals(kind) || "undo".equals(kind)) {
            lastQuickTile = tileId;
            lastQuickSlot = slot;
            lastQuickTap = now;
        }
        String token = UUID.randomUUID().toString();
        opens.add(new JSONObject()
                .put("token", token)
                .put("key", key)
                .put("slot", slot)
                .put("kind", kind)
                .put("eventId", eventId));
        return token;
    }
    static synchronized JSONObject take() {
        JSONObject head = opens.peek();
        if (head == null || claimed != null)
            return null;
        claimed = head.optString("token");
        return head;
    }
    static synchronized boolean finish(String token) {
        if (token == null || !token.equals(claimed))
            return false;
        opens.remove();
        claimed = null;
        return opens.isEmpty();
    }
    static synchronized void releaseClaim() {
        claimed = null;
    }
}
