import { router, useSegments } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { Pause, Play, X } from 'lucide-react-native'
import { ActivityIndicator, Platform, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { chapterAt } from '@shared/audiobooks'
import type { Listener, ListenState } from '@shared/listen'
import { colors } from '@shared/theme'
import { TAB_BAR, useUpdateBannerSpace } from '@/components/UpdateBanner'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useCastPlayback } from '@/lib/castPlayback'
import { haptic } from '@/lib/haptics'
import { useListen } from '@/lib/listen'
import { isTV } from '@/lib/tv'
import { cn } from '@/lib/utils'
import { Cover } from './parts'
import { t } from '@shared/i18n'

const HEIGHT = 66
/** Height of the cast controls (CastMiniBar), which sit below the mini player when both show. */
const CAST_BAR = 74

const hiddenOn = (segments: string[]) => segments[0] === 'player' || (segments[0] === 'audiobooks' && segments[1] === 'player')

/** From iOS 26 the tab bar holds the mini player itself (UITabBarController.bottomAccessory), as in Apple Music. */
const IN_TAB_BAR = Platform.OS === 'ios' && !isTV && Number.parseInt(Platform.Version, 10) >= 26
/** Height of the system's accessory with its distance to the tab bar. */
const ACCESSORY = 56

/** Room the tabs leave at their end, so the mini player covers nothing. The accessory counts to the safe area: lists with automatic insets end above it. */
export function useMiniPlayerSpace() {
  const { state } = useListen()
  return state.book && !IN_TAB_BAR ? HEIGHT + 8 : 0
}

/** Whether a book sits in the tab bar. */
export function useTabBarAccessory() {
  const { state } = useListen()
  return IN_TAB_BAR && !!state.book
}

/** Room other bars above the tab bar leave for the accessory. */
export const useAccessorySpace = () => (useTabBarAccessory() ? ACCESSORY : 0)

const openPlayer = () => {
  haptic.tap()
  router.push('/audiobooks/player')
}

type Book = NonNullable<ListenState['book']>

/** Title with the chapter, or what went wrong. On glass the second line is brighter, as anything can lie behind it. */
function Titles({ book, state, glass }: { book: Book; state: ListenState; glass?: boolean }) {
  const chapter = book.chapters[chapterAt(book.chapters, state.position)]
  return (
    <View className="min-w-0 flex-1">
      <Text className={glass ? 'text-sm font-medium' : 'font-medium'} numberOfLines={1}>
        {book.title}
      </Text>
      <Text className={cn('text-xs', state.error ? 'text-destructive' : glass ? 'text-foreground/80' : 'text-muted-foreground')} numberOfLines={1}>
        {state.error || (chapter?.title ?? book.author ?? '')}
      </Text>
    </View>
  )
}

function PlayButton({ listener, state }: { listener: Listener; state: ListenState }) {
  if (state.phase === 'loading') {
    return (
      <View className="size-11 items-center justify-center">
        <ActivityIndicator color={colors.foreground} />
      </View>
    )
  }
  if (state.phase !== 'ready') return null
  return (
    <Button
      variant="ghost"
      size="icon"
      icon={state.playing ? Pause : Play}
      accessibilityLabel={state.playing ? t('Pause') : t('Abspielen')}
      onPress={listener.toggle}
    />
  )
}

function CloseButton({ listener }: { listener: Listener }) {
  return <Button variant="ghost" size="icon" icon={X} accessibilityLabel={t('Hörbuch schließen')} onPress={() => void listener.stop()} />
}

/**
 * The mini player inside NativeTabs.BottomAccessory. The system draws the glass and the shape and moves it into the tab
 * bar when that shrinks while scrolling ('inline', less room: no closing there). It renders once per placement, so it
 * keeps no state of its own.
 */
export function MiniPlayerAccessory() {
  const { listener, state } = useListen()
  const inline = NativeTabs.BottomAccessory.usePlacement() === 'inline'
  const { book } = state
  if (!listener || !book) return null
  return (
    // Side by side, not nested: VoiceOver reaches no button inside another one.
    <View className="flex-1 flex-row items-center pr-1">
      <Pressable
        testID={inline ? 'mini-player-inline' : 'mini-player-tab-bar'}
        accessibilityRole="button"
        accessibilityLabel={t`${book.title}, Player öffnen`}
        onPress={openPlayer}
        className="h-full min-w-0 flex-1 flex-row items-center gap-2.5 pl-3 active:opacity-70"
      >
        <Cover src={book.cover} title={book.title} className="h-8 w-8 rounded-md" />
        <Titles book={book} state={state} glass />
      </Pressable>
      <PlayButton listener={listener} state={state} />
      {!inline && <CloseButton listener={listener} />}
    </View>
  )
}

/** The book that plays, small above the tab bar across the app; tapping opens the full player. */
export function MiniPlayer() {
  const { listener, state } = useListen()
  const segments = useSegments() as string[]
  const insets = useSafeAreaInsets()
  const updateBanner = useUpdateBannerSpace()
  const cast = useCastPlayback()
  const onTabs = segments[0] === '(tabs)'
  if (!listener || !state.book || hiddenOn(segments) || (onTabs && IN_TAB_BAR)) return null

  const { book } = state
  const castBar = cast?.current ? CAST_BAR : 0
  const bottom = (onTabs ? TAB_BAR : 0) + insets.bottom + updateBanner + castBar + 8

  return (
    <View className="absolute inset-x-3" style={{ bottom }}>
      <Pressable
        testID="mini-player"
        accessibilityRole="button"
        accessibilityLabel={t`${book.title}, Player öffnen`}
        onPress={openPlayer}
        className="overflow-hidden rounded-2xl border border-border bg-card active:opacity-90"
        style={{ elevation: 8, height: HEIGHT }}
      >
        <View className="flex-1 flex-row items-center gap-3 p-2 pr-1">
          <Cover src={book.cover} title={book.title} className="h-12 w-12 rounded-md" />
          <Titles book={book} state={state} />
          <PlayButton listener={listener} state={state} />
          <CloseButton listener={listener} />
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
