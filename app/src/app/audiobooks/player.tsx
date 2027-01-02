import { router } from 'expo-router'
import { ChevronDown, ListOrdered, Moon, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, X } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { chapterAt, seekRange } from '@shared/audiobooks'
import { RATES, SLEEP_MINUTES, type ListenState } from '@shared/listen'
import { colors } from '@shared/theme'
import { ChapterList } from '@/components/audiobooks/ChapterList'
import { PLAYER_IS_SHEET } from '@/components/audiobooks/MiniPlayer'
import { Cover } from '@/components/audiobooks/parts'
import { Segmented } from '@/components/media/Segmented'
import { SeekBar } from '@/components/player/SeekBar'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useListen } from '@/lib/listen'
import { cn } from '@/lib/utils'
import { t } from '@shared/i18n'

/** Sheets lie above the screen they cover and are a step lighter, like Apple's. */
const SURFACE = PLAYER_IS_SHEET ? 'bg-card' : 'bg-background'
const MAX_COVER = 320

const close = () => (router.canGoBack() ? router.back() : router.replace('/audiobooks'))

function sleepLabel(sleep: ListenState['sleep'], now: number) {
  if (!sleep) return t('Schlaf-Timer')
  if (sleep.kind === 'chapter') return t('Kapitelende')
  return t`${Math.min(sleep.minutes, Math.max(1, Math.ceil((sleep.endsAt - now) / 60_000)))} Min.`
}

/** The clock for the sleep timer's minutes left, ticking while one runs. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

/** Full height list of the chapters, scrolled to the current one. */
function ChapterSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { listener, state } = useListen()
  const insets = useSafeAreaInsets()
  if (!state.book) return null
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle={PLAYER_IS_SHEET ? 'pageSheet' : undefined}
      allowSwipeDismissal={PLAYER_IS_SHEET}
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View className={cn('flex-1', SURFACE)} style={{ paddingTop: PLAYER_IS_SHEET ? 8 : insets.top }}>
        <View className="flex-row items-center justify-between px-4 py-2">
          <Text accessibilityRole="header" className="text-lg font-semibold">
            {t`Kapitel (${state.book.chapters.length})`}
          </Text>
          <Button variant="ghost" size="icon" icon={X} accessibilityLabel={t('Schließen')} onPress={onClose} />
        </View>
        <ChapterList
          chapters={state.book.chapters}
          position={state.position}
          scrollToCurrent
          onPress={(index) => {
            listener?.jumpToChapter(index)
            if (!state.playing) void listener?.play()
            onClose()
          }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: insets.bottom + 24 }}
        />
      </View>
    </Modal>
  )
}

function Choices<T>({ options, value, label, onPick }: { options: T[]; value: T; label: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <View className="gap-1">
      {options.map((option) => (
        <Pressable
          key={label(option)}
          accessibilityRole="radio"
          accessibilityState={{ checked: option === value }}
          onPress={() => onPick(option)}
          className={cn('rounded-xl px-4 py-3 active:bg-accent', option === value && 'bg-primary/10')}
        >
          <Text className={option === value ? 'font-semibold text-primary' : undefined}>{label(option)}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** Closes the player and names the author: on iPhone with the grabber of a sheet, which also swipes down, else an arrow. */
function Header({ author }: { author?: string }) {
  const name = (
    <Text className="shrink text-center text-sm font-medium text-muted-foreground" numberOfLines={1}>
      {author ?? ''}
    </Text>
  )
  if (PLAYER_IS_SHEET) {
    return (
      <View className="items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Player verkleinern')}
          onPress={close}
          hitSlop={{ bottom: 12 }}
          className="h-8 w-24 items-center pt-2 active:opacity-60"
        >
          <View className="h-1 w-10 rounded-full bg-muted-foreground/40" />
        </Pressable>
        {name}
      </View>
    )
  }
  return (
    <View className="flex-row items-center justify-between">
      <Button
        variant="ghost"
        size="icon"
        icon={ChevronDown}
        accessibilityLabel={t('Player verkleinern')}
        onPress={close}
        className="-ml-2"
      />
      {name}
      <View className="size-11" />
    </View>
  )
}

/** The audiobook that plays, full screen: chapters, seeking, speed and sleep timer. */
export default function AudiobookPlayer() {
  const { listener, state } = useListen()
  const insets = useSafeAreaInsets()
  // The largest square that fits: short screens leave less room above the controls.
  const [coverSize, setCoverSize] = useState(0)
  const [wholeBook, setWholeBook] = useState(false)
  const [sheet, setSheet] = useState<'chapters' | 'rate' | 'sleep' | null>(null)
  const book = state.book
  const now = useNow(state.sleep?.kind === 'minutes')

  if (!listener || !book) {
    return (
      <View className={cn('flex-1 items-center justify-center gap-4', SURFACE)}>
        <Text className="text-muted-foreground">{t('Gerade läuft kein Hörbuch.')}</Text>
        <Button variant="secondary" onPress={close}>
          {t('Zurück')}
        </Button>
      </View>
    )
  }

  const index = chapterAt(book.chapters, state.position)
  const chapter = book.chapters[index]
  const range = seekRange(book.chapters, state.position, book.duration, wholeBook)
  const inRange = state.position - range.start
  const length = range.end - range.start

  return (
    <View className={cn('flex-1 px-6', SURFACE)} style={{ paddingTop: PLAYER_IS_SHEET ? 0 : insets.top + 4, paddingBottom: insets.bottom + 16 }}>
      <Header author={book.author} />

      <View
        className="my-4 flex-1 items-center justify-center"
        onLayout={({ nativeEvent: { layout } }) => setCoverSize(Math.min(MAX_COVER, layout.width, layout.height))}
      >
        {coverSize > 0 && (
          <View style={{ width: coverSize }}>
            <Cover src={book.cover} title={book.title} className="rounded-2xl" />
          </View>
        )}
      </View>

      <View className="gap-1">
        <Text className="text-xl font-bold" numberOfLines={2}>
          {book.title}
        </Text>
        {chapter && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t`Aktuelles Kapitel: ${chapter.title}. Kapitel anzeigen`}
            onPress={() => setSheet('chapters')}
            className="flex-row items-center gap-2 active:opacity-70"
          >
            <Text testID="player-chapter" className="flex-1 text-primary" numberOfLines={1}>
              {t`Kapitel ${index + 1}: ${chapter.title}`}
            </Text>
          </Pressable>
        )}
        {!!state.error && (
          <Text accessibilityLiveRegion="assertive" className="text-sm text-destructive">
            {state.error}
          </Text>
        )}
      </View>

      <View className="mt-4 gap-2">
        <SeekBar
          position={inRange}
          duration={length}
          chapters={[]}
          step={30}
          onSeek={(seconds) => listener.seekTo(range.start + seconds)}
        />
        {book.chapters.length > 0 && (
          <Segmented
            value={wholeBook ? 'book' : 'chapter'}
            onChange={(v) => setWholeBook(v === 'book')}
            options={[
              { value: 'chapter', label: t('Kapitel') },
              { value: 'book', label: t('Ganzes Buch') },
            ]}
            className="h-9"
          />
        )}
      </View>

      <View className="mt-4 flex-row items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          icon={SkipBack}
          accessibilityLabel={t('Vorheriges Kapitel')}
          onPress={() => listener.previousChapter()}
          disabled={!book.chapters.length}
        />
        <Button
          variant="ghost"
          size="icon-lg"
          icon={RotateCcw}
          accessibilityLabel={t('30 Sekunden zurück')}
          onPress={() => listener.skip(-30)}
        />
        <Button
          size="icon-lg"
          className="size-18"
          icon={state.phase === 'loading' || state.buffering ? undefined : state.playing ? Pause : Play}
          accessibilityLabel={state.playing ? t('Pause') : t('Abspielen')}
          onPress={listener.toggle}
          disabled={state.phase !== 'ready'}
        >
          {(state.phase === 'loading' || state.buffering) && <ActivityIndicator color={colors.primaryForeground} />}
        </Button>
        <Button
          variant="ghost"
          size="icon-lg"
          icon={RotateCw}
          accessibilityLabel={t('30 Sekunden vor')}
          onPress={() => listener.skip(30)}
        />
        <Button
          variant="ghost"
          size="icon"
          icon={SkipForward}
          accessibilityLabel={t('Nächstes Kapitel')}
          onPress={() => listener.nextChapter()}
          disabled={index >= book.chapters.length - 1}
        />
      </View>

      <View className="mt-4 flex-row justify-between gap-2">
        <Button variant="secondary" size="sm" accessibilityLabel={t`Tempo ${state.rate}x`} onPress={() => setSheet('rate')}>
          {`${state.rate}x`}
        </Button>
        <Button variant="secondary" size="sm" icon={Moon} onPress={() => setSheet('sleep')}>
          {sleepLabel(state.sleep, now)}
        </Button>
        {book.chapters.length > 0 && (
          <Button variant="secondary" size="sm" icon={ListOrdered} onPress={() => setSheet('chapters')}>
            {t('Kapitel')}
          </Button>
        )}
      </View>

      <ChapterSheet open={sheet === 'chapters'} onClose={() => setSheet(null)} />
      <Sheet open={sheet === 'rate'} onOpenChange={() => setSheet(null)} title={t('Tempo')}>
        <Choices
          options={RATES}
          value={state.rate}
          label={(rate) => `${rate}x`}
          onPick={(rate) => {
            listener.setRate(rate)
            setSheet(null)
          }}
        />
      </Sheet>
      <Sheet open={sheet === 'sleep'} onOpenChange={() => setSheet(null)} title={t('Schlaf-Timer')}>
        <Choices<number | 'chapter' | null>
          options={[null, ...SLEEP_MINUTES, ...(book.chapters.length ? (['chapter'] as const) : [])]}
          value={state.sleep ? (state.sleep.kind === 'chapter' ? 'chapter' : state.sleep.minutes) : null}
          label={(v) => (v === null ? t('Aus') : v === 'chapter' ? t('Am Ende des Kapitels') : t`${v} Minuten`)}
          onPick={(v) => {
            listener.setSleep(v)
            setSheet(null)
          }}
        />
      </Sheet>
    </View>
  )
}
