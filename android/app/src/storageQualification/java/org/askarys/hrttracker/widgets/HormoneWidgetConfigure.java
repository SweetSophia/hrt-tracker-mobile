package org.askarys.hrttracker.widgets;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import org.askarys.hrttracker.spike.R;
import org.askarys.hrttracker.storage.HrtNativeStoragePlugin;

/** Each tile owns its display source and background. Configuration never reads the health record. */
public final class HormoneWidgetConfigure extends AppCompatActivity {
    private int id;
    private HormoneWidgetOptions.Source source;
    private String theme;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(HormoneWidgetLocale.localized(base));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (!HormoneWidgetProvider.owns(this, id)) {
            finish();
            return;
        }

        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(!night);

        HormoneWidgetOptions saved = HormoneWidgetOptions.readSaved(this, id);
        if (saved == null) saved = new HormoneWidgetOptions(HormoneWidgetOptions.Source.AUTOMATIC,
            HormoneWidgetOptions.DEFAULT_THEME);
        source = state == null ? saved.source : HormoneWidgetOptions.Source.read(state.getString("source"));
        theme = state == null ? saved.theme : HormoneWidgetOptions.normalizeTheme(state.getString("theme"));

        LinearLayout root = column();
        root.setPadding(dp(20), dp(12), dp(20), dp(12));
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(dp(20) + insets.getSystemWindowInsetLeft(), dp(12) + insets.getSystemWindowInsetTop(),
                dp(20) + insets.getSystemWindowInsetRight(), dp(12) + insets.getSystemWindowInsetBottom());
            return insets;
        });
        root.addView(heading(R.string.hormone_widget_settings, 24));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout content = column();
        scroll.addView(content);
        content.addView(heading(R.string.hormone_widget_data, 18));
        TextView hint = new TextView(this);
        hint.setText(R.string.hormone_widget_data_hint);
        content.addView(hint);
        RadioGroup sources = new RadioGroup(this);
        content.addView(sources);
        for (HormoneWidgetOptions.Source choice : HormoneWidgetOptions.Source.values()) {
            RadioButton radio = choice(choice.label);
            sources.addView(radio);
            if (choice == source) sources.check(radio.getId());
            radio.setOnCheckedChangeListener((button, checked) -> { if (checked) source = choice; });
        }

        content.addView(heading(R.string.widget_background, 18));
        RadioGroup themes = new RadioGroup(this);
        content.addView(themes);
        for (String choice : HormoneWidgetOptions.THEMES) {
            RadioButton radio = choice(HormoneWidgetOptions.themeLabel(choice));
            DoseWidgetAppearance.Style style = HormoneWidgetOptions.DEFAULT_THEME.equals(choice)
                ? null : DoseWidgetAppearance.styleOf(this, choice);
            radio.setBackgroundResource(style == null ? R.drawable.hormone_widget_background : style.backgroundRes);
            int color = style == null ? getColor(R.color.hormone_widget_text) : style.nameColor;
            radio.setTextColor(color);
            radio.setButtonTintList(ColorStateList.valueOf(color));
            radio.setPadding(dp(12), 0, dp(12), 0);
            RadioGroup.LayoutParams row = new RadioGroup.LayoutParams(-1, -2);
            row.bottomMargin = dp(6);
            themes.addView(radio, row);
            if (choice.equals(theme)) themes.check(radio.getId());
            radio.setOnCheckedChangeListener((button, checked) -> { if (checked) theme = choice; });
        }

        LinearLayout footer = new LinearLayout(this);
        root.addView(footer);
        Button cancel = new Button(this);
        cancel.setText(android.R.string.cancel);
        cancel.setOnClickListener(v -> finish());
        footer.addView(cancel, new LinearLayout.LayoutParams(0, -2, 1));
        Button save = new Button(this);
        save.setText(R.string.widget_save);
        save.setOnClickListener(v -> save());
        footer.addView(save, new LinearLayout.LayoutParams(0, -2, 1));
        setContentView(root);
    }

    private void save() {
        if (!HormoneWidgetProvider.owns(this, id)) { finish(); return; }
        new HormoneWidgetOptions(source, theme).save(this, id);
        HrtNativeStoragePlugin.refreshHormoneWidget(getApplicationContext(), () -> {});
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putString("source", source == null ? HormoneWidgetOptions.AUTO : source.key);
        state.putString("theme", theme);
        super.onSaveInstanceState(state);
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private TextView heading(int text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setPadding(0, dp(12), 0, dp(8));
        return view;
    }

    private RadioButton choice(int label) {
        RadioButton radio = new RadioButton(this);
        radio.setId(View.generateViewId());
        radio.setText(label);
        radio.setMinHeight(dp(48));
        return radio;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
