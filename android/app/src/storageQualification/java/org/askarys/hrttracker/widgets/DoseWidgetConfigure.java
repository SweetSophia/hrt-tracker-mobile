package org.askarys.hrttracker.widgets;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import org.askarys.hrttracker.spike.MainActivity;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Each launcher instance has its own plan, local clock time, and background style. Back cancels without saving. */
public final class DoseWidgetConfigure extends Activity {
    private static final String STATE_KEY = "selected_key";
    private static final String STATE_TIME = "selected_time";
    private static final String STATE_THEME = "selected_theme";
    private static final String STATE_CHOSE_TIME = "chose_time";
    private static final String STATE_CHOSE_THEME = "chose_theme";

    private static final class Choice {
        final String key;
        final String label;
        final String time;

        Choice(String key, String label, String time) {
            this.key = key;
            this.label = label;
            this.time = time;
        }
    }

    private int id;
    private boolean night;
    private boolean saving;
    private boolean choseTime;
    private boolean choseTheme;
    private String selectedKey;
    private String selectedTime;
    private String selectedTheme = DoseWidgetAppearance.LIGHT;
    private JSONObject currentSnapshot = new JSONObject();
    private final List<Choice> choices = new ArrayList<>();

    private LinearLayout root;
    private LinearLayout content;
    private LinearLayout footer;
    private TextView saveButton;
    private View previewTile;
    private TextView previewName;
    private TextView previewTime;
    private TextView previewPrimary;
    private LinearLayout themeGrid;
    private LinearLayout medList;
    private TextView headingView;
    private TextView themeHeadingView;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        setResult(RESULT_CANCELED);
        if (!DoseWidgetState.owns(this, id)) {
            finish();
            return;
        }
        if (state != null) {
            selectedKey = state.getString(STATE_KEY);
            selectedTime = state.getString(STATE_TIME);
            selectedTheme = DoseWidgetAppearance.normalizeTheme(state.getString(STATE_THEME));
            choseTime = state.getBoolean(STATE_CHOSE_TIME);
            choseTheme = state.getBoolean(STATE_CHOSE_THEME);
        }
        night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        applySystemBars();
        buildLayout();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_KEY, selectedKey);
        outState.putString(STATE_TIME, selectedTime);
        outState.putString(STATE_THEME, selectedTheme);
        outState.putBoolean(STATE_CHOSE_TIME, choseTime);
        outState.putBoolean(STATE_CHOSE_THEME, choseTheme);
    }

    @Override
    protected void onResume() {
        super.onResume();
        loadChoices();
    }

    private void applySystemBars() {
        Window window = getWindow();
        int bg = pageBg();
        window.setStatusBarColor(bg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            window.setNavigationBarColor(bg);
        int flags = 0;
        if (!night) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        window.getDecorView().setSystemUiVisibility(flags);
    }

    private void buildLayout() {
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(pageBg());
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout.LayoutParams scrollLp =
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(scroll, scrollLp);

        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padH = dp(20);
        content.setPadding(padH, dp(18), padH, dp(24));
        scroll.addView(content);

        headingView = new TextView(this);
        headingView.setTextSize(22);
        headingView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        headingView.setTextColor(inkPrimary());
        LinearLayout.LayoutParams headLp =
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        headLp.bottomMargin = dp(16);
        content.addView(headingView, headLp);

        FrameLayout previewFrame = new FrameLayout(this);
        previewFrame.setBackgroundResource(R.drawable.dose_widget_preview_wallpaper);
        previewFrame.setPadding(dp(16), dp(18), dp(16), dp(18));
        LinearLayout.LayoutParams frameLp =
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        frameLp.bottomMargin = dp(22);
        content.addView(previewFrame, frameLp);

        previewTile = LayoutInflater.from(this).inflate(R.layout.dose_widget_wide, previewFrame, false);
        FrameLayout.LayoutParams tileLp =
            new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(82), Gravity.CENTER);
        previewFrame.addView(previewTile, tileLp);
        previewName = previewTile.findViewById(R.id.widget_name);
        previewTime = previewTile.findViewById(R.id.widget_time);
        previewPrimary = previewTile.findViewById(R.id.widget_primary);

        themeHeadingView = new TextView(this);
        themeHeadingView.setTextSize(13);
        themeHeadingView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        themeHeadingView.setTextColor(inkMuted());
        LinearLayout.LayoutParams themeHeadLp =
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        themeHeadLp.bottomMargin = dp(10);
        content.addView(themeHeadingView, themeHeadLp);

        themeGrid = new LinearLayout(this);
        themeGrid.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams gridLp =
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gridLp.bottomMargin = dp(22);
        content.addView(themeGrid, gridLp);

        medList = new LinearLayout(this);
        medList.setOrientation(LinearLayout.VERTICAL);
        content.addView(medList,
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        footer = new LinearLayout(this);
        footer.setOrientation(LinearLayout.VERTICAL);
        footer.setBackgroundColor(pageBg());
        View divider = new View(this);
        divider.setBackgroundColor(hairline());
        footer.addView(divider, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        LinearLayout footerInner = new LinearLayout(this);
        footerInner.setPadding(padH, dp(12), padH, dp(14));
        footer.addView(footerInner,
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        saveButton = makeCapsuleButton(getString(R.string.widget_save), true);
        saveButton.setOnClickListener(v -> saveSelection());
        footerInner.addView(saveButton,
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)));

        root.addView(footer,
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(root);
    }

    private void loadChoices() {
        if (medList == null || saving)
            return;
        DoseWidgetState.IO.execute(() -> {
            JSONObject snapshot;
            JSONObject binding;
            Choice retained = null;
            try {
                DoseWidgetState state = new DoseWidgetState(this);
                snapshot = state.snapshot();
                binding = state.binding(id);
                String key = binding.optString("key");
                String time = DoseWidgetState.timeChoice(binding);
                JSONObject item = key.isEmpty() ? null : DoseWidgetState.item(snapshot, key);
                if (!DoseWidgetState.QUICK_LOG.equals(time) && !DoseWidgetState.hasTime(item, time)
                    && hasLocalOccurrence(item, time))
                    retained = new Choice(key, item.optString("label"), time);
            } catch (Exception unavailable) {
                snapshot = new JSONObject();
                binding = new JSONObject();
            }
            final JSONObject snap = snapshot;
            final JSONObject existing = binding;
            final Choice retainedPin = retained;
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed() && !saving)
                    show(snap, existing, retainedPin);
            });
        });
    }

    private void show(JSONObject snapshot, JSONObject existingBinding, Choice retainedPin) {
        currentSnapshot = snapshot;
        String title = DoseWidgetProvider.text(snapshot, "choose", getString(R.string.widget_choose));
        setTitle(title);
        headingView.setText(title);
        themeHeadingView.setText(DoseWidgetProvider.text(snapshot, "background", getString(R.string.widget_background)));
        saveButton.setText(DoseWidgetProvider.text(snapshot, "save", getString(R.string.widget_save)));

        choices.clear();
        if (retainedPin != null)
            choices.add(retainedPin);
        JSONArray items = DoseWidgetState.array(snapshot, "items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null)
                continue;
            String key = item.optString("key");
            String label = item.optString("label");
            // A pin selects the medication, even if its projection needs a time zone refresh before logging.
            if (!key.isEmpty() && DoseWidgetState.hasQuickLog(item))
                choices.add(new Choice(key, label, DoseWidgetState.QUICK_LOG));
            JSONArray times = DoseWidgetState.array(item, "times");
            for (int j = 0; j < times.length(); j++) {
                String time = times.optString(j);
                if (!key.isEmpty() && !time.isEmpty())
                    choices.add(new Choice(key, label, time));
            }
        }

        if (!choseTheme)
            selectedTheme = DoseWidgetState.theme(existingBinding);
        String boundKey = existingBinding.optString("key");
        String boundTime = DoseWidgetState.timeChoice(existingBinding);
        if (!choseTime) {
            Choice selection = findChoice(boundKey, boundTime);
            // A reconfiguration keeps its existing pin where possible. New tiles can start with the first choice.
            if (selection == null && boundKey.isEmpty() && !choices.isEmpty())
                selection = choices.get(0);
            selectedKey = selection == null ? null : selection.key;
            selectedTime = selection == null ? null : selection.time;
        }

        renderThemeGrid();
        renderMedicationList();
        renderPreview();
    }

    private Choice findChoice(String key, String time) {
        if (key == null || time == null)
            return null;
        for (Choice c : choices) {
            if (key.equals(c.key) && time.equals(c.time))
                return c;
        }
        return null;
    }

    private static boolean hasLocalOccurrence(JSONObject item, String time) {
        try {
            return item != null && !time.isEmpty() && DoseWidgetState.row(item, time, System.currentTimeMillis()) != null;
        } catch (JSONException unavailable) {
            return false;
        }
    }

    private String choiceLabel(String time) {
        return DoseWidgetState.QUICK_LOG.equals(time)
            ? DoseWidgetProvider.text(currentSnapshot, "quickLog", getString(R.string.widget_quick_log))
            : time;
    }

    private void renderPreview() {
        DoseWidgetAppearance.Style style = DoseWidgetAppearance.styleOf(this, selectedTheme);
        previewTile.setBackgroundResource(style.backgroundRes);
        Choice chosen = findChoice(selectedKey, selectedTime);
        previewName.setText(chosen != null ? chosen.label : getString(R.string.widget_name));
        previewName.setTextColor(style.nameColor);
        if (chosen != null) {
            previewTime.setVisibility(View.VISIBLE);
            previewTime.setText(choiceLabel(chosen.time));
            previewTime.setTextColor(style.timeColor);
        } else {
            previewTime.setVisibility(View.GONE);
        }
        previewPrimary.setText(
            DoseWidgetProvider.text(currentSnapshot, "log", getString(R.string.widget_preview_action)));
        previewPrimary.setBackgroundResource(style.ctaBgRes);
        previewPrimary.setTextColor(style.ctaTextColor);
    }

    private void renderThemeGrid() {
        themeGrid.removeAllViews();
        String[][] rows = {
            { DoseWidgetAppearance.LIGHT, DoseWidgetAppearance.DARK },
            { DoseWidgetAppearance.GLASS_LIGHT, DoseWidgetAppearance.GLASS_DARK },
        };
        for (int r = 0; r < rows.length; r++) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            if (r > 0)
                rowLp.topMargin = dp(10);
            for (int c = 0; c < rows[r].length; c++) {
                String themeId = rows[r][c];
                View card = buildThemeCard(themeId);
                LinearLayout.LayoutParams cardLp =
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f);
                if (c == 0)
                    cardLp.rightMargin = dp(5);
                else
                    cardLp.leftMargin = dp(5);
                row.addView(card, cardLp);
            }
            themeGrid.addView(row, rowLp);
        }
    }

    private View buildThemeCard(String themeId) {
        boolean active = themeId.equals(selectedTheme);
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        card.setMinimumHeight(dp(56));

        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setCornerRadius(dp(14));
        cardBg.setColor(active ? selectedRowBg() : cardBg());
        cardBg.setStroke(dp(active ? 2 : 1), active ? accentColor() : hairline());
        card.setBackground(cardBg);

        FrameLayout swatchFrame = new FrameLayout(this);
        LinearLayout.LayoutParams swatchLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        swatchLp.rightMargin = dp(10);
        if (DoseWidgetAppearance.isTranslucent(themeId)) {
            GradientDrawable backdrop = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[] { 0xFFC9A89B, 0xFF53697D });
            backdrop.setCornerRadius(dp(9));
            swatchFrame.setBackground(backdrop);
        }
        View swatchOverlay = new View(this);
        GradientDrawable fill = new GradientDrawable();
        fill.setCornerRadius(dp(9));
        fill.setColor(swatchFill(themeId));
        fill.setStroke(dp(1), swatchStroke(themeId));
        swatchOverlay.setBackground(fill);
        swatchFrame.addView(swatchOverlay,
            new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        card.addView(swatchFrame, swatchLp);

        TextView label = new TextView(this);
        label.setText(themeLabel(themeId));
        label.setTextSize(13);
        label.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        label.setTextColor(inkPrimary());
        label.setMaxLines(2);
        label.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(label,
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView check = new TextView(this);
        check.setText("\u2713");
        check.setTextSize(14);
        check.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        check.setTextColor(accentColor());
        check.setGravity(Gravity.CENTER);
        check.setVisibility(active ? View.VISIBLE : View.INVISIBLE);
        card.addView(check, new LinearLayout.LayoutParams(dp(18), ViewGroup.LayoutParams.WRAP_CONTENT));

        card.setOnClickListener(v -> {
            choseTheme = true;
            selectedTheme = themeId;
            renderThemeGrid();
            renderPreview();
        });
        return card;
    }

    private void renderMedicationList() {
        medList.removeAllViews();
        if (choices.isEmpty()) {
            footer.setVisibility(View.GONE);
            TextView empty = new TextView(this);
            // Older snapshots get the native setup instructions until the app publishes the hint.
            empty.setText(DoseWidgetProvider.text(currentSnapshot, "emptyHint", getString(R.string.widget_empty)));
            empty.setTextSize(15);
            empty.setLineSpacing(0, 1.25f);
            empty.setTextColor(inkMuted());
            LinearLayout.LayoutParams emptyLp =
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            emptyLp.bottomMargin = dp(16);
            medList.addView(empty, emptyLp);

            TextView open = makeCapsuleButton(
                DoseWidgetProvider.text(currentSnapshot, "open", getString(R.string.widget_open)), true);
            open.setOnClickListener(v -> startActivity(new Intent(this, MainActivity.class)));
            medList.addView(open, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)));
            return;
        }

        footer.setVisibility(View.VISIBLE);
        saveButton.setEnabled(findChoice(selectedKey, selectedTime) != null);

        for (int i = 0; i < choices.size(); i++) {
            Choice choice = choices.get(i);
            boolean active = choice.key.equals(selectedKey) && choice.time.equals(selectedTime);

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dp(56));
            row.setPadding(dp(12), dp(12), dp(12), dp(12));
            if (active) {
                GradientDrawable rowBg = new GradientDrawable();
                rowBg.setCornerRadius(dp(12));
                rowBg.setColor(selectedRowBg());
                row.setBackground(rowBg);
            } else {
                row.setBackgroundColor(Color.TRANSPARENT);
            }

            TextView nameView = new TextView(this);
            nameView.setText(choice.label);
            nameView.setTextSize(15);
            nameView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            nameView.setTextColor(inkPrimary());
            nameView.setMaxLines(2);
            nameView.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(nameView,
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            TextView timeView = new TextView(this);
            timeView.setText(choiceLabel(choice.time));
            timeView.setTextSize(14);
            timeView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            timeView.setFontFeatureSettings("tnum");
            timeView.setTextColor(active ? accentColor() : inkMuted());
            timeView.setPadding(dp(12), 0, dp(10), 0);
            row.addView(timeView);

            TextView mark = new TextView(this);
            mark.setText(active ? "\u2713" : "");
            mark.setTextSize(16);
            mark.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            mark.setTextColor(accentColor());
            mark.setGravity(Gravity.CENTER);
            row.addView(mark, new LinearLayout.LayoutParams(dp(22), ViewGroup.LayoutParams.WRAP_CONTENT));

            row.setOnClickListener(v -> {
                choseTime = true;
                selectedKey = choice.key;
                selectedTime = choice.time;
                renderMedicationList();
                renderPreview();
            });
            medList.addView(row,
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            if (i < choices.size() - 1) {
                View divider = new View(this);
                divider.setBackgroundColor(hairline());
                LinearLayout.LayoutParams divLp =
                    new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1));
                divLp.leftMargin = dp(12);
                divLp.rightMargin = dp(12);
                medList.addView(divider, divLp);
            }
        }
    }

    private TextView makeCapsuleButton(String label, boolean enabled) {
        TextView button = new TextView(this);
        button.setText(label);
        button.setTextSize(15);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setGravity(Gravity.CENTER);
        button.setTextColor(0xFFFFFFFF);
        button.setEnabled(enabled);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(999));
        bg.setColor(accentColor());
        button.setBackground(bg);
        return button;
    }

    private void saveSelection() {
        if (saving || findChoice(selectedKey, selectedTime) == null)
            return;
        final String key = selectedKey;
        final String time = selectedTime;
        final String theme = DoseWidgetAppearance.normalizeTheme(selectedTheme);
        final boolean selectedByUser = choseTime;
        saving = true;
        saveButton.setEnabled(false);
        DoseWidgetState.IO.execute(() -> {
            try {
                DoseWidgetState state = new DoseWidgetState(this);
                if (!DoseWidgetState.owns(this, id))
                    throw new IllegalStateException();
                JSONObject binding = state.binding(id);
                String boundKey = binding.optString("key");
                boolean keepsBinding = key.equals(boundKey) && time.equals(DoseWidgetState.timeChoice(binding));
                if (!selectedByUser && !boundKey.isEmpty() && !keepsBinding)
                    throw new IllegalStateException();
                JSONObject item = DoseWidgetState.item(state.snapshot(), key);
                boolean selectable = DoseWidgetState.QUICK_LOG.equals(time)
                    ? DoseWidgetState.hasQuickLog(item)
                    : DoseWidgetState.hasTime(item, time) || (keepsBinding && hasLocalOccurrence(item, time));
                if (!selectable)
                    throw new IllegalStateException();
                state.bind(id, key, time, theme);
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

    private String themeLabel(String themeId) {
        if (DoseWidgetAppearance.DARK.equals(themeId))
            return DoseWidgetProvider.text(currentSnapshot, "themeDark", getString(R.string.widget_theme_dark));
        if (DoseWidgetAppearance.GLASS_LIGHT.equals(themeId))
            return DoseWidgetProvider.text(
                currentSnapshot, "themeGlassLight", getString(R.string.widget_theme_glass_light));
        if (DoseWidgetAppearance.GLASS_DARK.equals(themeId))
            return DoseWidgetProvider.text(
                currentSnapshot, "themeGlassDark", getString(R.string.widget_theme_glass_dark));
        return DoseWidgetProvider.text(currentSnapshot, "themeLight", getString(R.string.widget_theme_light));
    }

    private int swatchFill(String themeId) {
        if (DoseWidgetAppearance.DARK.equals(themeId))
            return 0xFF1E1B19;
        if (DoseWidgetAppearance.GLASS_LIGHT.equals(themeId))
            return 0x9EFFFFFF;
        if (DoseWidgetAppearance.GLASS_DARK.equals(themeId))
            return 0x8C0E0D0C;
        return 0xFFFAF6F2;
    }

    private int swatchStroke(String themeId) {
        if (DoseWidgetAppearance.DARK.equals(themeId))
            return 0xFF453F3B;
        if (DoseWidgetAppearance.GLASS_LIGHT.equals(themeId))
            return 0x80FFFFFF;
        if (DoseWidgetAppearance.GLASS_DARK.equals(themeId))
            return 0x4DFFFFFF;
        return 0xFFD4C5BC;
    }

    private int pageBg() {
        return night ? 0xFF161412 : 0xFFFAF6F2;
    }

    private int cardBg() {
        return night ? 0xFF211D1B : 0xFFFFFFFF;
    }

    private int selectedRowBg() {
        return night ? 0xFF2E2521 : 0xFFF3E8E2;
    }

    private int inkPrimary() {
        return night ? 0xFFF5EFEA : 0xFF2B231E;
    }

    private int inkMuted() {
        return night ? 0xFFA89E97 : 0xFF6E5F57;
    }

    private int hairline() {
        return night ? 0xFF332E2B : 0xFFE3D9D2;
    }

    private int accentColor() {
        return night ? 0xFFC4684F : 0xFFA8533E;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
