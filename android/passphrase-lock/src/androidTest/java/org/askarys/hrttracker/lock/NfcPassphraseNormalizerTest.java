package org.askarys.hrttracker.lock;

import static org.junit.Assert.assertArrayEquals;

import java.util.Arrays;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class NfcPassphraseNormalizerTest {
    @Test
    public void normalizesNfdToNfc() throws Exception {
        NfcPassphraseNormalizer normalizer = new NfcPassphraseNormalizer();
        char[] result = normalizer.normalize(new char[]{'e', '\u0301'});
        try {
            assertArrayEquals(new char[]{'\u00e9'}, result);
        } finally {
            if (result != null) {
                Arrays.fill(result, '\0');
            }
        }
    }
}
