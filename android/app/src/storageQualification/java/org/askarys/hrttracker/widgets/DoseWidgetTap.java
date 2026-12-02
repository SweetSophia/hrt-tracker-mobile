package org.askarys.hrttracker.widgets;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import org.askarys.hrttracker.spike.MainActivity;
import org.json.JSONObject;

/** Only an immutable launcher PendingIntent can open this non-exported activity. */
public final class DoseWidgetTap extends Activity {
    static final String OPEN_TOKEN = "org.askarys.hrttracker.widgetToken";
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (saved != null) {
            finish();
            return;
        }
        Intent intent = getIntent();
        DoseWidgetState.IO.execute(() -> {
            String token = null;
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
                        if (action != null)
                            token = DoseWidgetState.enqueue(key, row.getString("slot"), action, event);
                    }
                }
                if (token == null)
                    DoseWidgetProvider.refresh(this);
            } catch (Exception unavailable) { /* No command was authorized. */
            }
            final String open = token;
            runOnUiThread(() -> {
                if (open != null)
                    startActivity(new Intent(this, MainActivity.class)
                            .putExtra(OPEN_TOKEN, open)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
                finish();
            });
        });
    }
}
