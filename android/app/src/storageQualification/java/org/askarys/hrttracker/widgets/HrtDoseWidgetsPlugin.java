package org.askarys.hrttracker.widgets;

import android.content.Intent;
import android.net.Uri;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import org.json.JSONObject;

@CapacitorPlugin(name = "HrtDoseWidgets")
public final class HrtDoseWidgetsPlugin extends Plugin {
    private static volatile WeakReference<HrtDoseWidgetsPlugin> activeInstance = new WeakReference<>(null);
    private static final ConcurrentHashMap<String, Consumer<Boolean>> silentWaiters = new ConcurrentHashMap<>();

    private boolean supported;
    private volatile boolean destroyed;

    @Override
    public void load() {
        supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            && !bridge.getConfig().isUsingLegacyBridge() && bridge.getServerUrl() == null
            && bridge.getAllowedOriginRules().equals(Collections.singleton("https://localhost"));
        if (supported) {
            activeInstance = new WeakReference<>(this);
            refreshWidgetsAsync();
        }
    }

    static boolean isReadyForSilent() {
        HrtDoseWidgetsPlugin plugin = activeInstance.get();
        return plugin != null && !plugin.destroyed && plugin.supported && plugin.bridge != null;
    }

    private void refreshWidgetsAsync() {
        android.content.Context context = getContext();
        if (context == null)
            return;
        android.content.Context appContext = context.getApplicationContext();
        DoseWidgetState.IO.execute(() -> {
            try {
                DoseWidgetProvider.refresh(appContext);
            } catch (Exception ignored) { /* Refresh will retry on next publish or system update. */
            }
        });
    }

    /** Wake an already-running WebView in the background so quick Log/Undo taps don't flash MainActivity. */
    static boolean dispatchSilent(String token, Consumer<Boolean> onFinish) {
        HrtDoseWidgetsPlugin plugin = activeInstance.get();
        if (plugin == null || plugin.destroyed || !plugin.supported || plugin.bridge == null)
            return false;
        silentWaiters.put(token, onFinish);
        plugin.bridge.executeOnMainThread(() -> {
            if (plugin.destroyed || plugin.bridge.getWebView() == null) {
                Consumer<Boolean> waiter = silentWaiters.remove(token);
                if (waiter != null)
                    waiter.accept(false);
                return;
            }
            plugin.notifyListeners("widgetAction", new JSObject());
        });
        return true;
    }

    static void cancelSilent(String token) {
        if (token != null)
            silentWaiters.remove(token);
    }

    private interface Work {
        void run() throws Exception;
    }

    private void run(PluginCall call, Work work) {
        bridge.executeOnMainThread(() -> {
            String url = bridge.getWebView().getUrl();
            Uri uri = Uri.parse(url == null ? "" : url);
            if (!supported || destroyed || !"https".equals(uri.getScheme()) || !"localhost".equals(uri.getHost())
                || uri.getPort() != -1 || uri.getUserInfo() != null) {
                fail(call);
                return;
            }
            DoseWidgetState.IO.execute(() -> {
                if (destroyed) {
                    fail(call);
                    return;
                }
                try {
                    work.run();
                } catch (Exception unavailable) {
                    fail(call);
                }
            });
        });
    }

    @PluginMethod
    public void publish(PluginCall call) {
        run(call, () -> {
            JSONObject snapshot = call.getObject("snapshot");
            if (snapshot == null || snapshot.optJSONArray("items") == null
                || snapshot.optJSONObject("labels") == null) {
                fail(call);
                return;
            }
            new DoseWidgetState(getContext()).publish(snapshot);
            DoseWidgetProvider.refresh(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void takeAction(PluginCall call) {
        run(call, () -> {
            JSONObject action = DoseWidgetState.take();
            JSObject result = new JSObject();
            result.put("action", action == null ? JSONObject.NULL : action);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void finishAction(PluginCall call) {
        run(call, () -> {
            String token = call.getString("token");
            boolean returnToLauncher = Boolean.TRUE.equals(call.getBoolean("returnToLauncher", false));
            boolean last = DoseWidgetState.finish(token);
            Consumer<Boolean> waiter = token == null ? null : silentWaiters.remove(token);
            bridge.executeOnMainThread(() -> {
                if (waiter != null) {
                    waiter.accept(returnToLauncher);
                    call.resolve();
                    return;
                }
                Intent current = getActivity().getIntent();
                if (last && returnToLauncher && current != null
                    && token != null && token.equals(current.getStringExtra(DoseWidgetTap.OPEN_TOKEN))) {
                    current.removeExtra(DoseWidgetTap.OPEN_TOKEN);
                    getActivity().moveTaskToBack(true);
                }
                call.resolve();
            });
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent != null && intent.hasExtra(DoseWidgetTap.OPEN_TOKEN)) {
            getActivity().setIntent(intent);
            notifyListeners("widgetAction", new JSObject());
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        if (activeInstance.get() == this)
            activeInstance.clear();
        for (String token : silentWaiters.keySet()) {
            Consumer<Boolean> waiter = silentWaiters.remove(token);
            if (waiter != null)
                waiter.accept(false);
        }
        DoseWidgetState.releaseClaim();
        refreshWidgetsAsync();
    }

    private static void fail(PluginCall call) {
        call.reject("Dose widget unavailable.", "WIDGET_UNAVAILABLE");
    }
}
