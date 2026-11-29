package org.askarys.hrttracker.reminders;

import android.Manifest;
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
        if (acceptOpen(intent)) notifyListeners("reminderOpen", new JSObject());
    }

    @Override protected void handleOnResume() {
        if (supported) DoseReminders.refresh(getContext(), false);
    }

    private boolean acceptOpen(Intent intent) {
        if (!supported || intent == null || !DoseReminders.OPEN.equals(intent.getAction())) return false;
        Uri uri = intent.getData();
        if (uri == null || !"hrttracker".equals(uri.getScheme()) || !"reminder".equals(uri.getEncodedAuthority())) return false;
        String path = uri.getEncodedPath();
        if (path == null || !OPEN_PATH.matcher(path).matches() || uri.getQuery() != null || uri.getFragment() != null) return false;
        String token = path.substring(1);
        if (pendingTokens.contains(token) || !DoseReminders.recognizesOpen(getContext(), token)) return false;
        pendingTokens.addLast(token);
        return true;
    }

    @PluginMethod public void getStatus(PluginCall call) {
        onBundledPage(call, () -> call.resolve(status()));
    }

    @PluginMethod public void setEnabled(PluginCall call) {
        onBundledPage(call, () -> {
            Object enabled = call.getData().opt("enabled");
            if (!(enabled instanceof Boolean value) || !DoseReminders.setEnabled(getContext(), value)) {
                reject(call);
                return;
            }
            if (value && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "notificationPermissionResult");
            } else {
                call.resolve(status());
            }
        });
    }

    @PermissionCallback private void notificationPermissionResult(PluginCall call) {
        if (call == null) return;
        onBundledPage(call, () -> {
            DoseReminders.refresh(getContext(), false);
            call.resolve(status());
        });
    }

    @PluginMethod public void syncSchedule(PluginCall call) {
        onBundledPage(call, () -> {
            try {
                switch (DoseReminders.replace(getContext(), call.getData().getJSONArray("rules"),
                    call.getData().getJSONObject("text"))) {
                    case READY -> call.resolve();
                    case RECOVERING -> call.reject("Android is retrying reminder scheduling.", "REMINDERS_RECOVERING");
                    case NOT_SAVED -> reject(call);
                }
            } catch (JSONException invalid) {
                reject(call);
            }
        });
    }

    @PluginMethod public void takeOpen(PluginCall call) {
        onBundledPage(call, () -> {
            try {
                JSONObject target = null;
                while (!pendingTokens.isEmpty() && target == null) {
                    target = DoseReminders.take(getContext(), pendingTokens.peekFirst());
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
        result.put("notificationsAllowed", DoseReminders.notificationsAllowed(getContext()));
        result.put("exactAlarmsAllowed", DoseReminders.exactAlarmsAllowed(getContext()));
        return result;
    }

    private void onBundledPage(PluginCall call, Runnable work) {
        bridge.executeOnMainThread(() -> {
            if (!supported || getActivity().isDestroyed()) {
                reject(call);
                return;
            }
            String url = bridge.getWebView().getUrl();
            Uri uri = Uri.parse(url == null ? "" : url);
            if (!"https".equals(uri.getScheme()) || !"localhost".equals(uri.getEncodedAuthority())) {
                reject(call);
                return;
            }
            try {
                work.run();
            } catch (RuntimeException unavailable) {
                reject(call);
            }
        });
    }

    private static void reject(PluginCall call) {
        call.reject("Dose reminders are unavailable.", "REMINDERS_UNAVAILABLE");
    }
}
