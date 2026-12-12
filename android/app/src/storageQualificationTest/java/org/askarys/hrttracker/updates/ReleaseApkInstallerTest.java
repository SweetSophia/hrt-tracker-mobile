package org.askarys.hrttracker.updates;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import org.junit.Test;

public final class ReleaseApkInstallerTest {
    @Test @SuppressWarnings("deprecation")
    public void recognizesASameSignerUpdateFromRealApkArchiveMetadata() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File apk = new File(context.getApplicationInfo().sourceDir);
        PackageInfo installed = ReleaseApkInstaller.readArchive(context.getPackageManager(), apk);
        PackageInfo candidate = ReleaseApkInstaller.readArchive(context.getPackageManager(), apk);
        assertNotNull(installed);
        assertNotNull(candidate);
        String release = candidate.versionName;

        // The same binary provides actual certificates for both packages.
        // Give the installed metadata an earlier version code to exercise the update check.
        assertFalse(ReleaseApkInstaller.matchesUpdate(installed, candidate, release));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            installed.setLongVersionCode(PackageInfoCompat.getLongVersionCode(candidate) - 1);
        } else {
            installed.versionCode = candidate.versionCode - 1;
        }
        assertTrue(ReleaseApkInstaller.matchesUpdate(installed, candidate, release));
        assertFalse(ReleaseApkInstaller.matchesUpdate(installed, candidate, release + ".1"));

        candidate.packageName = "org.example.other";
        assertFalse(ReleaseApkInstaller.matchesUpdate(installed, candidate, release));
        candidate.packageName = installed.packageName;
        candidate.signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) candidate.signingInfo = null;
        assertFalse(ReleaseApkInstaller.matchesUpdate(installed, candidate, release));
    }
}
