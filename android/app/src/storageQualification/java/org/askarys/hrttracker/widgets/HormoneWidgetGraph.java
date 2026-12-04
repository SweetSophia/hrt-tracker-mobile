package org.askarys.hrttracker.widgets;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import org.askarys.hrttracker.spike.R;
import org.json.JSONArray;

final class HormoneWidgetGraph {
    static final int WIDTH_DP = HormoneWidgetProvider.WIDTH_DP;
    static final int HEIGHT_DP = HormoneWidgetProvider.HEIGHT_DP + 42;

    static boolean fits(int width, int height) {
        return width >= WIDTH_DP && height >= HEIGHT_DP;
    }

    static boolean valid(JSONArray series) {
        if (series == null || series.length() < 2 || series.length() > 97) return false;
        double previous = -1;
        for (int i = 0; i < series.length(); i++) {
            JSONArray point = series.optJSONArray(i);
            if (point == null || point.length() != 2 || !(point.opt(0) instanceof Number)
                || !(point.opt(1) instanceof Number)) return false;
            double offset = point.optDouble(0, Double.NaN);
            double level = point.optDouble(1, Double.NaN);
            if (!(offset >= 0 && offset <= 1 && offset > previous && level >= 0 && level <= 1)) return false;
            previous = offset;
        }
        return true;
    }

    // Called with the points accepted by draw().
    static int description(JSONArray series) {
        double start = series.optJSONArray(0).optDouble(1);
        double end = series.optJSONArray(series.length() - 1).optDouble(1);
        if (end > start) return R.string.hormone_widget_history_higher;
        if (end < start) return R.string.hormone_widget_history_lower;
        return R.string.hormone_widget_history_same;
    }

    /** The launcher receives only relative drawing coordinates, with no lab values or dose history. */
    static Bitmap draw(JSONArray series, int color) {
        if (!valid(series)) return null;
        final int width = 480;
        final int height = 160;
        Path path = new Path();
        float x = 0;
        float y = 0;
        for (int i = 0; i < series.length(); i++) {
            JSONArray point = series.optJSONArray(i);
            double offset = point.optDouble(0);
            double level = point.optDouble(1);
            x = 8 + (float) offset * (width - 16);
            y = height - 10 - (float) level * (height - 20);
            if (i == 0) path.moveTo(x, y);
            else path.lineTo(x, y);
        }
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(color);
        paint.setStrokeWidth(6);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStyle(Paint.Style.STROKE);
        canvas.drawPath(path, paint);
        paint.setStyle(Paint.Style.FILL);
        canvas.drawCircle(x, y, 7, paint);
        return bitmap;
    }

    private HormoneWidgetGraph() {}
}
