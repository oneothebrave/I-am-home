import { NativeModules, Platform } from 'react-native';
import { strings } from '../i18n';

// This changes file attributes, so it must not use the read-only timeout helper.
// A missing/older native binary must never silently bypass the iOS protection gate.
export type StorageAccess = {
  operation: 'read' | 'write' | 'remove' | 'deletion';
  phase: 'before' | 'after' | 'failed';
  value: string | null;
};

export async function protectLocalStorage(access: StorageAccess): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const s = strings().native;
  const native = NativeModules.GuardianNative;
  if (typeof native?.checkLocalStorage !== 'function') {
    throw new Error(s.storageMissingModule);
  }
  try {
    if ((await native.checkLocalStorage(access)) !== 'checked-v2') throw new Error();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'STORAGE_INTEGRITY_ERROR') {
      throw new Error(s.storageIntegrityError);
    }
    // Do not expose native paths, file contents, or a dependency's raw errors.
    throw new Error(s.storageProtectionError);
  }
}
