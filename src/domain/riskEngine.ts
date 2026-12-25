import { isEnglishLocale, strings } from '../i18n';
import { projectGuardianEvents } from './guardianProjection';
import { formatEventTime } from '../utils/time';
import type { GuardianEvent, GuardianStatusSnapshot } from './types';

const futureRiskTypes = new Set([
  'SOS_SENT',
  'RISK_ESCALATED',
  'LONG_STAY',
  'LOW_BATTERY',
  'LOCATION_LOST',
  'NO_MOTION_FOR_LONG_TIME',
]);

export function hasClockUncertainty(events: GuardianEvent[], now = Date.now()): boolean {
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) return true;
  return events.some((event) => {
    const time = Date.parse(event.timestamp);
    return (
      Number.isFinite(time) &&
      (time > now + 5_000 || (time > now && futureRiskTypes.has(event.type)))
    );
  });
}

export function buildGuardianSnapshot(
  events: GuardianEvent[],
  { now = Date.now(), maxSafeAgeMinutes = 120 }: { now?: number; maxSafeAgeMinutes?: number } = {},
): GuardianStatusSnapshot {
  const projection = projectGuardianEvents(events, now);
  const { incident, lastSafeEvent } = projection;
  const clockUncertain = hasClockUncertainty(projection.events, now);
  const isFresh =
    !clockUncertain && lastSafeEvent && now >= Date.parse(lastSafeEvent.timestamp) &&
    now - Date.parse(lastSafeEvent.timestamp) <= maxSafeAgeMinutes * 60_000;
  const status = incident?.severity ?? (isFresh ? 'safe' : 'unknown');
  const s = strings().riskEngine;
  const riskReason = incident
    ? incident.kind === 'sos'
      ? incident.trigger.description
      : incident.risks.map((event) => event.description).join(isEnglishLocale() ? '; ' : '；') || incident.trigger.description
    : clockUncertain ? s.clockUncertainReason : s.noActiveAlerts;
  const headline = incident
    ? incident.kind === 'sos'
      ? s.sosUnresolved
      : incident.severity === 'emergency'
        ? s.needFamilyConfirmation
        : s.issueDetected
    : isFresh
      ? lastSafeEvent.type === 'RETURN_HOME'
        ? s.arrivedHome
        : s.statusNormal
      : s.unableToConfirm;
  return {
    status,
    clockUncertain,
    headline,
    detail: incident
      ? riskReason
      : isFresh
        ? lastSafeEvent.description
        : s.noRecentSignals,
    lastSafeSignal: lastSafeEvent
      ? `${formatEventTime(lastSafeEvent.timestamp, now)} ${lastSafeEvent.title}`
      : s.noRecord,
    locationLabel: projection.locationLabel,
    batteryLevel: projection.batteryLevel,
    riskReason,
    incident,
    events: projection.events,
  };
}
