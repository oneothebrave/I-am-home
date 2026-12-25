import React, { useMemo, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import type { GuardianEvent, GuardianEventType } from '../domain/types';
import { isEnglishLocale, strings, useAppLocale } from '../i18n';
import { styles } from '../styles/appStyles';
import { formatEventTime } from '../utils/time';

const footprintTypes = new Set<GuardianEventType>([
  'LEAVE_HOME',
  'ENTER_WORK_AREA',
  'EXIT_WORK_AREA',
  'RETURN_HOME',
  'ENTER_WAYPOINT',
  'EXIT_WAYPOINT',
  'MOTION_DETECTED',
]);

const duplicateWindowMs = 5 * 60 * 1000;
export const FOOTPRINT_PAGE_SIZE = 40;

function formatFootprintCopy(event: GuardianEvent, english: boolean) {
  if (!english) {
    return {
      title: event.title,
      locationLabel: event.locationLabel,
      description: event.description,
    };
  }
  const hasCjk = (text?: string) => Boolean(text && /[\u4e00-\u9fff]/.test(text));
  let title = event.title;
  if (hasCjk(title)) {
    const placeName = event.locationLabel && !hasCjk(event.locationLabel) ? event.locationLabel : undefined;
    switch (event.type) {
      case 'RETURN_HOME':
        title = 'Returned home';
        break;
      case 'LEAVE_HOME':
        title = 'Left home';
        break;
      case 'ENTER_WORK_AREA':
        title = placeName ? `Arrived at ${placeName}` : 'Arrived at work area';
        break;
      case 'EXIT_WORK_AREA':
        title = placeName ? `Left ${placeName}` : 'Left work area';
        break;
      case 'ENTER_WAYPOINT':
        title = placeName ? `Passed ${placeName}` : 'Arrived at saved place';
        break;
      case 'EXIT_WAYPOINT':
        title = placeName ? `Left ${placeName}` : 'Left saved place';
        break;
      case 'MOTION_DETECTED':
        title = 'Activity detected';
        break;
      default:
        title = 'Activity recorded';
        break;
    }
  }
  let locationLabel = event.locationLabel;
  if (hasCjk(locationLabel)) {
    locationLabel =
      locationLabel === '家附近'
        ? strings().riskEngine.nearHome
        : locationLabel === '位置未知'
          ? strings().riskEngine.locationUnknown
          : strings().riskEngine.outsidePlaces;
  }
  let description = event.description;
  if (event.type === 'MOTION_DETECTED' && hasCjk(description)) {
    const sourceLabels: Record<string, string> = {
      coreMotion: 'Confirmed walking, running, or vehicle motion.',
      pedometer: 'Confirmed recent steps.',
      visit: 'Confirmed system place visit activity.',
      location: 'Confirmed meaningful location change.',
      motion: 'Confirmed physical activity.',
    };
    description = sourceLabels[event.source] ?? 'Confirmed physical activity.';
  }
  return { title, locationLabel, description };
}

function transitionKey(event: GuardianEvent) {
  return [event.type, event.geofenceId ?? '', event.locationLabel ?? '', event.title].join('|');
}

export function getFootprintEvents(events: GuardianEvent[]) {
  const ordered = events
    .filter((event) => footprintTypes.has(event.type))
    .slice()
    .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp));
  return ordered.filter((event, index) => {
    const newer = ordered[index - 1];
    if (!newer || transitionKey(newer) !== transitionKey(event)) return true;
    const interval = Date.parse(newer.timestamp) - Date.parse(event.timestamp);
    return !Number.isFinite(interval) || interval > duplicateWindowMs;
  });
}

export function FootprintsScreen({ events, now }: { events: GuardianEvent[]; now: number }) {
  useAppLocale();
  const s = strings().footprints;
  const english = isEnglishLocale();
  const footprints = useMemo(() => getFootprintEvents(events), [events]);
  // Anchor older pages by ID so live arrivals do not push the visible records.
  // If retention removes that anchor, fall back to the latest available page.
  const [anchor, setAnchor] = useState<string>();
  const start = anchor ? Math.max(0, footprints.findIndex((event) => event.id === anchor)) : 0;
  const visible = footprints.slice(start, start + FOOTPRINT_PAGE_SIZE);

  return (
    <>
      <View style={styles.footprintPrivacyCard}>
        <Text style={styles.footprintPrivacyTitle}>{s.privacyTitle}</Text>
        <Text style={styles.footprintPrivacyText}>
          {s.privacyText}
        </Text>
      </View>

      {footprints.length === 0 ? (
        <View style={[styles.emptyStateCard, styles.footprintEmptyCard]}>
          <Text style={styles.emptyStateTitle}>{s.emptyTitle}</Text>
          <Text style={styles.emptyStateText}>{s.emptyText}</Text>
        </View>
      ) : (
        <View style={styles.footprintList}>
          <Text style={styles.settingHelpText}>
            {s.pageSummary(start + 1, start + visible.length, footprints.length)}
          </Text>
          {visible.map((event) => {
            const copy = formatFootprintCopy(event, english);
            return (
              <View style={styles.footprintRow} key={event.id}>
                <View style={styles.footprintMarker}>
                  <View style={styles.footprintMarkerDot} />
                </View>
                <View style={styles.flexItem}>
                  <Text style={styles.footprintTitle}>{copy.title}</Text>
                  {!!copy.locationLabel && (
                    <Text style={styles.footprintLocation}>{copy.locationLabel}</Text>
                  )}
                  {event.type === 'MOTION_DETECTED' && (
                    <Text style={styles.footprintLocation}>{copy.description}</Text>
                  )}
                  <Text style={styles.footprintTime}>{formatEventTime(event.timestamp, now)}</Text>
                </View>
              </View>
            );
          })}
          {start > 0 && (
            <TouchableOpacity accessibilityRole="button" style={styles.secondaryOutlineButton}
              onPress={() => setAnchor(start > FOOTPRINT_PAGE_SIZE
                ? footprints[start - FOOTPRINT_PAGE_SIZE].id : undefined)}>
              <Text style={styles.secondaryOutlineButtonText}>{s.newerButton}</Text>
            </TouchableOpacity>
          )}
          {start + FOOTPRINT_PAGE_SIZE < footprints.length && (
            <TouchableOpacity accessibilityRole="button" style={styles.secondaryOutlineButton}
              onPress={() => setAnchor(footprints[start + FOOTPRINT_PAGE_SIZE].id)}>
              <Text style={styles.secondaryOutlineButtonText}>{s.olderButton}</Text>
            </TouchableOpacity>
          )}
          {start > 0 && (
            <TouchableOpacity accessibilityRole="button" style={styles.secondaryOutlineButton}
              onPress={() => setAnchor(undefined)}>
              <Text style={styles.secondaryOutlineButtonText}>{s.latestButton}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </>
  );
}
