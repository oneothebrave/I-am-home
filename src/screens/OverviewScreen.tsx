import React from 'react';
import { Image, Text, View } from 'react-native';
import type { GuardianGeofence, GuardianStatusSnapshot } from '../domain/types';
import type { CurrentLocationSample } from '../domain/validation';
import type { getStatusTone } from '../domain/guardianRules';
import { isEnglishLocale, strings, useAppLocale } from '../i18n';
import {
  selectLatestEventCriticalMessageOperations,
  type CriticalMessagingPreparation,
} from '../native/criticalMessaging';
import type { DuoLayout } from '../layout/duoLayout';
import { styles } from '../styles/appStyles';

import { resolvePlacePresence } from '../domain/placePresence';
export { describeCurrentPlace } from '../domain/placePresence';

export function OverviewScreen({
  criticalMessaging,
  currentLocation,
  currentLocationState,
  geofences,
  guardianReady,
  guardianStatus,
  isGuardianOn,
  layout,
  mode,
  now = Date.now(),
  snapshot,
  tone,
}: {
  criticalMessaging?: CriticalMessagingPreparation;
  currentLocation?: CurrentLocationSample;
  currentLocationState: 'idle' | 'refreshing' | 'ready' | 'error';
  geofences: GuardianGeofence[];
  guardianReady: boolean;
  guardianStatus: string;
  isGuardianOn: boolean;
  layout?: DuoLayout;
  mode: 'demo' | 'device';
  now?: number;
  snapshot: GuardianStatusSnapshot;
  tone: ReturnType<typeof getStatusTone>;
}) {
  useAppLocale();
  const s = strings().overview;
  const needsConfirmation = snapshot.status === 'attention' || snapshot.status === 'emergency';
  const headline = !isGuardianOn
    ? s.pausedHeadline
    : !guardianReady
      ? s.attentionHeadline
      : snapshot.clockUncertain && !needsConfirmation
        ? s.clockUncertainHeadline
        : snapshot.headline;
  const detail = !isGuardianOn
    ? s.pausedDetail
    : !guardianReady
      ? guardianStatus
      : snapshot.clockUncertain && !needsConfirmation
        ? s.clockUncertainDetail
        : snapshot.status === 'unknown'
          ? guardianStatus || snapshot.detail
          : snapshot.detail;
  const shieldMark =
    !isGuardianOn ||
    !guardianReady ||
    snapshot.clockUncertain ||
    needsConfirmation ||
    snapshot.status === 'unknown'
      ? '!'
      : '✓';
  const knownPlace = resolvePlacePresence(snapshot, geofences, currentLocation, now);
  const currentPlace = knownPlace.state !== 'unknown' ? knownPlace :
    currentLocationState === 'refreshing'
      ? { label: s.locatingLabel, radius: s.locatingRadius }
      : currentLocationState === 'error'
        ? { label: s.locationErrorLabel, radius: s.locationErrorRadius }
        : knownPlace;
  const latestOperations = selectLatestEventCriticalMessageOperations(criticalMessaging);
  const latestMessage = latestOperations[0];
  const acceptedRecipientCount = latestOperations.filter((op) => op.status === 'accepted').length;
  const mt = s.messagingTitles;
  const messagingTitle = latestMessage?.isTest
    ? mt.test
    : latestMessage
    ? latestMessage.status === 'accepted'
      ? mt.accepted
      : latestMessage.status === 'sending'
        ? mt.sending
        : latestMessage.status === 'retryScheduled'
          ? mt.retryScheduled
          : latestMessage.status === 'failed'
            ? mt.failed
            : latestMessage.status === 'restricted'
              ? criticalMessaging?.buildConfigured ? mt.restrictedConfigured : mt.restrictedUnconfigured
              : latestMessage.status === 'expired'
                ? mt.expired
                : latestMessage.status === 'cancelled'
                  ? mt.cancelled
                  : mt.prepared
    : criticalMessaging?.recipients.length
      ? mt.pipelineReady
      : mt.notReady;
  const accessibilitySep = isEnglishLocale() ? ', ' : '，';
  const messageColon = isEnglishLocale() ? ': ' : '：';

  const heroCard = (
    <View style={[styles.heroStatusCard, { backgroundColor: tone.background }]}>
      <View
        accessible
        accessibilityLabel={detail ? `${headline}${accessibilitySep}${detail}` : headline}
        style={styles.guardianVisual}
      >
        <View style={[styles.guardianHaloOuter, { backgroundColor: `${tone.accent}12` }]}>
          <View style={[styles.guardianHaloMiddle, { backgroundColor: `${tone.accent}22` }]}>
            <View style={[styles.guardianHaloCore, { backgroundColor: tone.accent }]}>
              <Image
                resizeMode="contain"
                source={require('../assets/guardian-shield.png')}
                style={styles.guardianShieldImage}
              />
              <Text
                allowFontScaling={false}
                style={[styles.guardianShieldMark, { color: tone.accent }]}
              >
                {shieldMark}
              </Text>
            </View>
          </View>
        </View>
      </View>
      <Text style={[styles.statusLabel, styles.centeredStatusLabel, { color: tone.foreground }]}>
        {s.guardianSectionLabel}
      </Text>
      <Text style={[styles.heroStatusHeadline, styles.centeredStatusText]}>{headline}</Text>
      {!!detail && (
        <Text style={[styles.heroStatusDetail, styles.centeredStatusText]}>{detail}</Text>
      )}
      <View style={styles.statusFacts}>
        <View style={styles.statusFact}>
          <Text style={styles.statusFactLabel}>{s.currentPlaceLabel}</Text>
          <Text style={styles.statusFactValue}>{currentPlace.label}</Text>
        </View>
        <View style={styles.statusFactDivider} />
        <View style={styles.statusFact}>
          <Text style={styles.statusFactLabel}>{s.monitoredRangeLabel}</Text>
          <Text style={styles.statusFactValue}>{currentPlace.radius}</Text>
        </View>
      </View>
    </View>
  );

  const noticeCard =
    mode === 'device' ? (
      <View style={styles.noticeCard}>
        <Text style={styles.noticeTitle}>{messagingTitle}</Text>
        <Text style={styles.noticeText}>
          {latestMessage
            ? `${latestMessage.contactName} (${latestMessage.phoneNumber})${messageColon}${latestMessage.messageText}`
            : criticalMessaging?.recipients.length
              ? s.pendingMessageSummary(
                  criticalMessaging.recipients.map((recipient) => recipient.name).join(s.nameSeparator),
                )
              : s.addContactPrompt}
        </Text>
        <Text style={styles.noticeFootnote}>
          {latestMessage?.detectionContext === 'background'
            ? s.detectionContext.background
            : latestMessage?.detectionContext === 'restoration'
              ? s.detectionContext.restoration
              : latestMessage?.detectionContext === 'foreground'
                ? s.detectionContext.foreground
                : ''}
          {latestOperations.length > 1 && acceptedRecipientCount > 0
            ? s.acceptedRecipientCount(latestOperations.length, acceptedRecipientCount)
            : ''}
          {criticalMessaging?.buildConfigured
            ? latestMessage?.lastError ??
              s.configuredFallbackFootnote(
                latestMessage?.attemptCount ?? 0,
                criticalMessaging.policy.maximumAttempts,
              )
            : s.unconfiguredFootnote}
        </Text>
      </View>
    ) : null;

  if (layout?.paneLayout === 'dual-horizontal' && layout.horizontalSplit && noticeCard) {
    const pad = layout.contentPaddingHorizontal;
    const leftPaneWidth = Math.max(0, layout.horizontalSplit.leftWidth - pad);
    const rightPaneWidth = Math.max(0, layout.horizontalSplit.rightWidth - pad);
    return (
      <View style={styles.dualHorizontalRow}>
        <View style={{ width: leftPaneWidth }}>{heroCard}</View>
        <View style={{ width: layout.horizontalSplit.gapWidth }} />
        <View style={{ width: rightPaneWidth }}>{noticeCard}</View>
      </View>
    );
  }

  if (layout?.paneLayout === 'dual-vertical' && layout.verticalSplit && noticeCard) {
    const topPadding =
      typeof styles.container.paddingTop === 'number' ? styles.container.paddingTop : 0;
    const topPaneHeight = Math.max(0, layout.verticalSplit.topHeight - topPadding);
    return (
      <>
        <View style={[styles.dualVerticalPane, { minHeight: topPaneHeight }]}>
          {heroCard}
        </View>
        <View style={{ height: layout.verticalSplit.gapHeight }} />
        <View>{noticeCard}</View>
      </>
    );
  }

  return (
    <>
      {heroCard}
      {noticeCard}
    </>
  );
}
