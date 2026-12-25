import React, { useState } from 'react';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import { scheduleForMode } from '../domain/monitoringPolicy';
import { InfoLine, Section, StepperSetting } from '../components/Primitives';
import type { GuardianSchedule } from '../domain/types';
import { styles } from '../styles/appStyles';
import { isClockTime } from '../domain/validation';
import { getGuardianNative } from '../native/GuardianNative';
import { strings, useAppLocale } from '../i18n';

export function RulesScreen({
  schedule,
  onChangeSchedule,
  showRiskExplanation = true,
}: {
  schedule: GuardianSchedule;
  onChangeSchedule: (schedule: GuardianSchedule) => void | Promise<void>;
  showRiskExplanation?: boolean;
}) {
  useAppLocale();
  const s = strings().rules;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const updateSchedule = async (patch: Partial<GuardianSchedule>) => {
    if (saving) return;
    setSaving(true);
    setError('');
    try { await onChangeSchedule({ ...schedule, ...patch }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : s.saveFailed); }
    finally { setSaving(false); }
  };
  const changeMode = () => {
    const target = schedule.monitoringMode === 'test' ? 'standard' : 'test';
    Alert.alert(target === 'test' ? s.enterTestTitle : s.enterStandardTitle,
      target === 'test'
        ? s.enterTestBody
        : s.enterStandardBody,
      [{ text: s.cancel, style: 'cancel' },
       { text: s.confirmSwitch, onPress: () => void updateSchedule(scheduleForMode(schedule, target)) }]);
  };
  const [pickingField, setPickingField] = useState<'startTime' | 'expectedReturnTime'>();
  const pickTime = async (field: 'startTime' | 'expectedReturnTime') => {
    if (pickingField || saving) return;
    setError('');
    setPickingField(field);
    try {
      const selected = await getGuardianNative().pickTime(
        schedule[field],
        field === 'startTime' ? s.startPickerTitle : s.endPickerTitle,
      );
      if (!selected) return;
      const start = field === 'startTime' ? selected : schedule.startTime;
      const end = field === 'expectedReturnTime' ? selected : schedule.expectedReturnTime;
      if (!isClockTime(start) || !isClockTime(end) || start >= end) {
        setError(s.endBeforeStart);
        return;
      }
      await updateSchedule({ startTime: start, expectedReturnTime: end });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : s.openPickerFailed);
    } finally {
      setPickingField(undefined);
    }
  };

  return (
    <>
      <Section title={s.sectionTitle}>
        <InfoLine label={s.modeLabel} value={schedule.monitoringMode === 'test' ? s.testMode : s.standardMode} />
        <TouchableOpacity accessibilityRole="button" disabled={saving || Boolean(pickingField)}
          onPress={changeMode} style={styles.secondaryOutlineButton}>
          <Text style={styles.secondaryOutlineButtonText}>
            {schedule.monitoringMode === 'test' ? s.switchToStandard : s.switchToTest}
          </Text>
        </TouchableOpacity>
        <Text style={styles.settingHelpText}>
          {schedule.monitoringMode === 'test'
            ? s.testModeHelp
            : s.standardModeHelp}
        </Text>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error}
          </Text>
        )}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={s.startPickerTitle}
          disabled={Boolean(pickingField) || saving}
          onPress={() => void pickTime('startTime')}
          style={styles.timePickerRow}
        >
          <Text style={styles.timePickerLabel}>{s.startTimeLabel}</Text>
          <View style={styles.timePickerValueGroup}>
            <Text style={styles.timePickerValue}>{schedule.startTime}</Text>
            <Text style={styles.settingsChevron}>›</Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={s.endPickerTitle}
          disabled={Boolean(pickingField) || saving}
          onPress={() => void pickTime('expectedReturnTime')}
          style={styles.timePickerRow}
        >
          <Text style={styles.timePickerLabel}>{s.endTimeLabel}</Text>
          <View style={styles.timePickerValueGroup}>
            <Text style={styles.timePickerValue}>{schedule.expectedReturnTime}</Text>
            <Text style={styles.settingsChevron}>›</Text>
          </View>
        </TouchableOpacity>
        <InfoLine
          label={s.windowRoleLabel}
          value={s.windowRoleValue}
        />
        <StepperSetting
          label={s.inactivityLabel}
          suffix={s.inactivitySuffix}
          value={schedule.noMotionThresholdMinutes}
          onChange={(noMotionThresholdMinutes) => void updateSchedule({ noMotionThresholdMinutes })}
          disabled={saving}
          min={schedule.monitoringMode === 'test' ? 1 : 15}
          max={240}
          step={schedule.monitoringMode === 'test' ? 1 : 15}
        />
        <StepperSetting label={s.locationLostLabel} suffix={s.locationLostSuffix}
          value={schedule.locationLostThresholdMinutes}
          onChange={(locationLostThresholdMinutes) => void updateSchedule({ locationLostThresholdMinutes })}
          disabled={saving} min={schedule.monitoringMode === 'test' ? 1 : 15} max={240}
          step={schedule.monitoringMode === 'test' ? 1 : 15} />
        <InfoLine label={s.lowBatteryLabel} value={s.lowBatteryValue} />
        {schedule.monitoringMode === 'test' && (
          <TouchableOpacity accessibilityRole="button" disabled={saving}
            onPress={() => void updateSchedule({ noMotionThresholdMinutes: 1, locationLostThresholdMinutes: 1 })}
            style={styles.secondaryOutlineButton}>
            <Text style={styles.secondaryOutlineButtonText}>{s.useOneMinTestButton}</Text>
          </TouchableOpacity>
        )}
      </Section>

      {showRiskExplanation && (
        <Section title={s.riskSectionTitle}>
          <InfoLine label={s.greenLabel} value={s.greenValue} />
          <InfoLine label={s.yellowLabel} value={s.yellowValue} />
          <InfoLine label={s.redLabel} value={s.redValue} />
        </Section>
      )}
    </>
  );
}
