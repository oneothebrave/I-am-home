import { strings } from '../i18n';
import type { GuardianConfig, GuardianSchedule } from './types';
import type { PermissionState } from '../native/GuardianNative';

export function scheduleForMode(
  schedule: GuardianSchedule,
  monitoringMode: GuardianSchedule['monitoringMode'],
): GuardianSchedule {
  return {
    ...schedule,
    monitoringMode,
    // A one-minute test must never become a live threshold by merely changing a label.
    noMotionThresholdMinutes: monitoringMode === 'standard' &&
      schedule.noMotionThresholdMinutes < 15 ? 120 : schedule.noMotionThresholdMinutes,
    locationLostThresholdMinutes: monitoringMode === 'standard' &&
      schedule.locationLostThresholdMinutes < 15 ? 120 : schedule.locationLostThresholdMinutes,
  };
}

export function standardModeBlocker(
  config: GuardianConfig,
  permissions: PermissionState | undefined,
  geofencesSynced: boolean,
): string | undefined {
  const s = strings().monitoringPolicy;
  if (!config.geofences.some((fence) => fence.kind === 'home'))
    return s.needHome;
  if (config.contacts.length === 0) return s.needContact;
  if (permissions?.location !== 'always') return s.needAlwaysLocation;
  if (permissions.locationAccuracy !== 'full') return s.needPreciseLocation;
  if (permissions.backgroundRefresh !== 'available') return s.needBackgroundRefresh;
  if (!geofencesSynced) return s.waitGeofenceSync;
  return undefined;
}
