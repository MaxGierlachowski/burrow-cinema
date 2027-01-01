import { router, useSegments } from 'expo-router'
import { Pause, Play, X } from 'lucide-react-native'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { chapterAt } from '@shared/audiobooks'
import { colors } from '@shared/theme'
import { TAB_BAR, useUpdateBannerSpace } from '@/components/UpdateBanner'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useCastPlayback } from '@/lib/castPlayback'
import { haptic } from '@/lib/haptics'
import { useListen } from '@/lib/listen'
import { Cover } from './parts'
import { t } from '@shared/i18n'

const HEIGHT = 66
/** Height of the cast controls (CastMiniBar), which sit below the mini player when both show. */
const CAST_BAR = 74

const hiddenOn = (segments: string[]) => segments[0] === 'player' || (segments[0] === 'audiobooks' && segments[1] === 'player')

/** Room the tabs leave at their end, so the mini player covers nothing. */
export function useMiniPlayerSpace() {
  const { state } = useListen()
  return state.book ? HEIGHT + 8 : 0
}

/** The book that plays, small above the tab bar across the app; tapping opens the full player. */
export function MiniPlayer() {
  const { listener, state } = useListen()
  const segments = useSegments() as string[]
  const insets = useSafeAreaInsets()
  const updateBanner = useUpdateBannerSpace()
  const cast = useCastPlayback()
  if (!listener || !state.book || hiddenOn(segments)) return null

  const { book } = state
  const chapter = book.chapters[chapterAt(book.chapters, state.position)]
  const castBar = cast?.current ? CAST_BAR : 0
  const bottom = (segments[0] === '(tabs)' ? TAB_BAR : 0) + insets.bottom + updateBanner + castBar + 8
  const error = !!state.error

  return (
    <View className="absolute inset-x-3" style={{ bottom }}>
      <Pressable
        testID="mini-player"
        accessibilityRole="button"
        accessibilityLabel={t`${book.title}, Player öffnen`}
        onPress={() => {
          haptic.tap()
          router.push('/audiobooks/player')
        }}
        className="overflow-hidden rounded-2xl border border-border bg-card active:opacity-90"
        style={{ elevation: 8, height: HEIGHT }}
      >
        <View className="flex-1 flex-row items-center gap-3 p-2 pr-1">
          <Cover src={book.cover} title={book.title} className="h-12 w-12 rounded-md" />
          <View className="min-w-0 flex-1">
            <Text className="font-medium" numberOfLines={1}>
              {book.title}
            </Text>
            <Text className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} numberOfLines={1}>
              {error ? state.error : (chapter?.title ?? book.author ?? '')}
            </Text>
          </View>
          {state.phase === 'loading' ? (
            <View className="size-11 items-center justify-center">
              <ActivityIndicator color={colors.foreground} />
            </View>
          ) : (
            state.phase === 'ready' && (
              <Button
                variant="ghost"
                size="icon"
                icon={state.playing ? Pause : Play}
                accessibilityLabel={state.playing ? t('Pause') : t('Abspielen')}
                onPress={listener.toggle}
              />
            )
          )}
          <Button variant="ghost" size="icon" icon={X} accessibilityLabel={t('Hörbuch schließen')} onPress={() => void listener.stop()} />
        </View>
        <View className="h-0.5 bg-muted">
          <View
            className="h-full bg-primary"
            style={{ width: `${book.duration > 0 ? Math.min(1, state.position / book.duration) * 100 : 0}%` }}
          />
        </View>
      </Pressable>
    </View>
  )
}
