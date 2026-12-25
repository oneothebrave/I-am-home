import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { InfoLine, Section } from '../components/Primitives';
import type { GuardianContact } from '../domain/types';
import { strings, useAppLocale } from '../i18n';
import type { CriticalMessagingPreparation } from '../native/criticalMessaging';
import { styles } from '../styles/appStyles';
import { isPhone, normalizePhone } from '../domain/validation';
import { createId } from '../utils/id';

function latestOperationLabel(
  operation: CriticalMessagingPreparation['operations'][number] | undefined,
) {
  const s = strings().family.latestStatus;
  if (!operation) return s.none;
  if (operation.isTest) return s.test;
  switch (operation.status) {
    case 'prepared':
      return s.prepared;
    case 'sending':
      return s.sending(operation.attemptCount);
    case 'retryScheduled':
      return s.retryScheduled(operation.attemptCount);
    case 'accepted':
      return s.accepted;
    case 'failed':
      return s.failed;
    case 'restricted':
      return s.restricted;
    case 'expired':
      return s.expired;
    case 'cancelled':
      return operation.lastErrorCode === 'riskResolved'
        ? s.cancelledResolved
        : s.cancelledOther;
  }
}

export function FamilyScreen({
  contacts,
  criticalMessaging,
  onAddContact,
  onInstallShortcut,
  onRemoveContact,
  onRequestCriticalMessagingAuthorization,
  onRefreshCriticalMessagingAuthorization,
  onSendTestNotification,
  criticalMessagingAuthorizationPending = false,
  testNotificationPending = false,
  showNotificationPolicy = true,
}: {
  contacts: GuardianContact[];
  criticalMessaging?: CriticalMessagingPreparation;
  onAddContact: (contact: GuardianContact) => void;
  onInstallShortcut: () => void;
  onRemoveContact: (id: string) => void;
  onRequestCriticalMessagingAuthorization: () => void;
  onRefreshCriticalMessagingAuthorization: () => void;
  onSendTestNotification: () => void;
  criticalMessagingAuthorizationPending?: boolean;
  testNotificationPending?: boolean;
  showNotificationPolicy?: boolean;
}) {
  useAppLocale();
  const s = strings().family;
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [phone, setPhone] = useState('');
  const [isAddingContact, setIsAddingContact] = useState(false);
  const canAddMore = contacts.length < 3;
  const [error, setError] = useState('');
  const firstContact = [...contacts].sort((a, b) => a.priority - b.priority)[0];
  const authorizationByContact = new Map(
    criticalMessaging?.authorizations.map((authorization) => [
      authorization.contactId,
      authorization.status,
    ]) ?? [],
  );
  const authorizationLabel = s.authorizationLabels;
  const latestOperationByContact = new Map<
    string,
    CriticalMessagingPreparation['operations'][number]
  >();
  for (const operation of criticalMessaging?.operations ?? []) {
    const current = latestOperationByContact.get(operation.contactId);
    if (!current || Date.parse(operation.statusUpdatedAt) > Date.parse(current.statusUpdatedAt))
      latestOperationByContact.set(operation.contactId, operation);
  }

  const handleAddContact = () => {
    if (!canAddMore || !name.trim() || !phone.trim()) {
      setError(s.addErrorRequired);
      return;
    }
    if (
      !isPhone(phone) ||
      contacts.some((contact) => normalizePhone(contact.phone) === normalizePhone(phone))
    ) {
      setError(s.addErrorDuplicateOrInvalid);
      return;
    }
    setError('');

    onAddContact({
      id: createId('contact'),
      name: name.trim(),
      relation: relation.trim() || s.defaultRelation,
      phone: normalizePhone(phone),
      priority: contacts.length + 1,
    });
    setName('');
    setRelation('');
    setPhone('');
    setIsAddingContact(false);
  };

  const cancelAddingContact = () => {
    setName('');
    setRelation('');
    setPhone('');
    setError('');
    setIsAddingContact(false);
  };

  return (
    <>
      <Section title={s.listTitle}>
        {contacts.length === 0 && (
          <Text style={styles.emptyListText}>{s.emptyList}</Text>
        )}
        {contacts.map((contact) => (
          <View style={styles.contactRow} key={contact.id}>
            <View style={styles.flexItem}>
              <Text style={styles.rowTitle}>{contact.name}</Text>
              <Text style={styles.rowMeta}>
                {contact.relation} · {contact.phone}
              </Text>
            </View>
            <Text style={styles.priority}>{s.priorityLabel(contact.priority)}</Text>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => onRemoveContact(contact.id)}
              style={styles.removeButton}
            >
              <Text style={styles.removeButtonText}>{s.removeButton}</Text>
            </TouchableOpacity>
          </View>
        ))}
        {canAddMore && !isAddingContact && (
          <TouchableOpacity
            accessibilityRole="button"
            activeOpacity={0.8}
            onPress={() => {
              setError('');
              setIsAddingContact(true);
            }}
            style={styles.secondaryOutlineButton}
          >
            <Text style={styles.secondaryOutlineButtonText}>{s.addButton}</Text>
          </TouchableOpacity>
        )}
      </Section>

      {isAddingContact && (
        <Section title={s.addSectionTitle}>
          {!!error && (
            <Text accessibilityRole="alert" style={styles.errorText}>
              {error}
            </Text>
          )}
          <TextInput
            accessibilityLabel={s.nameLabel}
            autoFocus
            maxLength={20}
            onChangeText={setName}
            placeholder={s.namePlaceholder}
            placeholderTextColor="#9A9387"
            style={styles.input}
            value={name}
          />
          <TextInput
            accessibilityLabel={s.relationLabel}
            maxLength={12}
            onChangeText={setRelation}
            placeholder={s.relationPlaceholder}
            placeholderTextColor="#9A9387"
            style={styles.input}
            value={relation}
          />
          <TextInput
            accessibilityLabel={s.phoneLabel}
            keyboardType="phone-pad"
            maxLength={24}
            onChangeText={setPhone}
            placeholder={s.phonePlaceholder}
            placeholderTextColor="#9A9387"
            style={styles.input}
            value={phone}
          />
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleAddContact}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonText}>{s.saveContactButton}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            activeOpacity={0.8}
            onPress={cancelAddingContact}
            style={styles.formCancelLink}
          >
            <Text style={styles.formCancelLinkText}>{s.cancel}</Text>
          </TouchableOpacity>
        </Section>
      )}

      <Section title={s.criticalSectionTitle}>
        <Text style={styles.settingHelpText}>
          {criticalMessaging?.buildConfigured
            ? s.criticalHelpEnabled
            : s.criticalHelpDisabled}
        </Text>
        {contacts.map((contact) => {
          const status = authorizationByContact.get(contact.id) ?? 'unknown';
          const operation = latestOperationByContact.get(contact.id);
          const authorization = criticalMessaging?.buildConfigured
            ? authorizationLabel[status]
            : s.waitingBuildConfig;
          return (
            <InfoLine
              key={`critical-${contact.id}`}
              label={contact.name}
              value={`${authorization} · ${latestOperationLabel(operation)}`}
            />
          );
        })}
        {criticalMessaging?.buildConfigured && contacts.length > 0 && (
          <>
            <TouchableOpacity
              accessibilityRole="button"
              activeOpacity={0.8}
              disabled={criticalMessagingAuthorizationPending}
              onPress={onRequestCriticalMessagingAuthorization}
              style={[
                styles.primaryButton,
                criticalMessagingAuthorizationPending && styles.secondaryButtonDisabled,
              ]}
            >
              <Text style={styles.primaryButtonText}>
                {criticalMessagingAuthorizationPending ? s.requestAuthBusy : s.requestAuthButton}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              activeOpacity={0.8}
              disabled={criticalMessagingAuthorizationPending}
              onPress={onRefreshCriticalMessagingAuthorization}
              style={[
                styles.secondaryOutlineButton,
                criticalMessagingAuthorizationPending && styles.secondaryButtonDisabled,
              ]}
            >
              <Text style={styles.secondaryOutlineButtonText}>{s.refreshAuthButton}</Text>
            </TouchableOpacity>
          </>
        )}
        <Text style={styles.shortcutFootnote}>
          {s.policyFootnote(
            criticalMessaging?.policy.validityMinutes ?? 30,
            criticalMessaging?.policy.maximumAttempts ?? 3,
          )}
        </Text>
      </Section>

      <Section title={s.shortcutSectionTitle}>
        <Text style={styles.settingHelpText}>
          {s.shortcutHelp}
        </Text>

        <Text style={styles.shortcutInstallText}>
          {s.shortcutDetail}
        </Text>

        <TouchableOpacity
          accessibilityRole="button"
          activeOpacity={0.8}
          onPress={onInstallShortcut}
          style={styles.secondaryOutlineButton}
        >
          <Text style={styles.secondaryOutlineButtonText}>{s.installShortcutButton}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          activeOpacity={0.8}
          disabled={!firstContact || testNotificationPending}
          onPress={onSendTestNotification}
          style={[
            styles.primaryButton,
            (!firstContact || testNotificationPending) && styles.secondaryButtonDisabled,
          ]}
        >
          <Text style={styles.primaryButtonText}>
            {testNotificationPending ? s.openingShortcutButton : firstContact ? s.sendTestButton : s.addFamilyFirstButton}
          </Text>
        </TouchableOpacity>
        <Text style={styles.shortcutFootnote}>
          {s.shortcutFootnote}
        </Text>
      </Section>

      {showNotificationPolicy && (
        <Section title={s.policySectionTitle}>
          <InfoLine label={s.policyRow1Label} value={s.policyRow1Value} />
          <InfoLine label={s.policyRow2Label} value={s.policyRow2Value} />
          <InfoLine label={s.policyRow3Label} value={s.policyRow3Value} />
        </Section>
      )}
    </>
  );
}
