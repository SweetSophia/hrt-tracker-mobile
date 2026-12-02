package org.askarys.hrttracker.widgets;

import android.content.Intent;
import android.net.Uri;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Collections;
import org.json.JSONObject;

@CapacitorPlugin(name = "HrtDoseWidgets")
public final class HrtDoseWidgetsPlugin extends Plugin {
    private boolean supported;
    private volatile boolean destroyed;
    @Override
    public void load() {
        supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            && !bridge.getConfig().isUsingLegacyBridge() && bridge.getServerUrl() == null
            && bridge.getAllowedOriginRules().equals(Collections.singleton("https://localhost"));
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
            boolean last = DoseWidgetState.finish(token);
            bridge.executeOnMainThread(() -> {
                Intent current = getActivity().getIntent();
                if (last && Boolean.TRUE.equals(call.getBoolean("returnToLauncher", false)) && current != null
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
        DoseWidgetState.releaseClaim();
    }
    private static void fail(PluginCall call) {
        call.reject("Dose widget unavailable.", "WIDGET_UNAVAILABLE");
    }
}
