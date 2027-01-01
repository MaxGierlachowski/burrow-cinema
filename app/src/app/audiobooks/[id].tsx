import { router, useLocalSearchParams } from 'expo-router'
import { Check, Headphones, Pause, Play, RotateCcw, Trash2, TriangleAlert } from 'lucide-react-native'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { toast } from 'sonner-native'
import { formatSize } from '@shared/arr'
import { bookChapters, bookLanguage, hours, FILES_LEFT, MISSING, MISSING_LABEL, type AudiobookDetail } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { colors } from '@shared/theme'
import { useAudiobook, useAudiobookActions } from '@shared/hooks/useAudiobooks'
import { ChapterList } from '@/components/audiobooks/ChapterList'
import { Cover, ProgressLine } from '@/components/audiobooks/parts'
import { BackHeader, useScreenPadding } from '@/components/draws/DrawParts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { track } from '@/lib/analytics'
import { haptic } from '@/lib/haptics'
import { listenBook, useListen } from '@/lib/listen'
import { t } from '@shared/i18n'

function Facts({ book }: { book: AudiobookDetail }) {
  const series = book.series.map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name))
  const facts: [string, string | undefined][] = [
    [t('Autor'), book.authors.join(', ') || book.author],
    [t('Gelesen von'), book.narrators?.join(', ') || book.narrator],
    [t('Reihe'), series.join(', ')],
    [t('Länge'), book.duration ? hours(book.duration) : undefined],
    [t('Sprache'), bookLanguage(book.language)],
    [t('Erschienen'), book.year],
    [t('Verlag'), book.publisher],
    [t('Größe'), formatSize(book.size)],
  ]
  return (
    <View className="gap-1.5">
      {facts
        .filter(([, value]) => !!value)
        .map(([label, value]) => (
          <View key={label} className="flex-row gap-3">
            <Text className="w-28 text-sm text-muted-foreground">{label}</Text>
            <Text className="flex-1 text-sm">{value}</Text>
          </View>
        ))}
    </View>
  )
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <View className="gap-1">
      <Text className="leading-relaxed text-muted-foreground" numberOfLines={open ? undefined : 5}>
        {text}
      </Text>
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onPress={() => setOpen(!open)}>
        {open ? t('Weniger') : t('Mehr')}
      </Button>
    </View>
  )
}

/** A book of the library: everything about it, every chapter on the page, listen and mark as heard. */
export default function AudiobookScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const session = useSession()
  const padding = useScreenPadding(120)
  const query = useAudiobook(session, id)
  const { finished, remove } = useAudiobookActions(session)
  const { listener, state } = useListen()

  if (query.isLoading) {
    return (
      <View className="flex-1 gap-4 bg-background" style={padding}>
        <BackHeader title="" fallback="/audiobooks" />
        <Skeleton className="aspect-square w-48 self-center rounded-xl" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </View>
    )
  }
  if (query.isError || !query.data) {
    return (
      <View className="flex-1 bg-background" style={padding}>
        <BackHeader title={t('Hörbuch')} fallback="/audiobooks" />
        <EmptyState icon={Headphones} title={t('Hörbuch nicht verfügbar')} text={query.error?.message} />
      </View>
    )
  }

  const book = query.data
  const current = state.book?.id === book.id ? state : null
  const chapters = current?.book?.chapters ?? bookChapters(book.chapters, book.tracks)
  const position = current ? current.position : book.progress?.isFinished ? 0 : (book.progress?.currentTime ?? 0)
  const progress = book.progress?.isFinished ? 1 : book.duration ? position / book.duration : 0
  const started = !!book.progress && !book.progress.isFinished && book.progress.currentTime > 0

  const listen = (at?: number) => {
    if (!listener) return
    if (at === undefined) track('audiobook_started', { resumed: started })
    void listener.open(listenBook(book), { at })
  }
  const playChapter = (index: number) => {
    if (book.missing) return void toast.error(MISSING)
    if (current && listener) {
      listener.jumpToChapter(index)
      if (!current.playing) void listener.play()
    } else listen(chapters[index].start)
  }
  // Only after a confirmation that names the book: the files go for everybody.
  const confirmDelete = () =>
    Alert.alert(
      t`„${book.title}“ löschen?`,
      t('Die Dateien werden auf dem Server für alle gelöscht. Das lässt sich nicht rückgängig machen.'),
      [
        { text: t('Abbrechen'), style: 'cancel' },
        {
          text: t('Löschen'),
          style: 'destructive',
          onPress: async () => {
            await listener?.forget(book.id)
            remove.mutate(book.id, {
              onSuccess: (result) => {
                haptic.success()
                if (result?.filesLeft) toast.warning(FILES_LEFT)
                else toast.success(t`„${book.title}“ ist gelöscht`)
                if (router.canGoBack()) router.back()
                else router.replace('/audiobooks')
              },
              onError: (err) => {
                haptic.error()
                toast.error(err.message)
              },
            })
          },
        },
      ],
    )
  const toggleFinished = () =>
    finished.mutate({ id: book.id, finished: !book.progress?.isFinished }, { onError: (err) => toast.error(err.message) })

  const header = (
    <View className="gap-5 pb-2">
      <BackHeader title={t('Hörbuch')} fallback="/audiobooks" />
      <Cover src={book.cover} title={book.title} className="w-56 self-center rounded-xl" />
      <View className="gap-1">
        <Text className="text-2xl font-bold tracking-tight">{book.title}</Text>
        {!!book.subtitle && <Text className="text-muted-foreground">{book.subtitle}</Text>}
      </View>
      {(progress > 0 || book.progress?.isFinished) && (
        <View className="gap-1.5">
          <ProgressLine value={progress} />
          <Text className="text-xs text-muted-foreground">
            {book.progress?.isFinished ? t('Fertig gehört') : t`${Math.round(progress * 100)} % gehört`}
          </Text>
        </View>
      )}
      {book.missing && (
        <View className="flex-row gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3">
          <TriangleAlert size={20} color={colors.destructive} />
          <View className="flex-1 gap-0.5">
            <Text className="font-semibold text-destructive">{MISSING_LABEL}</Text>
            <Text className="text-sm text-muted-foreground">{MISSING}</Text>
          </View>
        </View>
      )}
      <View className="flex-row flex-wrap gap-2">
        {book.missing ? null : current ? (
          <Button
            size="lg"
            icon={current.playing ? Pause : Play}
            onPress={() => {
              if (current.playing) return listener?.pause()
              void listener?.play()
              router.push('/audiobooks/player')
            }}
          >
            {current.playing ? t('Pause') : t('Weiterhören')}
          </Button>
        ) : (
          <Button
            size="lg"
            icon={Play}
            disabled={!listener}
            onPress={() => {
              listen()
              router.push('/audiobooks/player')
            }}
          >
            {started ? t('Weiterhören') : t('Anhören')}
          </Button>
        )}
        <Button
          size="lg"
          variant="secondary"
          icon={book.progress?.isFinished ? RotateCcw : Check}
          loading={finished.isPending}
          onPress={toggleFinished}
        >
          {book.progress?.isFinished ? t('Als ungehört markieren') : t('Als gehört markieren')}
        </Button>
        {book.canDelete && (
          <Button testID="audiobook-delete" size="lg" variant="destructive" icon={Trash2} loading={remove.isPending} onPress={confirmDelete}>
            {t('Löschen')}
          </Button>
        )}
      </View>
      <Facts book={book} />
      {!!book.description && <Description text={book.description} />}
      {chapters.length > 0 && (
        <Text accessibilityRole="header" className="mt-2 text-lg font-semibold">
          {t`Kapitel (${chapters.length})`}
        </Text>
      )}
    </View>
  )

  return (
    <View className="flex-1 bg-background">
      <ChapterList chapters={chapters} position={position} onPress={playChapter} header={header} contentContainerStyle={padding} />
    </View>
  )
}
