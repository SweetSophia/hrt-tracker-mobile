package org.askarys.hrttracker.widgets;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;
import org.json.JSONObject;

/** Each launcher instance has its own plan and local clock time. Back cancels without changing the existing binding. */
public final class DoseWidgetConfigure extends Activity {
    private int id;
    private LinearLayout list;
    private boolean saving;
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        setResult(RESULT_CANCELED);
        if (!DoseWidgetState.owns(this, id)) {
            finish();
            return;
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        ScrollView scroll = new ScrollView(this);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(20 * getResources().getDisplayMetrics().density);
        list.setPadding(padding, padding, padding, padding);
        scroll.addView(list);
        setContentView(scroll);
    }
    @Override
    protected void onResume() {
        super.onResume();
        loadChoices();
    }
    private void loadChoices() {
        if (list == null || saving)
            return;
        DoseWidgetState.IO.execute(() -> {
            JSONObject snapshot;
            try {
                snapshot = new DoseWidgetState(this).snapshot();
            } catch (Exception unavailable) {
                snapshot = new JSONObject();
            }
            final JSONObject current = snapshot;
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed() && !saving)
                    show(current);
            });
        });
    }
    private void show(JSONObject snapshot) {
        list.removeAllViews();
        TextView heading = new TextView(this);
        String title = DoseWidgetProvider.text(snapshot, "choose", getString(R.string.widget_choose));
        setTitle(title);
        heading.setText(title);
        heading.setTextSize(22);
        list.addView(heading);
        JSONArray items = DoseWidgetState.array(snapshot, "items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null)
                continue;
            JSONArray times = DoseWidgetState.array(item, "times");
            for (int j = 0; j < times.length(); j++) {
                String time = times.optString(j);
                Button choose = new Button(this);
                choose.setAllCaps(false);
                choose.setText(item.optString("label") + "   " + time);
                choose.setOnClickListener(v -> select(item.optString("key"), time));
                list.addView(choose);
            }
        }
        if (list.getChildCount() == 1) {
            TextView empty = new TextView(this);
            empty.setText(getString(R.string.widget_empty));
            list.addView(empty);
            Button open = new Button(this);
            open.setText(DoseWidgetProvider.text(snapshot, "open", getString(R.string.widget_open)));
            open.setOnClickListener(v -> startActivity(new Intent(this, MainActivity.class)));
            list.addView(open);
        }
    }
    private void select(String key, String time) {
        if (saving)
            return;
        saving = true;
        DoseWidgetState.IO.execute(() -> {
            try {
                DoseWidgetState state = new DoseWidgetState(this);
                if (!DoseWidgetState.owns(this, id)
                    || !DoseWidgetState.hasTime(DoseWidgetState.item(state.snapshot(), key), time))
                    throw new IllegalStateException();
                state.bind(id, key, time);
                DoseWidgetProvider.refresh(this);
                runOnUiThread(() -> {
                    setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
                    finish();
                });
            } catch (Exception unavailable) {
                runOnUiThread(() -> {
                    saving = false;
                    loadChoices();
                });
            }
        });
    }
}
