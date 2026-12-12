package org.askarys.hrttracker.updates;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import java.io.File;
import java.util.Arrays;
import java.util.HashSet;

/** Opens a user-requested update from the verified private cache copy. */
final class ReleaseApkInstaller {
    private final Context context;

    ReleaseApkInstaller(Context context) {
        this.context = context.getApplicationContext();
    }

    @SuppressWarnings("deprecation") // Android 7 and 8 report certificates via GET_SIGNATURES.
    Intent prepare(File apk, String version) {
        try {
            PackageManager packages = context.getPackageManager();
            int signing = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
            PackageInfo installed = packages.getPackageInfo(context.getPackageName(), signing);
            PackageInfo candidate = packages.getPackageArchiveInfo(apk.getAbsolutePath(), signing);
            if (candidate == null || !installed.packageName.equals(candidate.packageName)
                || !version.equals(candidate.versionName)
                || PackageInfoCompat.getLongVersionCode(candidate) <= PackageInfoCompat.getLongVersionCode(installed)
                || !sameSigners(installed, candidate)) return null;

            Intent intent = viewIntent(context, apk);
            int flags = PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY;
            for (ResolveInfo match : packages.queryIntentActivities(intent, flags)) {
                ActivityInfo activity = match.activityInfo;
                if (activity != null && activity.exported) {
                    return intent.setComponent(new ComponentName(activity.packageName, activity.name));
                }
            }
        } catch (PackageManager.NameNotFoundException | RuntimeException | LinkageError unavailable) {
            // The verified download can still be saved when the device cannot hand it off.
        }
        return null;
    }

    static Intent viewIntent(Context context, File apk) {
        Uri privateCopy = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        return new Intent(Intent.ACTION_VIEW).setDataAndType(privateCopy, ReleaseApkDownloads.APK_MIME_TYPE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .putExtra(Intent.EXTRA_RETURN_RESULT, true);
    }

    private static boolean sameSigners(PackageInfo installed, PackageInfo candidate) {
        Signature[] current = signers(installed);
        Signature[] update = signers(candidate);
        return current != null && current.length > 0 && update != null
            && new HashSet<>(Arrays.asList(current)).equals(new HashSet<>(Arrays.asList(update)));
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }
}
