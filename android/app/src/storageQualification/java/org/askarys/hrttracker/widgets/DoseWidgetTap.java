package org.askarys.hrttracker.widgets;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Window;
import android.view.WindowManager;
import java.util.concurrent.atomic.AtomicBoolean;
import org.askarys.hrttracker.spike.MainActivity;
import org.json.JSONObject;

/** Only an immutable launcher PendingIntent can open this non-exported activity. */
public final class DoseWidgetTap extends Activity {
    static final String OPEN_TOKEN = "org.askarys.hrttracker.widgetToken";
    private static final long SILENT_TIMEOUT_MS = 750L;

    private final Handler main = new Handler(Looper.getMainLooper());
    private String pendingToken;
    private Runnable pendingFallback;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        configureTransparentWindow();
        suppressTransitions();
        if (saved != null) {
            finishSilently();
            return;
        }
        Intent intent = getIntent();
        DoseWidgetState.IO.execute(() -> {
            String token = null;
            String resolvedAction = null;
            try {
                int id = intent.getIntExtra("id", -1);
                if (DoseWidgetState.owns(this, id)) {
                    DoseWidgetState state = new DoseWidgetState(this);
                    JSONObject binding = state.binding(id);
                    String key = binding.getString("key");
                    JSONObject item = DoseWidgetState.item(state.snapshot(), key);
                    long now = System.currentTimeMillis();
                    JSONObject row = item == null ? null : DoseWidgetState.row(item, binding.getString("time"), now);
                    if (binding.getString("generation").equals(intent.getStringExtra("generation")) && row != null
                        && row.getString("slot").equals(intent.getStringExtra("slot"))) {
                        String event = row.optString("eventId", null);
                        String action =
                            DoseWidgetState.action(intent.getStringExtra("kind"), DoseWidgetState.primary(row, now),
                                row.optBoolean("undoable"), intent.getStringExtra("eventId"), event);
                        if (action != null) {
                            resolvedAction = action;
                            token = DoseWidgetState.enqueue(id, key, row.getString("slot"), action, event);
                        }
                    }
                }
                if (token == null)
                    DoseWidgetProvider.refresh(this);
            } catch (Exception unavailable) { /* No command was authorized. */
            }
            final String open = token;
            final String action = resolvedAction;
            runOnUiThread(() -> handleResult(open, action));
        });
    }

    private void handleResult(String open, String action) {
        if (isFinishing() || isDestroyed())
            return;
        if (open == null) {
            finishSilently();
            return;
        }
        if ("log".equals(action) || "undo".equals(action)) {
            AtomicBoolean settled = new AtomicBoolean(false);
            Runnable fallback = () -> {
                if (settled.compareAndSet(false, true)) {
                    HrtDoseWidgetsPlugin.cancelSilent(open);
                    openMainActivity(open);
                }
            };
            boolean dispatched = HrtDoseWidgetsPlugin.dispatchSilent(open, returnToLauncher -> main.post(() -> {
                if (settled.compareAndSet(false, true)) {
                    main.removeCallbacks(fallback);
                    pendingFallback = null;
                    pendingToken = null;
                    if (Boolean.TRUE.equals(returnToLauncher))
                        finishSilently();
                    else
                        openMainActivity(open);
                }
            }));
            if (dispatched) {
                pendingToken = open;
                pendingFallback = fallback;
                main.postDelayed(fallback, SILENT_TIMEOUT_MS);
                return;
            }
        }
        openMainActivity(open);
    }

    private void openMainActivity(String open) {
        if (!isFinishing() && !isDestroyed()) {
            startActivity(new Intent(this, MainActivity.class)
                    .putExtra(OPEN_TOKEN, open)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        }
        finishSilently();
    }

    private void finishSilently() {
        finish();
        suppressTransitions();
    }

    private void configureTransparentWindow() {
        Window window = getWindow();
        if (window == null)
            return;
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
            | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attrs);
        }
    }

    @SuppressWarnings("deprecation")
    private void suppressTransitions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0);
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0);
        } else {
            overridePendingTransition(0, 0);
        }
    }

    @Override
    protected void onDestroy() {
        if (pendingFallback != null)
            main.removeCallbacks(pendingFallback);
        if (pendingToken != null)
            HrtDoseWidgetsPlugin.cancelSilent(pendingToken);
        super.onDestroy();
    }
}
