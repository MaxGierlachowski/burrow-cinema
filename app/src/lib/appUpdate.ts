import { ApkUpdateError, createApkUpdater, type AppRelease } from '@mxgi/app-kit/apk-update'
import { requireOptionalNativeModule } from 'expo'
import { useEffect } from 'react'
import { Alert, Platform } from 'react-native'
import { toast } from 'sonner-native'
import { load, save } from '@shared/storage'
import { t } from '@shared/i18n'
import { isTV } from '@/lib/tv'

/**
 * Updates of the GitHub APKs: the app compares its own release number with the newest release, downloads the APK and
 * hands it to the Android installer (@mxgi/app-kit/apk-update). Here are the names of the files and the texts.
 */
export type { AppRelease }

const SKIPPED_KEY = 'bc.update.skipped'
const MB = 1024 * 1024
/** The APK itself plus room for Android to unpack it while installing. */
const NEEDED_SPACE = 200 * MB

/** Release this APK was built as (set by the workflow), undefined for builds without a release. */
export const currentRelease = process.env.EXPO_PUBLIC_RELEASE || undefined

/** GitHub APKs update themselves; the Google Play version is updated by Play. */
export const selfUpdates = Platform.OS === 'android' && process.env.EXPO_PUBLIC_STORE !== 'play'

const SPLIT_ABIS = ['arm64-v8a', 'armeabi-v7a']
const abi: string = requireOptionalNativeModule<{ abi: string }>('MpvPlayer')?.abi ?? ''

export const apkUpdater = createApkUpdater({
  repository: 'MaxGierlachowski/burrow-cinema',
  current: currentRelease,
  enabled: selfUpdates,
  // Releases carry an APK per ABI (only its own native libraries, much smaller) next to the universal one.
  asset: (tag) => `burrow-cinema-${tag}${SPLIT_ABIS.includes(abi) ? `-${abi}` : ''}.apk`,
  neededBytes: NEEDED_SPACE,
})

/** The newest release, or null when this app is already on it. */
export const findUpdate = apkUpdater.find

export function updateError(err: unknown) {
  if (!(err instanceof ApkUpdateError)) return err instanceof Error ? err.message : ''
  if (err.reason === 'no-space') return t`Nur ${Math.round((err.freeBytes ?? 0) / MB)} MB frei, das Update braucht etwa ${NEEDED_SPACE / MB} MB`
  return err.reason === 'cancelled' ? t('Download abgebrochen') : t('Download unvollständig. Ist genug Speicher frei?')
}

/** Downloads the APK, UpdateBanner shows how far it is. Phones install with its button; the remote does not reach it. */
export async function installUpdate(release: AppRelease) {
  const phase = apkUpdater.getProgress()?.phase
  if (phase === 'downloading') return
  if (phase === 'ready') return apkUpdater.proceed()
  await apkUpdater.download(release)
  if (!isTV) return
  if (apkUpdater.getProgress()?.phase === 'ready') await apkUpdater.proceed()
  const progress = apkUpdater.getProgress()
  if (progress?.phase !== 'failed') return
  toast.error(t`Update fehlgeschlagen: ${updateError(progress.error)}`)
  apkUpdater.close()
}

export function askToInstall(release: AppRelease, onLater?: () => void) {
  Alert.alert(t('Update verfügbar'), t`Burrow Cinema ${release.tag} ist da. Jetzt installieren? Deine Anmeldung und Einstellungen bleiben erhalten.`, [
    { text: t('Später'), style: 'cancel', onPress: onLater },
    { text: t('Installieren'), onPress: () => installUpdate(release) },
  ])
}

let checked = false

/** Looks for an update once per start and asks, unless this release was skipped with "Später". */
export function useUpdateCheck(enabled: boolean) {
  useEffect(() => {
    if (!enabled || checked || !apkUpdater.available) return
    checked = true
    // On TVs with little storage the 60 MB of the last update matter.
    apkUpdater.cleanup()
    findUpdate()
      .then((release) => {
        if (release && load(SKIPPED_KEY, '') !== release.tag) askToInstall(release, () => save(SKIPPED_KEY, release.tag))
      })
      .catch(() => undefined) // offline: the settings still have the manual check
  }, [enabled])
}
