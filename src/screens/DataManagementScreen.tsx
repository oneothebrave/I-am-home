import React, { useRef, useState } from 'react';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import { HISTORY_EVENT_LIMIT, HISTORY_RETENTION_DAYS } from '../domain/dataRetention';
import { strings, useAppLocale } from '../i18n';
import { styles } from '../styles/appStyles';

export function DataManagementScreen({
  onClear, deletionPending = false, busy = false,
}: {
  onClear: () => Promise<void>;
  deletionPending?: boolean;
  busy?: boolean;
}) {
  useAppLocale();
  const s = strings().dataManagement;
  const lock = useRef(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const clear = async () => {
    if (lock.current || busy) return;
    lock.current = true;
    setWorking(true);
    setError('');
    try {
      await onClear();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : s.clearFailedFallback);
    } finally {
      lock.current = false;
      setWorking(false);
    }
  };
  const confirm = () => Alert.alert(
    s.confirmTitle,
    s.confirmBody,
    [
      { text: s.cancel, style: 'cancel' },
      { text: s.confirmAction, style: 'destructive', onPress: () => void clear() },
    ],
  );
  return (
    <>
      <View style={styles.noticeCard}>
        <Text style={styles.noticeTitle}>{s.localCardTitle}</Text>
        <Text style={styles.noticeText}>
          {s.localCardText}
        </Text>
      </View>
      <View style={styles.noticeCard}>
        <Text style={styles.noticeTitle}>{s.retentionTitle}</Text>
        <Text style={styles.noticeText}>
          {s.retentionText(HISTORY_RETENTION_DAYS, HISTORY_EVENT_LIMIT)}
        </Text>
        <Text style={styles.noticeFootnote}>
          {s.retentionFootnote}
        </Text>
      </View>
      {deletionPending && (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {s.pendingWarning}
        </Text>
      )}
      {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
      <TouchableOpacity
        accessibilityRole="button"
        disabled={busy || working}
        onPress={deletionPending ? () => void clear() : confirm}
        style={styles.secondaryOutlineButton}
      >
        <Text style={styles.textDangerButtonText}>
          {busy || working ? s.clearingButton : deletionPending ? s.continueClearButton : s.clearAllButton}
        </Text>
      </TouchableOpacity>
    </>
  );
}
