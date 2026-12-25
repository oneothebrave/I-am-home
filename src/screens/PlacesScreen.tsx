import React, { useState } from 'react';
import { Alert, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { GuardianGeofence } from '../domain/types';
import type { CurrentLocationSample } from '../domain/validation';
import { strings, useAppLocale } from '../i18n';
import type { GeofenceSyncStatus } from '../native/guardianGeofenceSync';
import type { DuoLayout } from '../layout/duoLayout';
import { styles } from '../styles/appStyles';
import { createId } from '../utils/id';

export type NewCurrentLocationPlace = Pick<GuardianGeofence, 'id' | 'name' | 'kind' | 'radiusMeters'>;

const radiusOptions = [150, 300, 500] as const;

export function PlacesScreen({
  geofences,
  geofenceSyncStatus,
  guardianReady,
  isGuardianOn,
  isGuardianPaused,
  layout,
  mode,
  onActivateDeviceMode,
  onAdjustRadius,
  onGetCurrentLocation,
  onOpenSettings,
  onRemoveGeofence,
  onRetryGeofenceSync,
  onSaveCurrentLocation,
}: {
  geofences: GuardianGeofence[];
  geofenceSyncStatus: GeofenceSyncStatus;
  guardianReady?: boolean;
  isGuardianOn: boolean;
  isGuardianPaused: boolean;
  layout?: DuoLayout;
  mode: 'demo' | 'device';
  onActivateDeviceMode: () => void;
  onAdjustRadius: (id: string, radiusMeters: number) => void;
  onGetCurrentLocation: () => Promise<CurrentLocationSample>;
  onOpenSettings: () => void;
  onRemoveGeofence: (id: string) => void;
  onRetryGeofenceSync: () => Promise<void>;
  onSaveCurrentLocation: (
    place: NewCurrentLocationPlace,
    sample: CurrentLocationSample,
  ) => Promise<void>;
}) {
  useAppLocale();
  const s = strings().places;
  const placeOptions: Array<{
    kind: GuardianGeofence['kind'];
    label: string;
    defaultRadius: (typeof radiusOptions)[number];
  }> = [
    { kind: 'home', label: s.home, defaultRadius: 150 },
    { kind: 'work', label: s.farm, defaultRadius: 500 },
  ];
  const syncCopy: Record<GeofenceSyncStatus, string> = s.syncCopy;
  const [isAdding, setIsAdding] = useState(false);
  const [draftId, setDraftId] = useState(() => createId('place'));
  const [locationStatus, setLocationStatus] = useState<'idle' | 'locating' | 'ready' | 'saving'>(
    'idle',
  );
  const [sample, setSample] = useState<CurrentLocationSample>();
  const [placeKind, setPlaceKind] = useState<GuardianGeofence['kind']>('home');
  const [placeName, setPlaceName] = useState(s.home);
  const [customName, setCustomName] = useState('');
  const [radiusMeters, setRadiusMeters] = useState<(typeof radiusOptions)[number]>(150);
  const [isCustomName, setIsCustomName] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [managedPlaceId, setManagedPlaceId] = useState<string>();
  const effectiveGuardianReady = guardianReady ?? (isGuardianOn && !isGuardianPaused);
  const guardianActive = isGuardianOn && !isGuardianPaused && effectiveGuardianReady;
  const placeNeedsAttention =
    !isGuardianPaused &&
    (geofenceSyncStatus === 'error' || (isGuardianOn && !effectiveGuardianReady));
  const placeStatus = isGuardianPaused
    ? s.statusPaused
    : geofenceSyncStatus === 'error'
      ? syncCopy.error
      : !isGuardianOn
        ? geofenceSyncStatus === 'synced'
          ? s.statusPreparing
          : syncCopy[geofenceSyncStatus]
        : !effectiveGuardianReady
          ? s.statusAttention
          : syncCopy[geofenceSyncStatus];

  const resetForm = () => {
    setDraftId(createId('place'));
    setIsAdding(false);
    setLocationStatus('idle');
    setSample(undefined);
    setPlaceKind('home');
    setPlaceName(s.home);
    setCustomName('');
    setRadiusMeters(150);
    setIsCustomName(false);
    setError('');
  };

  const acquireLocation = async () => {
    setIsAdding(true);
    setLocationStatus('locating');
    setMessage('');
    setError('');
    try {
      const nextSample = await onGetCurrentLocation();
      setSample(nextSample);
      setLocationStatus('ready');
    } catch (locationError) {
      setLocationStatus('idle');
      setError(locationError instanceof Error ? locationError.message : s.locationFailedFallback);
    }
  };

  const beginAdding = () => {
    if (mode === 'demo') {
      Alert.alert(
        s.switchDeviceTitle,
        s.switchDeviceBody,
        [
          { text: s.cancel, style: 'cancel' },
          {
            text: s.continueAction,
            onPress: () => {
              onActivateDeviceMode();
              void acquireLocation();
            },
          },
        ],
      );
      return;
    }
    void acquireLocation();
  };

  const choosePlace = (option: (typeof placeOptions)[number]) => {
    setPlaceKind(option.kind);
    setPlaceName(option.label);
    setRadiusMeters(option.defaultRadius);
    setIsCustomName(false);
    setError('');
  };

  const savePlace = async () => {
    const presetName = placeOptions.find((option) => option.kind === placeKind)?.label ?? placeName;
    const name = (isCustomName ? customName : presetName).trim();
    if (!sample || !name || (geofences.length >= 20 && !geofences.some((value) => value.id === draftId))) return;
    setLocationStatus('saving');
    setError('');
    try {
      await onSaveCurrentLocation({ id: draftId, name, kind: placeKind, radiusMeters }, sample);
      resetForm();
      setMessage(s.addedBanner(name, radiusMeters));
    } catch (saveError) {
      setLocationStatus('ready');
      setError(saveError instanceof Error ? saveError.message : s.saveFailedFallback);
    }
  };

  const confirmRemove = (geofence: GuardianGeofence) =>
    Alert.alert(s.confirmRemoveTitle, s.confirmRemoveBody(geofence.name), [
      { text: s.cancel, style: 'cancel' },
      { text: s.deleteAction, style: 'destructive', onPress: () => onRemoveGeofence(geofence.id) },
    ]);

  const summaryCard =
    geofences.length > 0 ? (
      <View style={styles.placeSummaryCard}>
        <Text style={styles.placeSummaryEyebrow}>{s.summaryEyebrow}</Text>
        <Text style={styles.placeSummaryTitle}>
          {guardianActive
            ? s.summaryActive(geofences.length)
            : s.summaryConfigured(geofences.length)}
        </Text>
        <Text style={styles.placeSummaryText}>
          {isGuardianPaused
            ? s.summaryTextPaused
            : isGuardianOn && !effectiveGuardianReady
              ? s.summaryTextAttention
              : s.summaryTextActive}
        </Text>
      </View>
    ) : null;

  const placesListSection =
    geofences.length > 0 ? (
      <>
        <View style={styles.placeList}>
          {geofences.map((geofence) => {
            const isManaging = managedPlaceId === geofence.id;
            return (
              <View style={styles.placeCard} key={geofence.id}>
                <TouchableOpacity
                  accessibilityRole="button"
                  activeOpacity={0.75}
                  onPress={() => setManagedPlaceId(isManaging ? undefined : geofence.id)}
                  style={styles.placeCardMain}
                >
                  <View style={styles.placeIcon}>
                    <Text style={styles.placeIconText}>
                      {geofence.kind === 'home' ? s.iconHome : geofence.kind === 'work' ? s.iconWork : s.iconWaypoint}
                    </Text>
                  </View>
                  <View style={styles.flexItem}>
                    <Text style={styles.rowTitle}>{geofence.name}</Text>
                    <Text style={styles.rowMeta}>{s.radiusFormat(geofence.radiusMeters)}</Text>
                  </View>
                  <View
                    style={[
                      styles.guardianBadge,
                      placeNeedsAttention && styles.guardianBadgeWarning,
                      isGuardianPaused && styles.guardianBadgePaused,
                    ]}
                  >
                    <Text
                      style={[
                        styles.guardianBadgeText,
                        placeNeedsAttention && styles.guardianBadgeWarningText,
                        isGuardianPaused && styles.guardianBadgePausedText,
                      ]}
                    >
                      {placeStatus}
                    </Text>
                  </View>
                </TouchableOpacity>
                {isManaging && (
                  <View style={styles.placeManagePanel}>
                    <Text style={styles.formLabel}>{s.rangeLabel}</Text>
                    <View style={styles.choiceRow}>
                      {radiusOptions.map((radius) => (
                        <TouchableOpacity
                          activeOpacity={0.8}
                          key={radius}
                          onPress={() => onAdjustRadius(geofence.id, radius)}
                          style={[
                            styles.choiceButton,
                            geofence.radiusMeters === radius && styles.choiceButtonActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.choiceButtonText,
                              geofence.radiusMeters === radius && styles.choiceButtonTextActive,
                            ]}
                          >
                            {s.radiusButton(radius)}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => confirmRemove(geofence)}
                      style={styles.textDangerButton}
                    >
                      <Text style={styles.textDangerButtonText}>{s.deleteButton}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })}
        </View>

        {geofenceSyncStatus === 'error' && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => void onRetryGeofenceSync()}
            style={styles.inlineNoticeButton}
          >
            <Text style={styles.inlineNoticeTitle}>{s.syncFailedTitle}</Text>
            <Text style={styles.inlineNoticeText}>{s.syncFailedHint}</Text>
          </TouchableOpacity>
        )}
      </>
    ) : (
      <View style={styles.placeEmptyCard}>
        <View style={styles.emptyPlaceIcon}>
          <Text style={styles.emptyPlaceIconText}>⌖</Text>
        </View>
        <Text style={styles.emptyStateTitle}>{s.emptyTitle}</Text>
        <Text style={styles.emptyStateText}>{s.emptySubtitle}</Text>
        <View style={styles.setupSteps}>
          {s.emptySteps.map((label, index) => (
            <View style={styles.setupStep} key={label}>
              <View style={styles.setupStepNumber}>
                <Text style={styles.setupStepNumberText}>{index + 1}</Text>
              </View>
              <Text style={styles.setupStepText}>{label}</Text>
            </View>
          ))}
        </View>
      </View>
    );

  const actionSection = (
    <>
      {!!message && <Text style={styles.successText}>{message}</Text>}

      {!isAdding ? (
        <TouchableOpacity
          activeOpacity={0.8}
          disabled={geofences.length >= 20}
          onPress={beginAdding}
          style={[styles.primaryButton, geofences.length >= 20 && styles.secondaryButtonDisabled]}
        >
          <Text style={styles.primaryButtonText}>
            {geofences.length >= 20 ? s.limitReachedButton : s.addPlaceButton}
          </Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.addPlaceCard}>
          <View style={styles.addPlaceHeader}>
            <Text style={styles.addPlaceTitle}>{s.addCardTitle}</Text>
            <TouchableOpacity activeOpacity={0.8} onPress={resetForm}>
              <Text style={styles.cancelText}>{s.cancel}</Text>
            </TouchableOpacity>
          </View>

          {locationStatus === 'locating' && (
            <View style={styles.locatingCard}>
              <Text style={styles.locatingTitle}>{s.locatingTitle}</Text>
              <Text style={styles.locatingText}>{s.locatingSubtitle}</Text>
            </View>
          )}

          {!!error && (
            <View style={styles.formErrorCard}>
              <Text accessibilityRole="alert" style={styles.errorText}>
                {error}
              </Text>
              {locationStatus === 'idle' && (
                <View style={styles.errorActions}>
                  <TouchableOpacity activeOpacity={0.8} onPress={() => void acquireLocation()}>
                    <Text style={styles.linkText}>{s.retryLocation}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity activeOpacity={0.8} onPress={onOpenSettings}>
                    <Text style={styles.linkText}>{s.checkPermission}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {!!sample && (
            <>
              <View style={styles.locationSuccessCard}>
                <Text style={styles.locationSuccessMark}>✓</Text>
                <View style={styles.flexItem}>
                  <Text style={styles.locationSuccessTitle}>{s.locationAcquired}</Text>
                  <Text style={styles.locationSuccessText}>
                    {s.accuracyAbout(Math.round(sample.accuracy))}
                  </Text>
                </View>
              </View>

              <Text style={styles.formLabel}>{s.whereIsThis}</Text>
              <View style={styles.choiceRowWrap}>
                {placeOptions.map((option) => (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    key={option.kind}
                    onPress={() => choosePlace(option)}
                    style={[
                      styles.choiceButton,
                      !isCustomName && placeKind === option.kind && styles.choiceButtonActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.choiceButtonText,
                        !isCustomName &&
                          placeKind === option.kind &&
                          styles.choiceButtonTextActive,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setIsCustomName(true);
                    setPlaceKind('waypoint');
                  }}
                  style={[styles.choiceButton, isCustomName && styles.choiceButtonActive]}
                >
                  <Text
                    style={[styles.choiceButtonText, isCustomName && styles.choiceButtonTextActive]}
                  >
                    {s.custom}
                  </Text>
                </TouchableOpacity>
              </View>
              {isCustomName && (
                <TextInput
                  accessibilityLabel={s.customNameLabel}
                  maxLength={20}
                  onChangeText={setCustomName}
                  placeholder={s.customNamePlaceholder}
                  placeholderTextColor="#9A9387"
                  style={styles.input}
                  value={customName}
                />
              )}

              <Text style={styles.formLabel}>{s.rangeLabel}</Text>
              <View style={styles.choiceRow}>
                {radiusOptions.map((radius) => (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    key={radius}
                    onPress={() => setRadiusMeters(radius)}
                    style={[
                      styles.choiceButton,
                      radiusMeters === radius && styles.choiceButtonActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.choiceButtonText,
                        radiusMeters === radius && styles.choiceButtonTextActive,
                      ]}
                    >
                      {s.radiusButton(radius)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.fieldHelpText}>
                {s.radiusHelp}
              </Text>

              <TouchableOpacity
                activeOpacity={0.8}
                disabled={locationStatus === 'saving' || (isCustomName && !customName.trim())}
                onPress={() => void savePlace()}
                style={[
                  styles.primaryButton,
                  (locationStatus === 'saving' || (isCustomName && !customName.trim())) &&
                    styles.secondaryButtonDisabled,
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {locationStatus === 'saving' ? s.savingButton : s.saveAndStartButton}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      {geofences.length > 0 && !isAdding && (
        <Text style={styles.pageFootnote}>{s.footnote}</Text>
      )}
    </>
  );

  if (layout?.paneLayout === 'dual-horizontal' && layout.horizontalSplit && geofences.length > 0) {
    const pad = layout.contentPaddingHorizontal;
    const leftPaneWidth = Math.max(0, layout.horizontalSplit.leftWidth - pad);
    const rightPaneWidth = Math.max(0, layout.horizontalSplit.rightWidth - pad);
    return (
      <View style={styles.dualHorizontalRow}>
        <View style={{ width: leftPaneWidth }}>
          {summaryCard}
          {actionSection}
        </View>
        <View style={{ width: layout.horizontalSplit.gapWidth }} />
        <View style={{ width: rightPaneWidth }}>{placesListSection}</View>
      </View>
    );
  }

  return (
    <>
      {summaryCard}
      {placesListSection}
      {actionSection}
    </>
  );
}
