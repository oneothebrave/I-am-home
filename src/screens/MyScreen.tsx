import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Text, TouchableOpacity, View } from 'react-native';
import type { GuardianContact, GuardianEvent, GuardianSchedule } from '../domain/types';
import type { CurrentLocationSample } from '../domain/validation';
import type { GuardianNativeStatus, PermissionState } from '../native/GuardianNative';
import type { CriticalMessagingPreparation } from '../native/criticalMessaging';
import type { GeofenceSyncStatus } from '../native/guardianGeofenceSync';
import type { DuoLayout } from '../layout/duoLayout';
import { SHORTCUT_NOTIFICATION_NAME } from '../native/shortcutNotification';
import { strings, useAppLocale } from '../i18n';
import {
  composeShortcutTestMessage,
  openShortcutInstaller,
  sendShortcutNotification,
} from '../native/shortcutNotification';
import { styles } from '../styles/appStyles';
import {
  DiagnosticsScreen,
  guardianDiagnosticsSummary,
  type DiagnosticCurrentPlace,
  type GuardianDiagnosticsInput,
} from './DiagnosticsScreen';
import { FamilyScreen } from './FamilyScreen';
import { FootprintsScreen, getFootprintEvents } from './FootprintsScreen';
import { RulesScreen } from './RulesScreen';
import { DataManagementScreen } from './DataManagementScreen';

type MySection = 'family' | 'schedule' | 'permissions' | 'footprints' | 'diagnostics' | 'data' | undefined;

function SettingsRow({
  active = false,
  label,
  onPress,
  value,
}: {
  active?: boolean;
  label: string;
  onPress: () => void;
  value: string;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={active ? { selected: true } : undefined}
      activeOpacity={0.75}
      onPress={onPress}
      style={[styles.settingsRow, active && styles.myMenuRowActive]}
    >
      <Text style={styles.settingsRowLabel}>{label}</Text>
      <View style={styles.settingsRowRight}>
        <Text style={styles.settingsRowValue}>{value}</Text>
        <Text style={styles.settingsChevron}>›</Text>
      </View>
    </TouchableOpacity>
  );
}

export function MyScreen({
  contacts,
  criticalMessaging,
  currentLocation,
  currentLocationState = 'idle',
  currentPlace,
  geofenceCount = 0,
  geofenceSyncStatus,
  guardianStatus,
  events,
  layout,
  mode = 'device',
  now,
  permissions,
  schedule,
  onAddContact,
  onChangeSchedule,
  onClearLocalData,
  onRefreshDiagnostics = async () => undefined,
  onRefreshPermissions,
  onRemoveContact,
  onRequestCriticalMessagingAuthorization,
  onRefreshCriticalMessagingAuthorization,
  onRequestMotionPermission,
  onRequestPermissions,
  onRetryGeofenceSync,
  onSectionOpenChange,
}: {
  contacts: GuardianContact[];
  criticalMessaging?: CriticalMessagingPreparation;
  currentLocation?: CurrentLocationSample;
  currentLocationState?: 'idle' | 'refreshing' | 'ready' | 'error';
  currentPlace?: DiagnosticCurrentPlace;
  geofenceCount?: number;
  geofenceSyncStatus: GeofenceSyncStatus;
  guardianStatus?: GuardianNativeStatus;
  events: GuardianEvent[];
  layout?: DuoLayout;
  mode?: 'demo' | 'device';
  now: number;
  permissions?: PermissionState;
  schedule: GuardianSchedule;
  onAddContact: (contact: GuardianContact) => void;
  onChangeSchedule: (schedule: GuardianSchedule) => void | Promise<void>;
  onClearLocalData: () => Promise<void>;
  onRefreshDiagnostics?: () => Promise<void>;
  onRefreshPermissions: () => Promise<void>;
  onRemoveContact: (id: string) => void;
  onRequestCriticalMessagingAuthorization: () => Promise<void>;
  onRefreshCriticalMessagingAuthorization: () => Promise<void>;
  onRequestMotionPermission: () => Promise<void>;
  onRequestPermissions: () => Promise<void>;
  onRetryGeofenceSync: () => Promise<void>;
  onSectionOpenChange?: (open: boolean) => void;
}) {
  useAppLocale();
  const s = strings().my;
  const permissionLabel: Record<PermissionState['location'], string> = s.permissionLocationLabels;
  const accuracyLabel: Record<PermissionState['locationAccuracy'], string> = s.accuracyLabels;
  const motionLabel: Record<PermissionState['motion'], string> = s.motionLabels;
  const backgroundRefreshLabel: Record<PermissionState['backgroundRefresh'], string> = s.backgroundRefreshLabels;
  const syncLabel: Record<GeofenceSyncStatus, string> = s.syncLabels;
  const [activeSection, setActiveSection] = useState<MySection>();
  const [testNotificationPending, setTestNotificationPending] = useState(false);
  const [criticalMessagingAuthorizationPending, setCriticalMessagingAuthorizationPending] =
    useState(false);
  const footprintCount = useMemo(() => getFootprintEvents(events).length, [events]);
  const firstContact = [...contacts].sort((a, b) => a.priority - b.priority)[0];
  const diagnosticsInput = useMemo<GuardianDiagnosticsInput>(
    () => ({
      mode,
      now,
      status: guardianStatus,
      permissions,
      geofenceSyncStatus,
      geofenceCount,
      currentLocationState,
      currentLocation,
      currentPlace,
      events,
      criticalMessaging,
    }),
    [
      mode,
      now,
      guardianStatus,
      permissions,
      geofenceSyncStatus,
      geofenceCount,
      currentLocationState,
      currentLocation,
      currentPlace,
      events,
      criticalMessaging,
    ],
  );
  const diagnosticsSummary = guardianDiagnosticsSummary(diagnosticsInput);

  const isMasterDetail = Boolean(layout?.useMasterDetail && layout.horizontalSplit);
  const displayedSection: MySection = isMasterDetail ? (activeSection ?? 'diagnostics') : activeSection;

  useEffect(() => {
    onSectionOpenChange?.(Boolean(activeSection) && !isMasterDetail);
    return () => onSectionOpenChange?.(false);
  }, [activeSection, isMasterDetail, onSectionOpenChange]);

  const sectionTitle =
    displayedSection === 'family'
      ? s.sectionTitles.family
      : displayedSection === 'schedule'
        ? s.sectionTitles.schedule
        : displayedSection === 'permissions'
          ? s.sectionTitles.permissions
          : displayedSection === 'footprints'
            ? s.sectionTitles.footprints
            : displayedSection === 'data' ? s.sectionTitles.data : s.sectionTitles.diagnostics;

  const showShortcutInstallError = () =>
    Alert.alert(
      s.shortcutInstallErrorTitle,
      s.shortcutInstallErrorBody,
    );

  const handleInstallShortcut = async () => {
    try {
      await openShortcutInstaller();
    } catch {
      showShortcutInstallError();
    }
  };

  const confirmTestNotification = () => {
    if (!firstContact || testNotificationPending) return;

    Alert.alert(
      s.testSmsConfirmTitle,
      s.testSmsConfirmBody(firstContact.name, firstContact.phone),
      [
        { text: s.cancel, style: 'cancel' },
        {
          text: s.sendNow,
          onPress: async () => {
            setTestNotificationPending(true);
            try {
              await sendShortcutNotification({
                phone: firstContact.phone,
                message: composeShortcutTestMessage(firstContact.name),
              });
            } catch {
              Alert.alert(
                s.shortcutRunErrorTitle,
                s.shortcutRunErrorBody.includes(SHORTCUT_NOTIFICATION_NAME)
                  ? s.shortcutRunErrorBody
                  : `${s.shortcutRunErrorBody} (${SHORTCUT_NOTIFICATION_NAME})`,
              );
            } finally {
              setTestNotificationPending(false);
            }
          },
        },
      ],
    );
  };

  const handleCriticalMessagingAuthorization = async (request: boolean) => {
    if (criticalMessagingAuthorizationPending) return;
    setCriticalMessagingAuthorizationPending(true);
    try {
      if (request) await onRequestCriticalMessagingAuthorization();
      else await onRefreshCriticalMessagingAuthorization();
      Alert.alert(
        request ? s.authUpdatedTitle : s.authRefreshedTitle,
        s.authSavedBody,
      );
    } catch (error) {
      Alert.alert(
        s.authUpdateFailedTitle,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setCriticalMessagingAuthorizationPending(false);
    }
  };

  const detailContent = (
    <>
      {displayedSection === 'family' && (
        <>
          <View style={styles.noticeCard}>
            <Text style={styles.noticeTitle}>{s.shortcutNoticeTitle}</Text>
            <Text style={styles.noticeText}>
              {s.shortcutNoticeText}
            </Text>
          </View>
          <FamilyScreen
            contacts={contacts}
            criticalMessaging={criticalMessaging}
            criticalMessagingAuthorizationPending={criticalMessagingAuthorizationPending}
            onAddContact={onAddContact}
            onInstallShortcut={() => void handleInstallShortcut()}
            onRemoveContact={onRemoveContact}
            onRequestCriticalMessagingAuthorization={() =>
              void handleCriticalMessagingAuthorization(true)
            }
            onRefreshCriticalMessagingAuthorization={() =>
              void handleCriticalMessagingAuthorization(false)
            }
            onSendTestNotification={confirmTestNotification}
            showNotificationPolicy={false}
            testNotificationPending={testNotificationPending}
          />
        </>
      )}

      {displayedSection === 'schedule' && (
        <RulesScreen
          schedule={schedule}
          onChangeSchedule={onChangeSchedule}
          showRiskExplanation={false}
        />
      )}

      {displayedSection === 'permissions' && (
        <>
          <View style={styles.permissionCard}>
            <View style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{s.permissionsRows.location}</Text>
              <Text style={styles.permissionValue}>
                {permissions ? permissionLabel[permissions.location] : s.values.reading}
              </Text>
            </View>
            <View style={styles.permissionDivider} />
            <View style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{s.permissionsRows.motion}</Text>
              <Text style={styles.permissionValue}>
                {permissions ? motionLabel[permissions.motion] : s.values.reading}
              </Text>
            </View>
            <View style={styles.permissionDivider} />
            <View style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{s.permissionsRows.accuracy}</Text>
              <Text style={styles.permissionValue}>
                {permissions ? accuracyLabel[permissions.locationAccuracy] : s.values.reading}
              </Text>
            </View>
            <View style={styles.permissionDivider} />
            <View style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{s.permissionsRows.backgroundRefresh}</Text>
              <Text style={styles.permissionValue}>
                {permissions
                  ? backgroundRefreshLabel[permissions.backgroundRefresh]
                  : s.values.reading}
              </Text>
            </View>
            <View style={styles.permissionDivider} />
            <View style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{s.permissionsRows.places}</Text>
              <Text style={styles.permissionValue}>{syncLabel[geofenceSyncStatus]}</Text>
            </View>
          </View>

          <Text style={styles.settingHelpText}>
            {s.permissionsHelp}
          </Text>

          {(permissions?.location === 'notDetermined' ||
            permissions?.location === 'whenInUse') && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => void onRequestPermissions()}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>
                {permissions.location === 'whenInUse' ? s.changeToAlways : s.allowLocation}
              </Text>
            </TouchableOpacity>
          )}

          {permissions?.motion === 'notDetermined' && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => void onRequestMotionPermission()}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>{s.allowMotion}</Text>
            </TouchableOpacity>
          )}

          {(permissions?.location === 'denied' ||
            permissions?.location === 'restricted' ||
            permissions?.locationAccuracy === 'reduced' ||
            permissions?.motion === 'denied' ||
            permissions?.motion === 'restricted' ||
            permissions?.backgroundRefresh !== 'available') && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => void Linking.openSettings()}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>{s.openSettings}</Text>
            </TouchableOpacity>
          )}

          {geofenceSyncStatus === 'error' && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => void onRetryGeofenceSync()}
              style={styles.secondaryOutlineButton}
            >
              <Text style={styles.secondaryOutlineButtonText}>{s.retryGeofenceSync}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void onRefreshPermissions()}
            style={styles.secondaryOutlineButton}
          >
            <Text style={styles.secondaryOutlineButtonText}>{s.refreshPermissions}</Text>
          </TouchableOpacity>
        </>
      )}

      {displayedSection === 'footprints' && <FootprintsScreen events={events} now={now} />}

      {displayedSection === 'diagnostics' && (
        <DiagnosticsScreen input={diagnosticsInput} onRefresh={onRefreshDiagnostics} />
      )}
      {displayedSection === 'data' && <DataManagementScreen onClear={onClearLocalData} />}
    </>
  );

  const menuGroup = (
    <View style={styles.settingsGroup}>
      <SettingsRow
        active={isMasterDetail && displayedSection === 'family'}
        label={s.menu.family}
        onPress={() => setActiveSection('family')}
        value={contacts.length > 0 ? s.values.contactCount(contacts.length) : s.values.unset}
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'schedule'}
        label={s.menu.schedule}
        onPress={() => setActiveSection('schedule')}
        value={`${schedule.startTime}–${schedule.expectedReturnTime}`}
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'schedule'}
        label={s.menu.mode}
        onPress={() => setActiveSection('schedule')}
        value={schedule.monitoringMode === 'test' ? s.values.testMode : s.values.standardMode}
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'permissions'}
        label={s.menu.permissions}
        onPress={() => setActiveSection('permissions')}
        value={
          permissions?.location === 'always' &&
          permissions.locationAccuracy === 'full' &&
          permissions.motion === 'authorized' &&
          permissions.backgroundRefresh === 'available'
            ? s.values.ready
            : permissions
              ? s.values.needsSetup
              : s.values.reading
        }
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'footprints'}
        label={s.menu.footprints}
        onPress={() => setActiveSection('footprints')}
        value={footprintCount > 0 ? s.values.footprintCount(footprintCount) : s.values.noRecords}
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'diagnostics'}
        label={s.menu.diagnostics}
        onPress={() => setActiveSection('diagnostics')}
        value={diagnosticsSummary.value}
      />
      <SettingsRow
        active={isMasterDetail && displayedSection === 'data'}
        label={s.menu.data}
        value={s.values.saveAndClear}
        onPress={() => setActiveSection('data')}
      />
    </View>
  );

  if (isMasterDetail && layout?.horizontalSplit) {
    const pad = layout.contentPaddingHorizontal;
    const leftPaneWidth = Math.max(0, layout.horizontalSplit.leftWidth - pad);
    const rightPaneWidth = Math.max(0, layout.horizontalSplit.rightWidth - pad);
    return (
      <View style={styles.dualHorizontalRow}>
        <View style={{ width: leftPaneWidth }}>{menuGroup}</View>
        <View style={{ width: layout.horizontalSplit.gapWidth }} />
        <View style={{ width: rightPaneWidth }}>
          <Text style={styles.myMasterHeader}>{sectionTitle}</Text>
          {detailContent}
        </View>
      </View>
    );
  }

  if (activeSection) {
    return (
      <>
        <TouchableOpacity
          accessibilityRole="button"
          activeOpacity={0.75}
          onPress={() => setActiveSection(undefined)}
          style={styles.backButton}
        >
          <Text style={styles.backButtonText}>{s.backLabel}</Text>
        </TouchableOpacity>
        <Text style={styles.screenTitle}>{sectionTitle}</Text>
        {detailContent}
      </>
    );
  }

  return menuGroup;
}
