import React, { useMemo, useState } from 'react';
import { Share, Text, TouchableOpacity, View } from 'react-native';
import { hasClockUncertainty } from '../domain/riskEngine';
import type { GuardianEvent } from '../domain/types';
import type { CurrentLocationSample } from '../domain/validation';
import { isEnglishLocale, localizeBuiltInLocationLabel, strings, useAppLocale } from '../i18n';
import type { GuardianNativeStatus, PermissionState } from '../native/GuardianNative';
import {
  selectPrimaryCriticalMessageOperation,
  type CriticalMessagingPreparation,
} from '../native/criticalMessaging';
import type { GeofenceSyncStatus } from '../native/guardianGeofenceSync';
import { styles } from '../styles/appStyles';

export type DiagnosticCurrentPlace = { label: string; radius: string };

export type GuardianDiagnosticsInput = {
  mode: 'demo' | 'device';
  now: number;
  status?: GuardianNativeStatus;
  permissions?: PermissionState;
  geofenceSyncStatus: GeofenceSyncStatus;
  geofenceCount: number;
  currentLocationState: 'idle' | 'refreshing' | 'ready' | 'error';
  currentLocation?: CurrentLocationSample;
  currentPlace?: DiagnosticCurrentPlace;
  events: GuardianEvent[];
  criticalMessaging?: CriticalMessagingPreparation;
};

type DiagnosticSection = {
  title: string;
  rows: Array<{ label: string; value: string }>;
};

type DiagnosticTimelineTone = 'default' | 'risk' | 'recovery' | 'notification';

export type DiagnosticTimelineItem = {
  id: string;
  at: number;
  title: string;
  detail: string;
  tone: DiagnosticTimelineTone;
};

const riskTypes = new Set([
  'LONG_STAY',
  'LOW_BATTERY',
  'LOCATION_LOST',
  'NO_MOTION_FOR_LONG_TIME',
]);

function timestamp(value: string | number | undefined) {
  if (value === undefined) return undefined;
  const parsed = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatDiagnosticTime(value: string | number | undefined, now: number) {
  const s = strings();
  const parsed = timestamp(value);
  if (parsed === undefined) return s.diagnostics.report.noRecord;
  const date = new Date(parsed);
  const today = date.toDateString() === new Date(now).toDateString();
  const day = today
    ? s.time.today
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `${day} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
}

function formatRelativeTime(value: string | number | undefined, now: number) {
  const s = strings();
  const parsed = timestamp(value);
  if (parsed === undefined) return s.diagnostics.report.noRecord;
  const elapsed = Math.max(0, now - parsed);
  if (elapsed < 60_000) return s.time.justNow;
  if (elapsed < 3_600_000) return s.time.minutesAgo(Math.floor(elapsed / 60_000));
  if (elapsed < 86_400_000) return s.time.hoursAgo(Math.floor(elapsed / 3_600_000));
  if (elapsed < 604_800_000) return s.time.daysAgo(Math.floor(elapsed / 86_400_000));
  return formatDiagnosticTime(parsed, now);
}

function formatTimelineTime(value: number, now: number) {
  const date = new Date(value);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${time}`;
}

function isToday(value: number, now: number) {
  return new Date(value).toDateString() === new Date(now).toDateString();
}

function newestEvent(
  events: GuardianEvent[],
  predicate: (event: GuardianEvent) => boolean,
  now?: number,
) {
  return events
    .filter((event) => {
      if (!predicate(event)) return false;
      const at = Date.parse(event.timestamp);
      if (!Number.isFinite(at)) return false;
      return now === undefined || at <= now;
    })
    .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))[0];
}

function recoveryForRisk(risk: GuardianEvent | undefined, events: GuardianEvent[], now: number) {
  if (!risk) return undefined;
  const riskAt = Date.parse(risk.timestamp);
  return events
    .filter((event) => Date.parse(event.timestamp) > riskAt && Date.parse(event.timestamp) <= now)
    .filter((event) => {
      if (risk.type === 'SOS_SENT') return event.type === 'USER_CONFIRMED_SAFE';
      if (event.type === 'GUARDIAN_SESSION_RESET') return true;
      if (event.type === 'RETURN_HOME' && risk.type !== 'LOCATION_LOST') return true;
      if (risk.type === 'NO_MOTION_FOR_LONG_TIME' || risk.type === 'LONG_STAY')
        return event.type === 'MOTION_DETECTED';
      if (risk.type === 'LOCATION_LOST')
        return event.type === 'LOCATION_RESTORED' || (!risk.riskReason &&
          (event.type === 'LOCATION_UPDATED' ||
          (event.type === 'MOTION_DETECTED' && event.source === 'location')));
      if (risk.type === 'LOW_BATTERY')
        return event.type === 'BATTERY_RECOVERED' ||
          (event.batteryLevel !== undefined && event.batteryLevel >= 20);
      return false;
    })
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp))[0];
}

function localizeDiagnosticEventText(event: GuardianEvent, english: boolean) {
  if (!english) {
    return {
      title: event.title,
      detail: event.description,
      locationLabel: event.locationLabel,
    };
  }
  const hasCjk = (text?: string) => Boolean(text && /[\u4e00-\u9fff]/.test(text));
  const reportLabels = strings().diagnostics.report.eventLabels;
  const title = hasCjk(event.title) ? (reportLabels[event.type] ?? event.type) : event.title;
  const detail = hasCjk(event.description) ? (reportLabels[event.type] ?? title) : event.description;
  const locationLabel = localizeBuiltInLocationLabel(event.locationLabel, english);
  return { title, detail, locationLabel };
}

function messagingStatus(preparation: CriticalMessagingPreparation | undefined) {
  const s = strings().diagnostics.messaging;
  const operation = selectPrimaryCriticalMessageOperation(preparation);
  if (operation?.isTest) return s.testMode;
  if (!operation)
    return preparation?.recipients.length
      ? s.recipientsCount(preparation.recipients.length)
      : s.noRecipients;
  if (operation.status === 'accepted') return s.accepted;
  if (operation.status === 'sending') return s.sending(operation.attemptCount);
  if (operation.status === 'retryScheduled')
    return s.retryScheduled(operation.attemptCount, preparation?.policy.maximumAttempts ?? 3);
  if (operation.status === 'failed') return s.failed(operation.lastError);
  if (operation.status === 'restricted')
    return s.restricted(operation.lastError);
  if (operation.status === 'expired') return s.expired;
  if (operation.status === 'cancelled')
    return operation.lastErrorCode === 'riskResolved'
      ? s.cancelledResolved
      : s.cancelledOther(operation.lastError);
  return s.prepared;
}

function detectionContext(preparation: CriticalMessagingPreparation | undefined) {
  const s = strings().diagnostics.detectionContext;
  const context = selectPrimaryCriticalMessageOperation(preparation)?.detectionContext;
  if (context === 'background') return s.background;
  if (context === 'restoration') return s.restoration;
  if (context === 'foreground') return s.foreground;
  return s.none;
}

export function guardianDiagnosticsSummary(input: GuardianDiagnosticsInput) {
  const s = strings().diagnostics.summary;
  if (input.mode === 'demo') return { title: s.demoTitle, value: s.demoValue };
  if (hasClockUncertainty(input.events, input.now))
    return { title: s.clockTitle, value: s.clockValue };
  if (!input.status || !input.permissions)
    return { title: s.checkingTitle, value: s.checkingValue };
  const ready =
    input.status.isGuardianOn === true &&
    input.status.isMonitoring === true &&
    input.status.isGuardianPaused !== true &&
    !input.status.lastError &&
    !input.status.riskHealth?.locationReason &&
    !input.status.riskHealth?.lowBatteryActive &&
    input.permissions?.location === 'always' &&
    input.permissions.locationAccuracy === 'full' &&
    input.permissions.backgroundRefresh === 'available' &&
    input.geofenceSyncStatus === 'synced' &&
    input.geofenceCount > 0;
  return ready
    ? { title: s.readyTitle, value: s.readyValue }
    : { title: s.attentionTitle, value: s.attentionValue };
}

function latestLocationEvidence(input: GuardianDiagnosticsInput) {
  const s = strings().diagnostics;
  const english = isEnglishLocale();
  const lastLocationEvent = newestEvent(
    input.events,
    (event) => event.source === 'location' && event.location !== undefined,
    input.now,
  );
  const rawCurrentAt = timestamp(input.currentLocation?.timestamp);
  const currentLocationAt =
    rawCurrentAt !== undefined && rawCurrentAt <= input.now ? rawCurrentAt : 0;
  const eventLocationAt = timestamp(lastLocationEvent?.timestamp) ?? 0;
  if (currentLocationAt > 0 && currentLocationAt >= eventLocationAt && input.currentLocation) {
    return {
      at: currentLocationAt,
      title: s.recentLocationTitle,
      detail: `${input.currentPlace ? `${input.currentPlace.label} · ${input.currentPlace.radius} · ` : ''}${s.accuracyAbout(Math.round(input.currentLocation.accuracy))}`,
    };
  }
  if (!lastLocationEvent) return undefined;
  const copy = localizeDiagnosticEventText(lastLocationEvent, english);
  return {
    at: eventLocationAt,
    title: copy.title,
    detail: `${copy.locationLabel ? `${copy.locationLabel} · ` : ''}${s.accuracyAbout(Math.round(lastLocationEvent.location?.accuracy ?? 0))}`,
  };
}

export function buildGuardianRecentConfirmation(input: GuardianDiagnosticsInput) {
  const s = strings().diagnostics;
  const english = isEnglishLocale();
  const candidates: DiagnosticTimelineItem[] = [];
  const location = latestLocationEvidence(input);
  if (location?.at) {
    candidates.push({ id: 'recent-location', ...location, tone: 'default' });
  }
  const activity = newestEvent(
    input.events,
    (event) => event.type === 'MOTION_DETECTED',
    input.now,
  );
  const activityAt = timestamp(activity?.timestamp);
  if (activity && activityAt !== undefined) {
    const copy = localizeDiagnosticEventText(activity, english);
    candidates.push({
      id: `recent-${activity.id}`,
      at: activityAt,
      title: copy.title,
      detail: `${s.activitySourceLabels[activity.source] ?? activity.source} · ${copy.detail}`,
      tone: 'recovery',
    });
  }
  const reliability = input.status?.reliability;
  const wakeAt = timestamp(reliability?.lastWakeAt);
  const wakeReason = reliability?.lastWakeReason;
  const isBackgroundWake = wakeReason !== 'application-launch' && wakeReason !== 'scene-active';
  if (wakeAt !== undefined && isBackgroundWake) {
    candidates.push({
      id: 'recent-wake',
      at: wakeAt,
      title: wakeReason
        ? s.wakeReasonLabels[wakeReason] ?? wakeReason
        : s.systemWakeTitle,
      detail: s.systemWakeDetail,
      tone: 'default',
    });
  }
  const restoreAt = timestamp(reliability?.lastRestoreAt);
  if (restoreAt !== undefined && reliability?.lastRestoreSucceeded) {
    candidates.push({
      id: 'recent-restore',
      at: restoreAt,
      title: s.restoreSuccessTitle,
      detail: s.restoreSuccessDetail,
      tone: 'default',
    });
  }
  const backgroundAt = timestamp(reliability?.lastBackgroundCheckAt);
  if (backgroundAt !== undefined) {
    candidates.push({
      id: 'recent-background-check',
      at: backgroundAt,
      title: s.backgroundCheckTitle,
      detail: s.backgroundCheckDetail,
      tone: 'default',
    });
  }
  return candidates.filter((item) => item.at <= input.now).sort((left, right) => right.at - left.at)[0];
}

export function buildGuardianTodayTimeline(input: GuardianDiagnosticsInput) {
  const s = strings().diagnostics;
  const english = isEnglishLocale();
  const items: DiagnosticTimelineItem[] = [];
  const location = latestLocationEvidence(input);
  if (location?.at && location.at <= input.now && isToday(location.at, input.now)) {
    items.push({ id: 'today-location', ...location, tone: 'default' });
  }

  const excludedEvents = new Set([
    ...riskTypes,
    'FAMILY_NOTIFIED',
    'FAMILY_NOTIFICATION_FAILED',
    'FAMILY_ACKNOWLEDGED',
    'ESCALATION_FINISHED',
    'RISK_ESCALATED',
  ]);
  for (const event of input.events) {
    const at = timestamp(event.timestamp);
    if (at === undefined || at > input.now || !isToday(at, input.now) || excludedEvents.has(event.type))
      continue;
    const source = s.activitySourceLabels[event.source] ?? event.source;
    const copy = localizeDiagnosticEventText(event, english);
    items.push({
      id: `event-${event.id}`,
      at,
      title: copy.title,
      detail: `${source}${copy.locationLabel ? ` · ${copy.locationLabel}` : ''} · ${copy.detail}`,
      tone: event.type === 'MOTION_DETECTED' || event.type === 'RETURN_HOME' ? 'recovery' : 'default',
    });
  }

  const reliability = input.status?.reliability;
  const nativeItems: Array<DiagnosticTimelineItem | undefined> = [
    timestamp(reliability?.lastWakeAt) !== undefined
      ? {
          id: 'today-wake',
          at: timestamp(reliability?.lastWakeAt)!,
          title: reliability?.lastWakeReason
            ? s.wakeReasonLabels[reliability.lastWakeReason] ?? reliability.lastWakeReason
            : s.systemWakeTitle,
          detail: s.systemWakeDetail,
          tone: 'default',
        }
      : undefined,
    timestamp(reliability?.lastRestoreAt) !== undefined
      ? {
          id: 'today-restore',
          at: timestamp(reliability?.lastRestoreAt)!,
          title: reliability?.lastRestoreSucceeded ? s.restoreSuccessTitle : s.restoreFailTitle,
          detail: reliability?.lastRestoreSucceeded
            ? s.restoreSuccessDetail
            : s.restoreFailDetail,
          tone: reliability?.lastRestoreSucceeded ? 'default' : 'risk',
        }
      : undefined,
    timestamp(reliability?.lastBackgroundCheckAt) !== undefined
      ? {
          id: 'today-background-check',
          at: timestamp(reliability?.lastBackgroundCheckAt)!,
          title: s.backgroundCheckTitle,
          detail: s.backgroundCheckDetail,
          tone: 'default',
        }
      : undefined,
  ];
  for (const item of nativeItems) {
    if (item && item.at <= input.now && isToday(item.at, input.now)) items.push(item);
  }

  return items
    .sort((left, right) => right.at - left.at)
    .filter((item, index, sorted) => {
      const previous = sorted[index - 1];
      return !previous || previous.title !== item.title || Math.abs(previous.at - item.at) > 5_000;
    })
    .slice(0, 10);
}

export function buildGuardianLatestRiskTimeline(input: GuardianDiagnosticsInput) {
  const s = strings().diagnostics;
  const english = isEnglishLocale();
  const risk = newestEvent(input.events, (event) => riskTypes.has(event.type), input.now);
  if (!risk) return [];
  const riskAt = timestamp(risk.timestamp);
  if (riskAt === undefined) return [];

  const riskCopy = localizeDiagnosticEventText(risk, english);
  const items: DiagnosticTimelineItem[] = [{
    id: `risk-${risk.id}`,
    at: riskAt,
    title: riskCopy.title,
    detail: riskCopy.detail,
    tone: 'risk',
  }];
  const operations = input.criticalMessaging?.operations
    .filter((candidate) => candidate.eventId === risk.id)
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt)) ?? [];
  for (const operation of operations) {
    const operationPreparation: CriticalMessagingPreparation = {
      apiAvailable: input.criticalMessaging?.apiAvailable ?? false,
      buildConfigured: input.criticalMessaging?.buildConfigured ?? false,
      automaticSendingEnabled: input.criticalMessaging?.automaticSendingEnabled ?? false,
      requiresBackgroundExecution: true,
      readiness: input.criticalMessaging?.readiness ?? 'unavailable',
      recipients: input.criticalMessaging?.recipients ?? [],
      authorizations: input.criticalMessaging?.authorizations ?? [],
      policy: input.criticalMessaging?.policy ?? {
        validityMinutes: 30,
        maximumAttempts: 3,
        retryDelaysSeconds: [60, 300],
        cooldownMinutes: 10,
      },
      operations: [operation],
    };
    const createdAt = timestamp(operation.createdAt);
    if (createdAt !== undefined) {
      items.push({
        id: `notification-prepared-${operation.id}`,
        at: createdAt,
        title: s.preparedSmsTitle,
        detail: `${operation.contactName} · ${detectionContext(operationPreparation)} · ${messagingStatus(operationPreparation)}`,
        tone: 'notification',
      });
    }
    const attemptedAt = timestamp(operation.lastAttemptAt);
    if (attemptedAt !== undefined) {
      items.push({
        id: `notification-attempt-${operation.id}`,
        at: attemptedAt,
        title: s.attemptSmsTitle(operation.attemptCount),
        detail: `${operation.contactName} · ${messagingStatus(operationPreparation)}`,
        tone: operation.status === 'failed' ? 'risk' : 'notification',
      });
    }
    const sentAt = timestamp(operation.acceptedAt ?? operation.sentAt);
    if (sentAt !== undefined) {
      items.push({
        id: `notification-sent-${operation.id}`,
        at: sentAt,
        title: s.acceptedSmsTitle,
        detail: s.acceptedSmsDetail(operation.contactName),
        tone: 'notification',
      });
    }
  }
  const recovery = recoveryForRisk(risk, input.events, input.now);
  const recoveryAt = timestamp(recovery?.timestamp);
  if (recovery && recoveryAt !== undefined) {
    const recoveryCopy = localizeDiagnosticEventText(recovery, english);
    items.push({
      id: `recovery-${recovery.id}`,
      at: recoveryAt,
      title: recoveryCopy.title,
      detail: recoveryCopy.detail,
      tone: 'recovery',
    });
  }
  return items.sort((left, right) => left.at - right.at);
}


export function buildGuardianDiagnosticReport(input: GuardianDiagnosticsInput) {
  // Sharing is a separate allowlist, not a serialization of the on-device UI.
  // Never export arbitrary titles/descriptions/errors/IDs/place names, even when
  // they look harmless: any of them may contain a phone, address or SMS body.
  const allStrings = strings();
  const s = allStrings.diagnostics;
  const r = s.report;
  const my = allStrings.my;
  const english = isEnglishLocale();
  const label = (labels: Record<string, string>, key: unknown) =>
    typeof key === 'string' && Object.prototype.hasOwnProperty.call(labels, key) ? labels[key] : r.unconfirmed;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? String(value) : r.unconfirmed;
  const time = (value: string | number | undefined) => {
    const parsed = timestamp(value);
    return parsed !== undefined && parsed >= 0 && Number.isFinite(new Date(parsed).getTime())
      ? formatDiagnosticTime(parsed, input.now) : r.noRecord;
  };
  const flag = (value: unknown, yes: string, no: string) => value === true ? yes
    : value === false ? no : r.unconfirmed;
  const eventLabels = r.eventLabels;
  const status = input.status;
  const reliability = status?.reliability;
  const health = status?.riskHealth;
  const messaging = input.criticalMessaging;
  const operation = selectPrimaryCriticalMessageOperation(messaging);
  const risk = newestEvent(
    input.events,
    (event) => riskTypes.has(event.type) || event.type === 'SOS_SENT',
    input.now,
  );
  const recovery = recoveryForRisk(risk, input.events, input.now);
  const activity = newestEvent(
    input.events,
    (event) => event.type === 'MOTION_DETECTED',
    input.now,
  );
  const location = newestEvent(
    input.events,
    (event) => event.source === 'location' && !!event.location,
    input.now,
  );
  const rawCurrentLocationAt = timestamp(input.currentLocation?.timestamp);
  const validCurrentLocationAt =
    rawCurrentLocationAt !== undefined && rawCurrentLocationAt <= input.now
      ? rawCurrentLocationAt
      : 0;
  const eventSummary = (event: GuardianEvent | undefined) => event
    ? `${time(event.timestamp)} · ${label(eventLabels, event.type)}` : r.noRecord;
  const sections: DiagnosticSection[] = [
    { title: r.sections.runtime, rows: [
      { label: r.labels.recordTime, value: hasClockUncertainty(input.events, input.now)
        ? r.labels.futureFound : r.labels.noFutureFound },
      { label: r.labels.dataMode, value: label({ demo: r.labels.demoMode, device: r.labels.deviceMode }, input.mode) },
      { label: r.labels.monitoringMode, value: label({ test: r.labels.testModeVal, standard: r.labels.standardModeVal }, status?.monitoringMode) },
      { label: r.labels.autoGuardian, value: flag(status?.isGuardianOn, r.flags.on, r.flags.off) },
      { label: r.labels.nativeMonitoring, value: flag(status?.isMonitoring, r.flags.running, r.flags.notRunning) },
      { label: r.labels.scheduleWindow, value: flag(status?.isInActiveWindow, r.flags.inWindow, r.flags.outWindow) },
      { label: r.labels.placeCount, value: count(input.geofenceCount) },
      { label: r.labels.placeSync, value: label(r.geofenceSyncLabels, input.geofenceSyncStatus) },
      { label: r.labels.pendingEvents, value: count(status?.pendingEventCount) },
      { label: r.labels.lastNativeError, value: status?.lastError ? r.flags.hasError : r.flags.noError },
    ] },
    { title: r.sections.permissions, rows: [
      { label: r.labels.location, value: label(my.permissionLocationLabels, input.permissions?.location) },
      { label: r.labels.accuracy, value: label(my.accuracyLabels, input.permissions?.locationAccuracy) },
      { label: r.labels.motion, value: label(my.motionLabels, input.permissions?.motion) },
      { label: r.labels.backgroundRefresh, value: label(my.backgroundRefreshLabels, input.permissions?.backgroundRefresh) },
    ] },
    { title: r.sections.health, rows: [
      { label: r.labels.lastCheck, value: time(health?.lastCheckAt) },
      { label: r.labels.lowBatteryAway, value: flag(health?.lowBatteryActive, r.flags.activeAlert, r.flags.notTriggered) },
      { label: r.labels.trustedLocationTime, value: time(health?.lastTrustedLocationAt) },
      { label: r.labels.locationCheck, value: health?.locationReason ? label(r.locationReasons, health.locationReason) : health ? r.flags.notTriggered : r.flags.notChecked },
    ] },
    { title: r.sections.background, rows: [
      { label: r.labels.lastWake, value: `${time(reliability?.lastWakeAt)} · ${label(s.wakeReasonLabels, reliability?.lastWakeReason)}` },
      { label: r.labels.lastRestore, value: time(reliability?.lastRestoreAt) },
      { label: r.labels.lastRestoreResult, value: flag(reliability?.lastRestoreSucceeded, r.flags.succeeded, r.flags.failed) },
      { label: r.labels.lastBackgroundCheck, value: time(reliability?.lastBackgroundCheckAt) },
      { label: r.labels.nextRequestedCheck, value: r.nextCheckSuffix(time(reliability?.nextBackgroundCheckAt)) },
    ] },
    { title: r.sections.signals, rows: [
      { label: r.labels.locationRead, value: label(r.locationReadStates, input.currentLocationState) },
      { label: r.labels.lastLocationFix, value: time(Math.max(validCurrentLocationAt, timestamp(location?.timestamp) ?? 0) || undefined) },
      { label: r.labels.trustedActivity, value: activity ? `${time(activity.timestamp)} · ${label(s.activitySourceLabels, activity.source)}` : r.noRecord },
      { label: r.labels.latestRisk, value: eventSummary(risk) },
      { label: r.labels.riskRecovery, value: eventSummary(recovery) },
    ] },
    { title: r.sections.messaging, rows: [
      { label: r.labels.criticalMessaging, value: flag(messaging?.buildConfigured, r.flags.configured, r.flags.notConfigured) },
      { label: r.labels.recipientCount, value: count(messaging?.recipients.length) },
      { label: r.labels.latestSmsOp, value: operation?.isTest ? r.smsTestOnly : label(r.smsStatuses, operation?.status) },
      { label: r.labels.attemptCount, value: count(operation?.attemptCount) },
      { label: r.labels.smsOpError, value: operation?.lastError ? r.flags.hasError : r.flags.noError },
      { label: r.labels.detectionEnv, value: label(r.detectionEnvs, operation?.detectionContext) },
    ] },
  ];
  const lines = [
    r.headerTitle,
    r.generatedAt(formatDiagnosticTime(input.now, input.now)),
    r.privacyLine1,
    r.privacyLine2,
  ];
  const rowColon = english ? ': ' : '：';
  for (const section of sections) {
    lines.push('', english ? `[${section.title}]` : `【${section.title}】`);
    for (const row of section.rows) lines.push(`${row.label}${rowColon}${row.value}`);
  }
  return lines.join('\n');
}

function DiagnosticTimeline({
  items,
  now,
  emptyTitle,
  emptyDetail,
}: {
  items: DiagnosticTimelineItem[];
  now: number;
  emptyTitle: string;
  emptyDetail: string;
}) {
  if (items.length === 0) {
    return (
      <View style={styles.diagnosticTimelineEmpty}>
        <Text style={styles.diagnosticTimelineTitle}>{emptyTitle}</Text>
        <Text style={styles.diagnosticTimelineDetail}>{emptyDetail}</Text>
      </View>
    );
  }
  return (
    <View style={styles.diagnosticTimelineCard}>
      {items.map((item, index) => (
        <View key={item.id} style={styles.diagnosticTimelineRow}>
          <Text style={styles.diagnosticTimelineTime}>{formatTimelineTime(item.at, now)}</Text>
          <View style={styles.diagnosticTimelineRail}>
            <View
              style={[
                styles.diagnosticTimelineDot,
                item.tone === 'risk' && styles.diagnosticTimelineDotRisk,
                item.tone === 'recovery' && styles.diagnosticTimelineDotRecovery,
                item.tone === 'notification' && styles.diagnosticTimelineDotNotification,
              ]}
            />
            {index < items.length - 1 && <View style={styles.diagnosticTimelineLine} />}
          </View>
          <View style={styles.diagnosticTimelineContent}>
            <Text style={styles.diagnosticTimelineTitle}>{item.title}</Text>
            <Text selectable style={styles.diagnosticTimelineDetail}>{item.detail}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export function DiagnosticsScreen({
  input,
  onRefresh,
}: {
  input: GuardianDiagnosticsInput;
  onRefresh: () => Promise<void>;
}) {
  const locale = useAppLocale();
  const s = strings().diagnostics;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshResult, setRefreshResult] = useState('');
  const recentConfirmation = useMemo(() => buildGuardianRecentConfirmation(input), [input, locale]);
  const todayTimeline = useMemo(() => buildGuardianTodayTimeline(input), [input, locale]);
  const riskTimeline = useMemo(() => buildGuardianLatestRiskTimeline(input), [input, locale]);
  const summary = guardianDiagnosticsSummary(input);
  const summaryTone = summary.value === s.summary.readyValue
    ? 'healthy'
    : summary.value === s.summary.clockValue
      ? 'attention'
      : 'neutral';

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshResult('');
    try {
      await onRefresh();
      setRefreshResult(s.refreshSuccess);
    } catch {
      setRefreshResult(s.refreshFailed);
    } finally {
      setRefreshing(false);
    }
  };

  const share = async () => {
    try {
      await Share.share({
        title: s.shareTitle,
        message: buildGuardianDiagnosticReport(input),
      });
    } catch {
      setRefreshResult(s.shareFailed);
    }
  };

  return (
    <>
      <View
        style={[
          styles.diagnosticSummaryCard,
          summaryTone === 'attention' && styles.diagnosticSummaryCardAttention,
          summaryTone === 'neutral' && styles.diagnosticSummaryCardNeutral,
        ]}
      >
        <Text
          style={[
            styles.diagnosticSummaryTitle,
            summaryTone === 'attention' && styles.diagnosticSummaryTitleAttention,
            summaryTone === 'neutral' && styles.diagnosticSummaryTitleNeutral,
          ]}
        >
          {summary.title}
        </Text>
        <Text
          style={[
            styles.diagnosticSummaryEyebrow,
            summaryTone !== 'healthy' && styles.diagnosticSummaryTextNeutral,
          ]}
        >
          {s.recentPrefix(recentConfirmation
            ? formatRelativeTime(recentConfirmation.at, input.now)
            : s.report.noRecord)}
        </Text>
        <Text
          style={[
            styles.diagnosticSummaryText,
            summaryTone !== 'healthy' && styles.diagnosticSummaryTextNeutral,
          ]}
        >
          {recentConfirmation
            ? `${formatDiagnosticTime(recentConfirmation.at, input.now)} · ${recentConfirmation.title}`
            : s.noConfirmationHint}
        </Text>
        {!!recentConfirmation && (
          <Text
            style={[
              styles.diagnosticSummaryEvidence,
              summaryTone !== 'healthy' && styles.diagnosticSummaryTextNeutral,
            ]}
          >
            {recentConfirmation.detail}
          </Text>
        )}
      </View>

      <View style={styles.diagnosticSection}>
        <Text style={styles.diagnosticSectionTitle}>{s.todaySectionTitle}</Text>
        <DiagnosticTimeline
          items={todayTimeline}
          now={input.now}
          emptyTitle={s.todayEmptyTitle}
          emptyDetail={s.todayEmptyDetail}
        />
      </View>

      <View style={styles.diagnosticSection}>
        <Text style={styles.diagnosticSectionTitle}>{s.riskSectionTitle}</Text>
        <DiagnosticTimeline
          items={riskTimeline}
          now={input.now}
          emptyTitle={s.riskEmptyTitle}
          emptyDetail={s.riskEmptyDetail}
        />
      </View>

      <View style={styles.diagnosticSection}>
        <Text style={styles.diagnosticSectionTitle}>{s.nextSectionTitle}</Text>
        <View style={styles.diagnosticFutureCard}>
          <Text style={styles.diagnosticFutureTitle}>
            {input.status?.reliability?.nextBackgroundCheckAt
              ? s.nextScheduledTitle
              : s.nextUnscheduledTitle}
          </Text>
          <Text style={styles.diagnosticFutureTime}>
            {input.status?.reliability?.nextBackgroundCheckAt
              ? s.nextScheduledTime(formatDiagnosticTime(input.status.reliability.nextBackgroundCheckAt, input.now))
              : s.nextUnscheduledDetail}
          </Text>
          {!!input.status?.reliability?.nextBackgroundCheckAt && (
            <Text style={styles.diagnosticFutureDetail}>
              {s.nextSystemNote}
            </Text>
          )}
        </View>
      </View>

      <Text style={styles.diagnosticNote}>
        {s.powerOffNote}
      </Text>

      <TouchableOpacity
        accessibilityRole="button"
        activeOpacity={0.8}
        disabled={refreshing}
        onPress={() => void refresh()}
        style={styles.primaryButton}
      >
        <Text style={styles.primaryButtonText}>{refreshing ? s.refreshingButton : s.refreshButton}</Text>
      </TouchableOpacity>
      {!!refreshResult && <Text style={styles.diagnosticRefreshResult}>{refreshResult}</Text>}

      <TouchableOpacity
        accessibilityRole="button"
        activeOpacity={0.8}
        onPress={() => void share()}
        style={styles.secondaryOutlineButton}
      >
        <Text style={styles.secondaryOutlineButtonText}>{s.shareButton}</Text>
      </TouchableOpacity>
    </>
  );
}
