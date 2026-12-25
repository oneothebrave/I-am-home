import { Linking } from 'react-native';
import { strings } from '../i18n';

export const SHORTCUT_NOTIFICATION_NAME = '到家了么短信通知 V3';
export const SHORTCUT_NOTIFICATION_INSTALL_URL =
  'https://www.icloud.com/shortcuts/f8e16cab9ea34fffb16cb514108ada44';

export interface ShortcutNotificationInput {
  phone: string;
  message: string;
}

export function buildShortcutNotificationUrl({
  phone,
  message,
}: ShortcutNotificationInput): string {
  const s = strings().native.shortcut;
  const recipient = phone.trim();
  const text = message.trim();
  if (!recipient) throw new Error(s.emptyPhone);
  if (!text) throw new Error(s.emptyMessage);
  const payload = JSON.stringify({ phone: recipient, message: text });

  return `shortcuts://run-shortcut?name=${encodeURIComponent(
    SHORTCUT_NOTIFICATION_NAME,
  )}&input=text&text=${encodeURIComponent(payload)}`;
}

export function composeShortcutTestMessage(contactName: string): string {
  const s = strings().native.shortcut;
  const trimmed = contactName.trim();
  const greeting = trimmed ? `${trimmed}${s.greetingComma}` : '';
  return s.testMessage(greeting);
}

export async function openShortcutInstaller(): Promise<void> {
  await Linking.openURL(SHORTCUT_NOTIFICATION_INSTALL_URL);
}

export async function sendShortcutNotification(input: ShortcutNotificationInput): Promise<void> {
  await Linking.openURL(buildShortcutNotificationUrl(input));
}
