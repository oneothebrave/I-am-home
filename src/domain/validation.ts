import { strings } from '../i18n';
import type { GeoPoint, GuardianConfig, GuardianEvent, GuardianEventType } from './types';

export type CurrentLocationSample = GeoPoint & { accuracy: number; timestamp: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const numberIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
export const isClockTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));
export const normalizePhone = (value: string) =>
  value
    .replace(/[\s()\-\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/^\+86(?=1\d{10}$)/, '');
export const isPhone = (value: string) => /^\+?[1-9]\d{6,14}$/.test(normalizePhone(value));

export function parsePoint(value: unknown): GeoPoint {
  const s = strings().validation;
  check(
    isRecord(value) && numberIn(value.latitude, -90, 90) && numberIn(value.longitude, -180, 180),
    s.invalidLatLon,
  );
  check(value.accuracy === undefined || numberIn(value.accuracy, 0, 100_000), s.invalidPointAccuracy);
  return value as unknown as GeoPoint;
}

export function parseCurrentLocationSample(
  value: unknown,
  now = Date.now(),
): CurrentLocationSample {
  const s = strings().validation;
  check(isRecord(value), s.invalidCurrentLocation);
  const point = parsePoint(value);
  check(
    typeof point.accuracy === 'number' && point.accuracy <= 100,
    s.insufficientAccuracy,
  );
  check(isTimestamp(value.timestamp), s.missingTimestamp);
  const age = now - Date.parse(value.timestamp);
  check(age >= -5_000 && age <= 120_000, s.staleCurrentLocation);
  return { ...point, accuracy: point.accuracy, timestamp: new Date(value.timestamp).toISOString() };
}

export function parseGuardianConfig(value: unknown): GuardianConfig {
  const s = strings().validation;
  check(isRecord(value), s.invalidConfig);
  check(Array.isArray(value.geofences) && value.geofences.length <= 20, s.maxPlaces);
  check(Array.isArray(value.contacts) && value.contacts.length <= 3, s.maxContacts);
  const ids = new Set<string>();
  for (const fence of value.geofences) {
    check(isRecord(fence) && text(fence.id) && text(fence.name), s.invalidPlaceIdentity);
    check(!ids.has(fence.id), s.duplicatePlaceId);
    ids.add(fence.id);
    check(['home', 'work', 'waypoint'].includes(String(fence.kind)), s.invalidPlaceKind);
    check(numberIn(fence.radiusMeters, 100, 1000), s.invalidRadius);
    parsePoint(fence.center);
  }
  ids.clear();
  const phones = new Set<string>();
  const priorities = new Set<number>();
  for (const contact of value.contacts) {
    check(
      isRecord(contact) &&
        text(contact.id) &&
        text(contact.name) &&
        text(contact.relation) &&
        text(contact.phone),
      s.incompleteContact,
    );
    check(isPhone(contact.phone), s.invalidPhone);
    check(
      !ids.has(contact.id) && !phones.has(normalizePhone(contact.phone)),
      s.duplicateContact,
    );
    check(
      numberIn(contact.priority, 1, 3) &&
        Number.isInteger(contact.priority) &&
        !priorities.has(contact.priority),
      s.invalidPriority,
    );
    ids.add(contact.id);
    phones.add(normalizePhone(contact.phone));
    priorities.add(contact.priority);
  }
  const schedule = value.schedule;
  check(
    isRecord(schedule) &&
      isClockTime(schedule.startTime) &&
      isClockTime(schedule.expectedReturnTime),
    s.invalidClockFormat,
  );
  check(schedule.startTime < schedule.expectedReturnTime, s.endBeforeStart);
  check(['standard', 'test'].includes(String(schedule.monitoringMode)), s.invalidMode);
  const minimum = schedule.monitoringMode === 'test' ? 1 : 15;
  check(
    numberIn(schedule.noMotionThresholdMinutes, minimum, 240) &&
      Number.isInteger(schedule.noMotionThresholdMinutes),
    s.invalidNoMotionThreshold(minimum),
  );
  check(
    numberIn(schedule.locationLostThresholdMinutes, minimum, 240) &&
      Number.isInteger(schedule.locationLostThresholdMinutes),
    s.invalidLocationLostThreshold(minimum),
  );
  check(
    numberIn(schedule.escalationDelayMinutes, 5, 60) &&
      Number.isInteger(schedule.escalationDelayMinutes),
    s.invalidEscalationDelay,
  );
  return JSON.parse(JSON.stringify(value)) as GuardianConfig;
}

const eventTypes: GuardianEventType[] = [
  'LEAVE_HOME',
  'ENTER_WORK_AREA',
  'EXIT_WORK_AREA',
  'RETURN_HOME',
  'LONG_STAY',
  'LOW_BATTERY',
  'BATTERY_RECOVERED',
  'LOCATION_RESTORED',
  'GUARDIAN_SESSION_RESET',
  'LOCATION_LOST',
  'LOCATION_UPDATED',
  'ENTER_WAYPOINT',
  'EXIT_WAYPOINT',
  'MOTION_DETECTED',
  'NO_MOTION_FOR_LONG_TIME',
  'SAFETY_CHECK_REQUESTED',
  'FAMILY_NOTIFIED',
  'FAMILY_NOTIFICATION_FAILED',
  'FAMILY_ACKNOWLEDGED',
  'ESCALATION_FINISHED',
  'USER_CONFIRMED_SAFE',
  'SOS_SENT',
  'RISK_ESCALATED',
];
export function parseGuardianEvent(value: unknown): GuardianEvent {
  const s = strings().validation;
  check(
    isRecord(value) && text(value.id) && text(value.title) && text(value.description),
    s.incompleteEvent,
  );
  check(eventTypes.includes(value.type as GuardianEventType), s.invalidEventType);
  check(
    ['geofence', 'location', 'motion', 'coreMotion', 'pedometer', 'visit', 'battery', 'notification', 'user'].includes(
      String(value.source),
    ),
    s.invalidEventSource,
  );
  check(isTimestamp(value.timestamp), s.invalidEventDate);
  check(value.receivedAt === undefined || isTimestamp(value.receivedAt), s.invalidReceivedAt);
  check(
    value.batteryLevel === undefined || numberIn(value.batteryLevel, 0, 100),
    s.invalidBattery,
  );
  if (value.location !== undefined) parsePoint(value.location);
  for (const key of ['incidentId', 'contactId', 'geofenceId', 'locationLabel'])
    check(value[key] === undefined || text(value[key]), s.invalidEventRefId);
  check(value.simulated === undefined || typeof value.simulated === 'boolean', s.invalidSimulatedFlag);
  check(value.isTest === undefined || typeof value.isTest === 'boolean', s.invalidTestFlag);
  check(value.riskReason === undefined || text(value.riskReason), s.invalidRiskReason);
  return {
    ...value,
    timestamp: new Date(value.timestamp).toISOString(),
  } as unknown as GuardianEvent;
}
