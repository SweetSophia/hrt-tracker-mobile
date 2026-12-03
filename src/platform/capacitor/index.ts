import { Capacitor, registerPlugin } from '@capacitor/core';
import type { RecordStore, SecretStore } from '../contracts';
import {
    NATIVE_STORAGE_PLUGIN,
    nativeStorageUnavailable,
    type NativeStorageBridge,
    type NativeStorageRequest,
    type NativeStorageResponse,
} from './bridge';
import { NativeRecordStore } from './recordStore';
import { NativeSecretStore } from './secretStore';
import type { HormoneWidgetReading, HormoneWidgetSource } from '../../utils/hormoneWidget';

interface HormoneWidgetEstimate {
    mode: 'transfem' | 'transmasc';
    locale: string;
    modelReady: boolean;
    publishedAt: number;
    readings: Partial<Record<HormoneWidgetSource, HormoneWidgetReading>>;
    recordRevision: number;
    preferencesRevision: number;
}

interface HrtNativeStoragePlugin {
    execute(request: NativeStorageRequest): Promise<NativeStorageResponse>;
    publishHormoneWidget(options: HormoneWidgetEstimate): Promise<void>;
    setHormoneWidgetLocale(options: { locale: string }): Promise<void>;
}

let nativeStorage: HrtNativeStoragePlugin | undefined;
const getNativeStorage = () => (nativeStorage ??= registerPlugin<HrtNativeStoragePlugin>(NATIVE_STORAGE_PLUGIN));
export const publishHormoneWidget = (estimate: HormoneWidgetEstimate) =>
    getNativeStorage().publishHormoneWidget(estimate);
export const setHormoneWidgetLocale = (locale: string) => getNativeStorage().setHormoneWidgetLocale({ locale });

export function createNativeStores(): { records: RecordStore; secrets: SecretStore } {
    if (
        !Capacitor.isNativePlatform() ||
        Capacitor.getPlatform() !== 'android' ||
        !Capacitor.isPluginAvailable(NATIVE_STORAGE_PLUGIN)
    ) {
        throw nativeStorageUnavailable();
    }
    const plugin = getNativeStorage();
    const bridge: NativeStorageBridge = {
        execute: request => plugin.execute(request),
    };
    return { records: new NativeRecordStore(bridge), secrets: new NativeSecretStore(bridge) };
}

export { NativeRecordStore, NativeSecretStore };
export type { NativeStorageBridge, NativeStorageRequest, NativeStorageResponse };
