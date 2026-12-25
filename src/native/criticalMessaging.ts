import { isRecord, isTimestamp } from '../domain/validation';
import { strings } from '../i18n';

export type CriticalMessagingRecipient = {
  id: string;
  name: string;
  phoneNumber: string;
  priority: number;
};

export type CriticalMessageOperation = {
  id: string;
  eventId: string;
  contactId: string;
  contactName: string;
  phoneNumber: string;
  messageText: string;
  createdAt: string;
  status:
    | 'prepared'
    | 'sending'
    | 'retryScheduled'
    | 'accepted'
    | 'failed'
    | 'restricted'
    | 'expired'
    | 'cancelled';
  statusUpdatedAt: string;
  authorizationStatus: 'unknown' | 'approved' | 'denied' | 'unavailable';
  attemptCount: number;
  lastAttemptAt?: string;
  nextAttemptAt?: string;
  expiresAt: string;
  cooldownUntil?: string;
  acceptedAt?: string;
  sentAt?: string;
  resolvedAt?: string;
  lastErrorCode?: string;
  lastError?: string;
  shortcutAttemptPending: boolean;
  isTest?: boolean;
  shortcutAttemptedAt?: string;
  shortcutOpenSucceeded?: boolean;
  shortcutAttemptError?: string;
  detectionContext?: 'restoration' | 'background' | 'foreground';
};

export type CriticalMessagingAuthorization = {
  contactId: string;
  phoneNumber: string;
  status: 'unknown' | 'approved' | 'denied' | 'unavailable';
  checkedAt: string;
};

export type CriticalMessagingPolicy = {
  validityMinutes: number;
  maximumAttempts: number;
  retryDelaysSeconds: number[];
  cooldownMinutes: number;
};

export type CriticalMessagingReadiness =
  | 'testMode'
  | 'ready'
  | 'noRecipients'
  | 'apiUnavailable'
  | 'buildNotConfigured'
  | 'authorizationRequired'
  | 'authorizationDenied'
  | 'unavailable';

export type CriticalMessagingPreparation = {
  apiAvailable: boolean;
  buildConfigured: boolean;
  automaticSendingEnabled: boolean;
  requiresBackgroundExecution: boolean;
  readiness: CriticalMessagingReadiness;
  recipients: CriticalMessagingRecipient[];
  authorizations: CriticalMessagingAuthorization[];
  policy: CriticalMessagingPolicy;
  operations: CriticalMessageOperation[];
};

function requiredText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseCriticalMessagingPreparation(
  value: unknown,
): CriticalMessagingPreparation {
  if (
    !isRecord(value) ||
    typeof value.apiAvailable !== 'boolean' ||
    typeof value.buildConfigured !== 'boolean' ||
    typeof value.automaticSendingEnabled !== 'boolean' ||
    typeof value.requiresBackgroundExecution !== 'boolean' ||
    ![
      'testMode',
      'ready',
      'noRecipients',
      'apiUnavailable',
      'buildNotConfigured',
      'authorizationRequired',
      'authorizationDenied',
      'unavailable',
    ].includes(String(value.readiness)) ||
    !Array.isArray(value.recipients) ||
    !Array.isArray(value.authorizations) ||
    !isRecord(value.policy) ||
    !Array.isArray(value.operations)
  )
    throw new Error(strings().native.criticalMessaging.invalidPreparation);

  const recipients = value.recipients.map((recipient) => {
    if (
      !isRecord(recipient) ||
      !requiredText(recipient.id) ||
      !requiredText(recipient.name) ||
      !requiredText(recipient.phoneNumber) ||
      typeof recipient.priority !== 'number' ||
      !Number.isInteger(recipient.priority)
    )
      throw new Error(strings().native.criticalMessaging.invalidRecipient);
    return recipient as CriticalMessagingRecipient;
  });

  const authorizations = value.authorizations.map((authorization) => {
    if (
      !isRecord(authorization) ||
      !requiredText(authorization.contactId) ||
      !requiredText(authorization.phoneNumber) ||
      !['unknown', 'approved', 'denied', 'unavailable'].includes(
        String(authorization.status),
      ) ||
      !isTimestamp(authorization.checkedAt)
    )
      throw new Error(strings().native.criticalMessaging.invalidAuthorization);
    return authorization as CriticalMessagingAuthorization;
  });

  const policy = value.policy;
  if (
    typeof policy.validityMinutes !== 'number' ||
    !Number.isInteger(policy.validityMinutes) ||
    typeof policy.maximumAttempts !== 'number' ||
    !Number.isInteger(policy.maximumAttempts) ||
    !Array.isArray(policy.retryDelaysSeconds) ||
    !policy.retryDelaysSeconds.every(
      (delay) => typeof delay === 'number' && Number.isInteger(delay),
    ) ||
    typeof policy.cooldownMinutes !== 'number' ||
    !Number.isInteger(policy.cooldownMinutes)
  )
    throw new Error(strings().native.criticalMessaging.invalidPolicy);

  const operations = value.operations.map((operation) => {
    if (
      !isRecord(operation) ||
      !requiredText(operation.id) ||
      !requiredText(operation.eventId) ||
      !requiredText(operation.contactId) ||
      !requiredText(operation.contactName) ||
      !requiredText(operation.phoneNumber) ||
      !requiredText(operation.messageText) ||
      !isTimestamp(operation.createdAt) ||
      ![
        'prepared',
        'sending',
        'retryScheduled',
        'accepted',
        'failed',
        'restricted',
        'expired',
        'cancelled',
      ].includes(String(operation.status)) ||
      !isTimestamp(operation.statusUpdatedAt) ||
      !['unknown', 'approved', 'denied', 'unavailable'].includes(
        String(operation.authorizationStatus),
      ) ||
      typeof operation.attemptCount !== 'number' ||
      !Number.isInteger(operation.attemptCount) ||
      !isTimestamp(operation.expiresAt) ||
      typeof operation.shortcutAttemptPending !== 'boolean' ||
      (operation.isTest !== undefined && typeof operation.isTest !== 'boolean') ||
      (operation.lastAttemptAt !== undefined && !isTimestamp(operation.lastAttemptAt)) ||
      (operation.nextAttemptAt !== undefined && !isTimestamp(operation.nextAttemptAt)) ||
      (operation.cooldownUntil !== undefined && !isTimestamp(operation.cooldownUntil)) ||
      (operation.acceptedAt !== undefined && !isTimestamp(operation.acceptedAt)) ||
      (operation.sentAt !== undefined && !isTimestamp(operation.sentAt)) ||
      (operation.resolvedAt !== undefined && !isTimestamp(operation.resolvedAt)) ||
      (operation.lastErrorCode !== undefined && typeof operation.lastErrorCode !== 'string') ||
      (operation.lastError !== undefined && typeof operation.lastError !== 'string') ||
      (operation.shortcutAttemptedAt !== undefined &&
        !isTimestamp(operation.shortcutAttemptedAt)) ||
      (operation.shortcutOpenSucceeded !== undefined &&
        typeof operation.shortcutOpenSucceeded !== 'boolean') ||
      (operation.shortcutAttemptError !== undefined &&
        typeof operation.shortcutAttemptError !== 'string') ||
      (operation.detectionContext !== undefined &&
        !['restoration', 'background', 'foreground'].includes(String(operation.detectionContext)))
    )
      throw new Error(strings().native.criticalMessaging.invalidOperation);
    return operation as CriticalMessageOperation;
  });

  return {
    apiAvailable: value.apiAvailable,
    buildConfigured: value.buildConfigured,
    automaticSendingEnabled: value.automaticSendingEnabled,
    requiresBackgroundExecution: value.requiresBackgroundExecution,
    readiness: value.readiness as CriticalMessagingReadiness,
    recipients,
    authorizations,
    policy: policy as CriticalMessagingPolicy,
    operations,
  };
}

const operationStatusRank: Record<CriticalMessageOperation['status'], number> = {
  accepted: 7,
  sending: 6,
  retryScheduled: 5,
  failed: 4,
  prepared: 3,
  restricted: 2,
  expired: 1,
  cancelled: 0,
};

export function selectLatestEventCriticalMessageOperations(
  preparation: CriticalMessagingPreparation | undefined,
): CriticalMessageOperation[] {
  const operations = preparation?.operations ?? [];
  if (operations.length === 0) return [];
  let latestEventId = operations[operations.length - 1].eventId;
  let latestCreatedAt = Date.parse(operations[operations.length - 1].createdAt);
  for (let index = 0; index < operations.length; index++) {
    const createdAt = Date.parse(operations[index].createdAt);
    if (
      Number.isFinite(createdAt) &&
      (!Number.isFinite(latestCreatedAt) || createdAt >= latestCreatedAt)
    ) {
      latestCreatedAt = createdAt;
      latestEventId = operations[index].eventId;
    }
  }
  const priorityByContact = new Map(
    (preparation?.recipients ?? []).map((recipient) => [recipient.id, recipient.priority]),
  );
  return operations
    .map((operation, index) => ({ operation, index }))
    .filter(({ operation }) => operation.eventId === latestEventId)
    .sort((left, right) => {
      const rankDiff =
        (operationStatusRank[right.operation.status] ?? -1) -
        (operationStatusRank[left.operation.status] ?? -1);
      if (rankDiff !== 0) return rankDiff;
      const attemptDiff = right.operation.attemptCount - left.operation.attemptCount;
      if (attemptDiff !== 0) return attemptDiff;
      const leftPriority = priorityByContact.get(left.operation.contactId) ?? Number.MAX_SAFE_INTEGER;
      const rightPriority = priorityByContact.get(right.operation.contactId) ?? Number.MAX_SAFE_INTEGER;
      if (leftPriority !== rightPriority) return leftPriority - rightPriority;
      return left.index - right.index;
    })
    .map(({ operation }) => operation);
}

export function selectPrimaryCriticalMessageOperation(
  preparation: CriticalMessagingPreparation | undefined,
): CriticalMessageOperation | undefined {
  return selectLatestEventCriticalMessageOperations(preparation)[0];
}
