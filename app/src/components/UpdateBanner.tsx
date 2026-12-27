import { useUpdateProgress } from '@mxgi/app-kit/native'
import { useSegments } from 'expo-router'
import { X } from 'lucide-react-native'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '@shared/i18n'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { apkUpdater, updateError } from '@/lib/appUpdate'
import { storeUpdater } from '@/lib/storeUpdate'
import { isTV } from '@/lib/tv'

/** A copy updates either itself or through its store. */
const updater = apkUpdater.available ? apkUpdater : storeUpdater

/** Height of the Material bottom navigation (NativeTabs) above the system inset. */
export const TAB_BAR = 80
const HEIGHT = 64

/** Room to leave for the banner, so it covers neither the end of a tab nor the cast controls. */
export const useUpdateBannerSpace = () => (useUpdateProgress(updater) && !isTV ? HEIGHT + 8 : 0)

/**
 * An accepted update from its download to the installation, across the app like the cast controls. Android only: iOS
 * reports no progress (docs/in-app-updates.md). On TV it only shows the download, then the installer opens by itself.
 */
export function UpdateBanner() {
  const segments = useSegments()
  const insets = useSafeAreaInsets()
  const progress = useUpdateProgress(updater)
  if (!progress || segments[0] === 'player') return null

  const { phase, percent, error } = progress
  if (isTV && phase !== 'downloading') return null
  const failed = phase === 'failed'
  const title = {
    downloading: t('Update wird geladen'),
    ready: t('Update bereit'),
    installing: t('Update wird installiert'),
    failed: t('Update fehlgeschlagen'),
  }[phase]
  const detail = failed ? updateError(error) : ''
  const place = isTV ? 'absolute right-12 w-96' : 'absolute inset-x-3'
  const bottom = (segments[0] === '(tabs)' && !isTV ? TAB_BAR : 0) + insets.bottom + (isTV ? 32 : 8)

  return (
    <View className={`${place} flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4`} style={{ bottom, height: HEIGHT, elevation: 8 }}>
      <View className="min-w-0 flex-1 gap-2">
        <View className="flex-row justify-between gap-2">
          <Text accessibilityLiveRegion="polite" className="flex-1 font-medium" numberOfLines={1}>
            {title}
          </Text>
          {phase === 'downloading' && percent !== null && <Text className="text-muted-foreground">{percent} %</Text>}
        </View>
        {phase === 'downloading' && (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={title}
            accessibilityValue={{ min: 0, max: 100, now: percent ?? 0 }}
            className="h-1 overflow-hidden rounded-full bg-muted"
          >
            <View className="h-full bg-primary" style={{ width: `${percent ?? 0}%` }} />
          </View>
        )}
        {!!detail && (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {detail}
          </Text>
        )}
      </View>
      {(phase === 'ready' || failed) && (
        <Button size="sm" onPress={() => void updater.proceed()}>
          {failed ? t('Erneut versuchen') : t('Installieren')}
        </Button>
      )}
      {failed && <Button size="icon-sm" variant="ghost" icon={X} accessibilityLabel={t('Schließen')} onPress={updater.close} />}
    </View>
  )
}
