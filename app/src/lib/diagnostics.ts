import { File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'
import { getPlatform } from '@shared/platform'
import { supportAvailable } from '@shared/support'
import { currentRelease } from '@/lib/appUpdate'
import { t } from '@shared/i18n'

/** The log file only exists on Android (plugins/withCrashLog.js), so the card is hidden elsewhere. */
export const diagnosticsAvailable = () => Platform.OS === 'android' && supportAvailable()

/** Written natively at every start (plugins/withCrashLog.js): the Android log up to and including the last run. */
const logFile = () => new File(Paths.document, 'previous-log.txt')

/** Sends the Android log of the last run to the server of the support chat, where it ends up in the server log. */
export async function sendDiagnostics() {
  const file = logFile()
  if (!file.exists) throw new Error(t('Kein Protokoll vorhanden'))
  const c = Platform.constants as { Manufacturer?: string; Model?: string; Release?: string }
  const device = `${c.Manufacturer} ${c.Model}, Android ${c.Release}, Burrow Cinema ${currentRelease ?? 'dev'}`
  const res = await fetch(`${getPlatform().supportServer}/api/diagnostics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device, log: file.textSync() }),
  })
  if (!res.ok) throw new Error(t`Fehler ${res.status}`)
}
