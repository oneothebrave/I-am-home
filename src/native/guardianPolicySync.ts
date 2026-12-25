import type { GuardianSchedule } from '../domain/types';
import { strings } from '../i18n';

// Preserve order across quick edits; a failed write remains visible and can be retried.
export function startGuardianPolicySync(native: {
  setMonitoringPolicy: (schedule: GuardianSchedule) => Promise<void>;
}) {
  let queue = Promise.resolve();
  let stopped = false;
  return {
    update(schedule: GuardianSchedule) {
      const snapshot = { ...schedule };
      const result = queue.then(() => {
        if (stopped) throw new Error(strings().native.policySyncStopped);
        return native.setMonitoringPolicy(snapshot);
      });
      queue = result.catch(() => undefined);
      return result;
    },
    flush() { return queue; },
    stop() { stopped = true; },
  };
}
