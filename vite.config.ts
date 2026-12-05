import { defineConfig, loadEnv, type UserConfigFnObject } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolveApiOrigin } from './e2e/apiOrigin.ts';
import { mobileContentPolicy } from './scripts/mobile/contentPolicy.ts';

const chineseAppNames = { zh: '喵值', 'zh-TW': '喵值', yue: '喵值' };
const manifestNames = {
    name: 'MiaoTracker',
    short_name: 'MiaoTracker',
    name_localized: chineseAppNames,
    short_name_localized: chineseAppNames,
};

export const createAppConfig =
    (target: 'web' | 'mobile'): UserConfigFnObject =>
    ({ mode }) => {
        const mobile = target === 'mobile';
        const storageQualification = mobile && mode === 'mobile-storage-qualification';
        const offlineBeta = mobile && mode === 'mobile-offline-beta';
        if (mobile && loadEnv(mode, process.cwd(), 'VITE_').VITE_API_ORIGIN?.trim()) {
            throw new Error('Mobile builds require an empty VITE_API_ORIGIN; no remote backend is selected.');
        }
        return {
            ...(mobile
                ? {
                      base: '/',
                      preview: { proxy: {} },
                  }
                : {}),
            build: {
                // Preserve the Vite 6 syntax targets, including for older Android WebViews.
                target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
                // Keep the existing wide-gamut theme colors in the generated CSS.
                cssMinify: 'esbuild',
                ...(mobile ? { outDir: offlineBeta ? 'dist-mobile-offline-beta' : 'dist-mobile' } : {}),
            },
            define: {
                __HRT_BUILD_TARGET__: JSON.stringify(target),
                __HRT_MOBILE_PROBE__: JSON.stringify(mobile && mode === 'mobile-probe'),
                __HRT_NATIVE_RECORDS__: JSON.stringify(storageQualification || offlineBeta),
                __HRT_STORAGE_QUALIFICATION__: JSON.stringify(storageQualification),
            },
            server: {
                port: 3000,
                host: '0.0.0.0',
                proxy: {
                    '/api': {
                        target: resolveApiOrigin(),
                        changeOrigin: true,
                        secure: false,
                    },
                },
            },
            plugins: [
                react(),
                mobile
                    ? mobileContentPolicy()
                    : VitePWA({
                          // A new build waits until the user taps refresh in the update
                          // prompt (src/utils/swUpdate.ts registers the worker itself).
                          registerType: 'prompt',
                          injectRegister: false,
                          includeAssets: ['favicon.png', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
                          manifest: {
                              ...manifestNames,
                              description: 'Log HRT doses and estimate hormone levels',
                              theme_color: '#0b1326',
                              background_color: '#0b1326',
                              display: 'standalone',
                              orientation: 'portrait',
                              icons: [
                                  {
                                      src: 'pwa-192x192.png?icon-rev=miao',
                                      sizes: '192x192',
                                      type: 'image/png',
                                      purpose: 'any maskable',
                                  },
                                  {
                                      src: 'pwa-512x512.png?icon-rev=miao',
                                      sizes: '512x512',
                                      type: 'image/png',
                                      purpose: 'any maskable',
                                  },
                              ],
                          },
                          workbox: {
                              // Installed apps see the new icon URLs; offline these use the same precached PNGs.
                              ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^icon-rev$/],
                              // Shared pages require the network API and should always load the
                              // current application shell instead of an older precached shell.
                              navigateFallbackDenylist: [/^\/share(?:\/|$)/],
                          },
                      }),
            ],
        };
    };

export default defineConfig(createAppConfig('web'));
