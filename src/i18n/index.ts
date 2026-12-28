import { useEffect, useState } from 'react';
import { enMessages } from './en';
import { zhMessages, type I18nMessages } from './zh';

export type AppLocale = 'zh' | 'en';

let localeOverride: AppLocale | undefined;
const listeners = new Set<() => void>();

export function parseAppLocale(value: unknown): AppLocale | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'zh' || normalized.startsWith('zh-') || normalized.startsWith('zh_')) {
    return 'zh';
  }
  return 'en';
}

type ReactNativeLocaleModules = {
  AppState?: {
    addEventListener?: (
      type: 'change',
      handler: (state: string) => void,
    ) => { remove?: () => void };
  };
  NativeModules?: {
    GuardianNative?: {
      appLanguage?: unknown;
      getConstants?: () => { appLanguage?: unknown };
    };
    SettingsManager?: {
      settings?: { AppleLanguages?: unknown[] };
      getConstants?: () => { settings?: { AppleLanguages?: unknown[] } };
    };
    I18nManager?: {
      localeIdentifier?: unknown;
      getConstants?: () => { localeIdentifier?: unknown };
    };
  };
};

function loadReactNative(): ReactNativeLocaleModules | undefined {
  try {
    return require('react-native') as ReactNativeLocaleModules;
  } catch {
    return undefined;
  }
}

function readNativeLocaleTag(): unknown {
  const nativeModules = loadReactNative()?.NativeModules;

  const guardianLanguage =
    nativeModules?.GuardianNative?.getConstants?.()?.appLanguage ??
    nativeModules?.GuardianNative?.appLanguage;
  if (typeof guardianLanguage === 'string' && guardianLanguage.trim()) {
    return guardianLanguage;
  }

  const appleLanguages =
    nativeModules?.SettingsManager?.getConstants?.()?.settings?.AppleLanguages ??
    nativeModules?.SettingsManager?.settings?.AppleLanguages;
  if (Array.isArray(appleLanguages) && typeof appleLanguages[0] === 'string') {
    return appleLanguages[0];
  }

  return (
    nativeModules?.I18nManager?.getConstants?.()?.localeIdentifier ??
    nativeModules?.I18nManager?.localeIdentifier
  );
}

export function detectSystemLocale(): AppLocale {
  if (localeOverride) return localeOverride;

  const nativeLocale = parseAppLocale(readNativeLocaleTag());
  if (nativeLocale) return nativeLocale;

  // Headless Node unit tests without native locale mocks keep deterministic 'zh'
  // regardless of CI host OS locale, while real iOS/browser runtimes follow Intl.
  const runtimeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process;
  const isNodeRuntime =
    typeof runtimeProcess !== 'undefined' && typeof runtimeProcess.versions?.node === 'string';
  if (!isNodeRuntime) {
    try {
      const resolved = Intl.DateTimeFormat().resolvedOptions().locale;
      const parsed = parseAppLocale(resolved);
      if (parsed) return parsed;
    } catch {
      // Fall through to default.
    }
  }

  return 'zh';
}

export function getAppLocale(): AppLocale {
  return detectSystemLocale();
}

export function isEnglishLocale(): boolean {
  return getAppLocale() === 'en';
}

export function localizeBuiltInLocationLabel(
  label: string | undefined,
  english: boolean,
): string | undefined {
  if (!english || !label) return label;
  const s = strings();
  switch (label) {
    case '家的范围内':
      return s.placePresence.withinHomeArea;
    case '家外':
      return 'Away from home';
    case '家附近':
      return s.riskEngine.nearHome;
    case '位置未知':
      return s.riskEngine.locationUnknown;
    case '守护地点外':
      return s.riskEngine.outsidePlaces;
    default:
      if (label.endsWith('附近') && label.length > 2) {
        const place = label.slice(0, -2);
        return place === '家' ? s.riskEngine.nearHome : s.placePresence.nearPlace(place);
      }
      return label;
  }
}

export function setAppLocale(locale: AppLocale | undefined): void {
  localeOverride = locale;
  for (const listener of listeners) listener();
}

export function strings(): I18nMessages {
  return getAppLocale() === 'en' ? enMessages : zhMessages;
}

export function useAppLocale(): AppLocale {
  const [locale, setLocale] = useState<AppLocale>(getAppLocale);

  useEffect(() => {
    const sync = () => setLocale(getAppLocale());
    listeners.add(sync);
    const appState = loadReactNative()?.AppState;
    const subscription = appState?.addEventListener?.('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      listeners.delete(sync);
      subscription?.remove?.();
    };
  }, []);

  return locale;
}

export { enMessages, zhMessages };
export type { I18nMessages };
