package org.askarys.hrttracker.updates;

import android.app.DownloadManager;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Gives the official stable APK to Android's own download manager after an explicit request.
 * The finished file stays in the system download UI, and the user opens it to install.
 * Nothing here starts the package installer.
 *
 * <p>Android 10 and newer can place that file in public Downloads without a storage permission
 * when the app targets that generation. Older versions keep the system download in its cache,
 * which still shows the notification and does not need a storage permission either.
 */
final class ReleaseApkDownloads implements ReleaseUpdateEngine.ApkDownload {
    private static final String USER_AGENT = "hrt-tracker-mobile-android";
    private static final AtomicLong NAMES = new AtomicLong();
    private final Context context;

    ReleaseApkDownloads(Context context) { this.context = context; }

    @Override public boolean enqueue(String version, String url) {
        String official = ReleaseCatalog.downloadUrl(version);
        if (context == null || official == null || !official.equals(url)) return false;
        DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) return false;
        // enqueue() can return an id and still fail later with ERROR_FILE_ALREADY_EXISTS.
        // Reuse a visible in-progress or finished download, otherwise pick a new public name.
        if (hasReusableDownload(manager, official)) return true;
        return submit(manager, version, official, nextPublicName(version));
    }

    static boolean reusableStatus(int status) {
        return status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_RUNNING
            || status == DownloadManager.STATUS_PAUSED || status == DownloadManager.STATUS_SUCCESSFUL;
    }

    /** A bare asset name can already be in Downloads. Time and sequence stay distinct across retries and restarts. */
    static String publicName(String version, long millis, long sequence) {
        if (millis < 0 || sequence < 0 || ReleaseCatalog.downloadUrl(version) == null) return null;
        return "hrt-tracker-" + version + "-" + millis + "-" + sequence + ".apk";
    }

    private static String nextPublicName(String version) {
        return publicName(version, System.currentTimeMillis(), NAMES.incrementAndGet());
    }

    static DownloadManager.Request request(Context context, String version, int sdkInt, long millis, long sequence) {
        String url = ReleaseCatalog.downloadUrl(version);
        String filename = publicName(version, millis, sequence);
        if (url == null || filename == null) return null;
        return request(context, version, url, sdkInt, filename);
    }

    private boolean submit(DownloadManager manager, String version, String url, String filename) {
        try {
            DownloadManager.Request request = request(context, version, url, Build.VERSION.SDK_INT, filename);
            return request != null && manager.enqueue(request) >= 0;
        } catch (RuntimeException | LinkageError unavailable) {
            return false;
        }
    }

    private static boolean hasReusableDownload(DownloadManager manager, String url) {
        try (Cursor cursor = manager.query(new DownloadManager.Query())) {
            if (cursor == null) return false;
            int uri = cursor.getColumnIndex(DownloadManager.COLUMN_URI);
            int status = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
            int id = cursor.getColumnIndex(DownloadManager.COLUMN_ID);
            if (uri < 0 || status < 0 || id < 0) return false;
            while (cursor.moveToNext()) {
                int value = cursor.getInt(status);
                if (!url.equals(cursor.getString(uri)) || !reusableStatus(value)) continue;
                if (value != DownloadManager.STATUS_SUCCESSFUL) return true;
                // The user can delete the APK in Files before Android removes its download row.
                try (ParcelFileDescriptor file = manager.openDownloadedFile(cursor.getLong(id))) {
                    if (file != null && file.getStatSize() != 0) return true;
                } catch (IOException | SecurityException removed) {
                    // There is no usable APK for this download id. Try the next candidate.
                }
            }
            return false;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    private static DownloadManager.Request request(Context context, String version, String url, int sdkInt, String filename) {
        if (context == null || filename == null || filename.indexOf('/') >= 0 || filename.indexOf('\\') >= 0
            || !filename.endsWith(".apk") || !url.equals(ReleaseCatalog.downloadUrl(version))) return null;
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
        request.setMimeType("application/vnd.android.package-archive");
        request.setTitle("HRT Tracker " + version);
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setAllowedOverMetered(true);
        request.setAllowedOverRoaming(true);
        request.addRequestHeader("User-Agent", USER_AGENT);
        if (sdkInt >= Build.VERSION_CODES.Q)
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
        return request;
    }
}
