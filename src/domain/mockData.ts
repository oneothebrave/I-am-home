import { strings } from '../i18n';
import type { GuardianConfig, GuardianEvent } from './types';

function buildDemoGeofences(): GuardianConfig['geofences'] {
  const s = strings().mockData;
  return [
    {
      id: 'home',
      name: s.homeName,
      kind: 'home',
      center: { latitude: 30.2741, longitude: 120.1551 },
      radiusMeters: 160,
    },
    {
      id: 'orchard',
      name: s.orchardName,
      kind: 'work',
      center: { latitude: 30.3012, longitude: 120.1044 },
      radiusMeters: 320,
    },
    {
      id: 'mountain-pass',
      name: s.waypointName,
      kind: 'waypoint',
      center: { latitude: 30.2925, longitude: 120.1288 },
      radiusMeters: 260,
    },
  ];
}

function buildDemoContacts(): GuardianConfig['contacts'] {
  const s = strings().mockData;
  return [
    {
      id: 'contact-1',
      name: s.contact1Name,
      relation: s.contact1Relation,
      phone: '13800000000',
      priority: 1,
    },
    {
      id: 'contact-2',
      name: s.contact2Name,
      relation: s.contact2Relation,
      phone: '13900000000',
      priority: 2,
    },
  ];
}

export const guardianConfig: GuardianConfig = {
  get geofences() {
    return buildDemoGeofences();
  },
  get contacts() {
    return buildDemoContacts();
  },
  schedule: {
    monitoringMode: 'test',
    locationLostThresholdMinutes: 120,
    startTime: '07:00',
    expectedReturnTime: '18:00',
    noMotionThresholdMinutes: 120,
    escalationDelayMinutes: 10,
  },
};

export function createDemoEvents(now = Date.now()): GuardianEvent[] {
  const s = strings().mockData;
  const templates: GuardianEvent[] = [
    {
      id: 'e1',
      type: 'LEAVE_HOME',
      title: s.leaveHomeTitle,
      description: s.leaveHomeDesc,
      timestamp: '08:05',
      source: 'geofence',
      batteryLevel: 82,
    },
    {
      id: 'e2',
      type: 'ENTER_WORK_AREA',
      title: s.passWaypointTitle,
      description: s.passWaypointDesc,
      timestamp: '08:26',
      source: 'geofence',
      batteryLevel: 79,
    },
    {
      id: 'e3',
      type: 'ENTER_WORK_AREA',
      title: s.enterOrchardTitle,
      description: s.enterOrchardDesc,
      timestamp: '08:42',
      source: 'geofence',
      batteryLevel: 76,
    },
    {
      id: 'e4',
      type: 'MOTION_DETECTED',
      title: s.motionTitle,
      description: s.motionDesc,
      timestamp: '10:18',
      source: 'motion',
      batteryLevel: 53,
    },
    {
      id: 'e5',
      type: 'LOW_BATTERY',
      title: s.lowBatteryTitle,
      description: s.lowBatteryDesc,
      timestamp: '14:55',
      source: 'battery',
      batteryLevel: 18,
    },
    {
      id: 'e6',
      type: 'LONG_STAY',
      title: s.longStayTitle,
      description: s.longStayDesc,
      timestamp: '15:42',
      source: 'location',
      batteryLevel: 18,
    },
  ];
  return templates.map((event, index, events) => ({
    ...event,
    id: `demo-${now}-${index}`,
    timestamp: new Date(now - (events.length - index) * 60_000).toISOString(),
    simulated: true,
    locationLabel: index === 0 ? s.nearHome : s.nearOrchard,
  }));
}
