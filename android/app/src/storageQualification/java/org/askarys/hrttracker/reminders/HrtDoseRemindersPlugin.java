package org.askarys.hrttracker.reminders;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "HrtDoseReminders",
    permissions = @Permission(alias = "notifications", strings = Manifest.permission.POST_NOTIFICATIONS)
)
public final class HrtDoseRemindersPlugin extends Plugin {
    private static final Pattern OPEN_PATH = Pattern.compile("/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private boolean supported;
    private volatile boolean destroyed;
    private final Object cancellationOwner = new Object();
    // The serial reminder worker owns the current document token and the pending notification queue.
    private String documentToken;
    private final ArrayDeque<String> pendingTokens = new ArrayDeque<>();

    @Override public void load() {
        bridge.getWebView().removeJavascriptInterface("androidBridge");
        try {
            supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                && !bridge.getConfig().isUsingLegacyBridge() && bridge.getServerUrl() == null
                && bridge.getAllowedOriginRules().equals(Collections.singleton("https://localhost"));
        } catch (RuntimeException unavailable) {
            supported = false;
        }
        acceptOpen(getActivity().getIntent());
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        acceptOpen(intent);
    }

    @Override protected void handleOnResume() {
        if (!supported) return;
        Context context = getContext().getApplicationContext();
        DoseReminders.WORKER.execute(() -> {
            if (destroyed) return;
            try {
                DoseReminders.refresh(context, false);
            } catch (RuntimeException unavailable) {
                // Reconciliation already armed a recovery wake when there was work to finish.
            }
        });
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        Object owner = cancellationOwner;
        DoseReminders.WORKER.execute(() -> DoseReminders.abandonPlanCancellations(owner));
    }

    private void acceptOpen(Intent intent) {
        if (!supported || intent == null || !DoseReminders.OPEN.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null || !"hrttracker".equals(uri.getScheme()) || !"reminder".equals(uri.getEncodedAuthority())) return;
        String path = uri.getEncodedPath();
        if (path == null || !OPEN_PATH.matcher(path).matches() || uri.getQuery() != null || uri.getFragment() != null) return;
        String token = path.substring(1);
        Context context = getContext().getApplicationContext();
        DoseReminders.WORKER.execute(() -> {
            if (destroyed || pendingTokens.contains(token)) return;
            try {
                if (!DoseReminders.recognizesOpen(context, token)) return;
            } catch (JSONException | RuntimeException unavailable) {
                return;
            }
            pendingTokens.addLast(token);
            bridge.executeOnMainThread(() -> {
                if (!destroyed) notifyListeners("reminderOpen", new JSObject());
            });
        });
    }

    @PluginMethod public void getStatus(PluginCall call) {
        onWorker(call, () -> call.resolve(status()));
    }

    @PluginMethod public void setEnabled(PluginCall call) {
        onWorker(call, () -> {
            Object enabled = call.getData().opt("enabled");
            if (!(enabled instanceof Boolean value) || !DoseReminders.setEnabled(getContext(), value)) {
                reject(call);
                return;
            }
            if (value && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
                onBundledPage(call, () -> requestPermissionForAlias("notifications", call, "notificationPermissionResult"));
            } else {
                call.resolve(status());
            }
        });
    }

    @PermissionCallback private void notificationPermissionResult(PluginCall call) {
        if (call == null) return;
        onWorker(call, () -> {
            DoseReminders.refresh(getContext(), false);
            call.resolve(status());
        });
    }

    @PluginMethod public void openScheduleSession(PluginCall call) {
        onWorker(call, () -> {
            // A new document must reread the saved records before its first schedule submission.
            // Retire only this plugin's ownership. The durable rules stay pruned until that submission.
            DoseReminders.abandonPlanCancellations(cancellationOwner);
            documentToken = UUID.randomUUID().toString();
            call.resolve(new JSObject().put("documentToken", documentToken));
        });
    }

    private void onScheduleSession(PluginCall call, Runnable work) {
        onWorker(call, () -> {
            if (documentToken != null && documentToken.equals(call.getString("documentToken"))) work.run();
            else reject(call);
        });
    }

    @PluginMethod public void cancelPlan(PluginCall call) {
        onScheduleSession(call, () -> {
            try {
                String token = call.getData().get("planKey") instanceof String planKey
                    ? DoseReminders.cancelPlan(getContext(), planKey, recordRevision(call), cancellationOwner) : null;
                if (token != null) call.resolve(new JSObject().put("cancellationToken", token));
                else reject(call);
            } catch (JSONException invalid) {
                reject(call);
            }
        });
    }

    @PluginMethod public void releasePlanCancellation(PluginCall call) {
        onScheduleSession(call, () -> {
            try {
                if (call.getData().get("planKey") instanceof String planKey
                    && call.getData().get("cancellationToken") instanceof String token
                    && DoseReminders.releasePlanCancellation(getContext(), planKey, token, cancellationOwner)) call.resolve();
                else reject(call);
            } catch (JSONException invalid) {
                reject(call);
            }
        });
    }

    @PluginMethod public void syncSchedule(PluginCall call) {
        onScheduleSession(call, () -> {
            try {
                switch (DoseReminders.replace(getContext(), call.getData().getJSONArray("rules"),
                    call.getData().getJSONObject("text"), recordRevision(call))) {
                    case READY -> call.resolve();
                    case RECOVERING -> call.reject("Android is retrying reminder scheduling.", "REMINDERS_RECOVERING");
                    case INCOMPLETE -> call.reject("Some reminders are unavailable.", "REMINDERS_INCOMPLETE");
                    case NOT_SAVED -> reject(call);
                }
            } catch (JSONException invalid) {
                reject(call);
            }
        });
    }

    private static long recordRevision(PluginCall call) throws JSONException {
        if (call.getData().get("recordRevision") instanceof Number supplied) {
            long revision = supplied.longValue();
            if (revision >= 0 && revision <= 9_007_199_254_740_991L && supplied.doubleValue() == revision) return revision;
        }
        throw new JSONException("Invalid reminder record revision");
    }

    @PluginMethod public void takeOpen(PluginCall call) {
        onWorker(call, () -> {
            try {
                JSONObject target = null;
                while (!pendingTokens.isEmpty() && target == null) {
                    target = DoseReminders.open(getContext(), pendingTokens.peekFirst());
                    pendingTokens.removeFirst();
                }
                JSObject result = new JSObject();
                result.put("target", target == null ? JSONObject.NULL : target);
                call.resolve(result);
            } catch (JSONException unavailable) {
                reject(call);
            }
        });
    }

    @PluginMethod public void acknowledgeOpen(PluginCall call) {
        onWorker(call, () -> {
            try {
                DoseReminders.acknowledgeOpen(getContext(), call.getString("token"));
                call.resolve();
            } catch (JSONException unavailable) {
                reject(call);
            }
        });
    }

    @PluginMethod public void openSettings(PluginCall call) {
        onBundledPage(call, () -> {
            String kind = call.getString("kind");
            String app = getContext().getPackageName();
            Uri appUri = Uri.fromParts("package", app, null);
            Intent settings;
            if ("exact".equals(kind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                settings = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, appUri);
            } else if ("notifications".equals(kind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app);
            } else if ("notifications".equals(kind)) {
                settings = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, appUri);
            } else {
                reject(call);
                return;
            }
            getActivity().startActivity(settings);
            call.resolve();
        });
    }

    private JSObject status() {
        JSObject result = new JSObject();
        result.put("enabled", DoseReminders.enabled(getContext()));
        result.put("cleanupPending", DoseReminders.cleanupPending(getContext()));
        result.put("notificationsAllowed", DoseReminders.notificationsAllowed(getContext()));
        result.put("exactAlarmsAllowed", DoseReminders.exactAlarmsAllowed(getContext()));
        return result;
    }

    private void onWorker(PluginCall call, Runnable work) {
        // Check the WebView on the main thread and serialize disk and alarm work with receiver events.
        onBundledPage(call, () -> DoseReminders.WORKER.execute(() -> {
            if (destroyed) reject(call);
            else runOrReject(call, work);
        }));
    }

    private void onBundledPage(PluginCall call, Runnable work) {
        bridge.executeOnMainThread(() -> {
            if (destroyed || !supported || getActivity().isDestroyed()) {
                reject(call);
                return;
            }
            String url = bridge.getWebView().getUrl();
            Uri uri = Uri.parse(url == null ? "" : url);
            if (!"https".equals(uri.getScheme()) || !"localhost".equals(uri.getEncodedAuthority())) {
                reject(call);
                return;
            }
            runOrReject(call, work);
        });
    }

    private static void runOrReject(PluginCall call, Runnable work) {
        try {
            work.run();
        } catch (RuntimeException unavailable) {
            reject(call);
        }
    }

    private static void reject(PluginCall call) {
        call.reject("Dose reminders are unavailable.", "REMINDERS_UNAVAILABLE");
    }
}
