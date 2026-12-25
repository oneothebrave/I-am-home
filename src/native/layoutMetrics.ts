import { useEffect, useMemo, useState } from 'react';
import * as ReactNative from 'react-native';
import {
  fallbackLayoutMetrics,
  parseLayoutMetrics,
  resolveDuoLayout,
  type DuoLayout,
  type LayoutMetrics,
} from '../layout/duoLayout';

function readWindowDimensions() {
  const dimensions = (
    ReactNative as { Dimensions?: { get?: (dim: string) => { width: number; height: number } } }
  ).Dimensions;
  const window = dimensions?.get?.('window');
  return fallbackLayoutMetrics(window?.width ?? 390, window?.height ?? 844);
}

export function useDuoLayout(): DuoLayout {
  const [metrics, setMetrics] = useState<LayoutMetrics>(readWindowDimensions);

  useEffect(() => {
    const dimensions = (
      ReactNative as {
        Dimensions?: {
          addEventListener?: (
            type: 'change',
            handler: (event: { window: { width: number; height: number } }) => void,
          ) => { remove?: () => void };
        };
      }
    ).Dimensions;

    const subscription = dimensions?.addEventListener?.('change', ({ window }) => {
      setMetrics((previous) => {
        const nextWidth = window.width > 0 ? window.width : previous.width;
        const nextHeight = window.height > 0 ? window.height : previous.height;
        if (nextWidth === previous.width && nextHeight === previous.height) return previous;
        return {
          ...previous,
          width: nextWidth,
          height: nextHeight,
          horizontalSizeClass:
            previous.divisionRegions.length > 0 || previous.occlusionRegions.length > 0
              ? previous.horizontalSizeClass
              : nextWidth >= 600
                ? 'regular'
                : 'compact',
          verticalSizeClass:
            previous.divisionRegions.length > 0 || previous.occlusionRegions.length > 0
              ? previous.verticalSizeClass
              : nextHeight >= 500
                ? 'regular'
                : 'compact',
        };
      });
    });

    let cancelled = false;
    let nativeSubscription: { remove: () => void } | undefined;

    if (ReactNative.Platform.OS === 'ios') {
      const native = ReactNative.NativeModules?.GuardianNative;
      if (native && typeof native.getLayoutMetrics === 'function') {
        void Promise.resolve()
          .then(() => native.getLayoutMetrics())
          .then((raw) => {
            if (cancelled) return;
            const parsed = parseLayoutMetrics(raw);
            if (parsed) setMetrics(parsed);
          })
          .catch(() => undefined);

        try {
          const emitter = new ReactNative.NativeEventEmitter(native);
          nativeSubscription = emitter.addListener('GuardianLayoutMetrics', (raw: unknown) => {
            if (cancelled) return;
            const parsed = parseLayoutMetrics(raw);
            if (parsed) setMetrics(parsed);
          });
        } catch {
          // Older builds or test environments may omit layout metric events.
        }
      }
    }

    return () => {
      cancelled = true;
      subscription?.remove?.();
      nativeSubscription?.remove();
    };
  }, []);

  return useMemo(() => resolveDuoLayout(metrics), [metrics]);
}
