import { strings } from '../i18n';
import type { GuardianStatus } from './types';

export function getStatusTone(status: GuardianStatus) {
  const labels = strings().tones;
  const tones = {
    unknown: { label: labels.unknown, background: '#EEF0F2', foreground: '#454B50', accent: '#758087' },
    safe: { label: labels.safe, background: '#E8F5EF', foreground: '#17684A', accent: '#2E8B68' },
    attention: { label: labels.attention, background: '#FFF4D8', foreground: '#7A4B00', accent: '#D68A00' },
    emergency: { label: labels.emergency, background: '#FFE8E4', foreground: '#8B1D12', accent: '#D94B3D' },
  };
  return tones[status];
}
