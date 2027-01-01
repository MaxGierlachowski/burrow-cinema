import { useQuery } from '@tanstack/react-query'
import { getLocales } from 'expo-localization'
import { router, useLocalSearchParams } from 'expo-router'
import { BookPlus, ExternalLink, SearchX } from 'lucide-react-native'
import { Linking, Pressable, ScrollView, View } from 'react-native'
import { toast } from 'sonner-native'
import {
  foundState,
  hitFacts,
  hours,
  LANGUAGES,
  requestable,
  searchAudiobooks,
  type AudiobookResult,
  type Recording,
} from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookActions, useKnownRecordings, useRequestLanguage } from '@shared/hooks/useAudiobooks'
import { colors } from '@shared/theme'
import { Cover, bookHref } from '@/components/audiobooks/parts'
import { requestHref } from '@/components/audiobooks/Sections'
import { BackHeader, useScreenPadding } from '@/components/draws/DrawParts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { track } from '@/lib/analytics'
import { t } from '@shared/i18n'

/** The search hit from the cache; after a restart the title is searched again. */
function useWork(workId: string, q: string | undefined) {
  const session = useSession()
  return useQuery({
    queryKey: ['audiobooks', 'work', workId],
    queryFn: async () => (await searchAudiobooks(session, q ?? '')).find((r) => r.workId === workId) ?? null,
    enabled: !!q,
    staleTime: Infinity,
  })
}

function RecordingCard({ recording: r }: { recording: Recording }) {
  const facts = [
    r.narrator && t`Gelesen von ${r.narrator}`,
    r.duration && hours(r.duration),
    r.abridged && t('gekürzt'),
    [r.publisher, r.year].filter(Boolean).join(' '),
  ]
  return (
    <View className="flex-row gap-3 rounded-xl border border-border bg-card p-3">
      <Cover src={r.cover} title={r.title} className="h-20 w-20 rounded-md" />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-medium">{r.subtitle ? `${r.title}: ${r.subtitle}` : r.title}</Text>
        <Text className="text-xs text-muted-foreground">{facts.filter(Boolean).join(' · ')}</Text>
        {!!r.description && (
          <Text className="text-sm text-muted-foreground" numberOfLines={3}>
            {r.description}
          </Text>
        )}
      </View>
    </View>
  )
}

/** Recordings Audible knows for the work in the chosen language. Shown only when title and author match. */
function Recordings({ work, language }: { work: AudiobookResult; language: string }) {
  const recordings = useKnownRecordings(useSession(), work, language)
  if (!recordings.data?.length) return null
  return (
    <View className="gap-3">
      <View className="gap-1">
        <Text accessibilityRole="header" className="text-lg font-semibold">
          {t('Bekannte Hörbuchfassungen')}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {t('Eine Anfrage gilt dem Werk, nicht einer bestimmten Aufnahme. Shelfarr kann eine andere Fassung laden als diese.')}
        </Text>
      </View>
      {recordings.data.map((r, i) => (
        <RecordingCard key={i} recording={r} />
      ))}
    </View>
  )
}

function Request({ work }: { work: AudiobookResult }) {
  const session = useSession()
  const { request } = useAudiobookActions(session)
  const [language, setLanguage] = useRequestLanguage(getLocales()[0]?.languageCode ?? undefined)
  const { notes, libraryId, myRequest } = foundState(work)
  const open = requestable(work, language)

  const send = () =>
    request.mutate(
      {
        workId: work.workId,
        title: work.title,
        author: work.author,
        year: work.year,
        cover: work.cover,
        series: work.series,
        seriesPosition: work.seriesPosition,
        language,
      },
      {
        onSuccess: (created) => {
          track('audiobook_requested', { language })
          toast.success(t('Angefragt'))
          router.replace(requestHref(created.id))
        },
        onError: (error) => toast.error(error.message),
      },
    )

  return (
    <View className="gap-5">
      {notes.length > 0 && (
        <View className="gap-1 rounded-xl border border-border bg-card p-3">
          {notes.map((note) => (
            <Text key={note} className="text-sm font-medium text-primary">
              {note}
            </Text>
          ))}
          <View className="mt-1 flex-row flex-wrap gap-2">
            {libraryId && (
              <Button size="sm" variant="secondary" onPress={() => router.push(bookHref(libraryId))}>
                {t('Zum Hörbuch')}
              </Button>
            )}
            {myRequest !== undefined && (
              <Button size="sm" variant="secondary" onPress={() => router.push(requestHref(myRequest))}>
                {t('Zur Anfrage')}
              </Button>
            )}
          </View>
        </View>
      )}
      <Choice
        label={t('Sprache')}
        hint={t('Shelfarr sucht das Hörbuch in dieser Sprache.')}
        options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
        value={language}
        onChange={setLanguage}
      />
      <Button testID="audiobook-request" size="lg" icon={BookPlus} loading={request.isPending} disabled={!open} onPress={send}>
        {open ? t('Anfragen') : t('In dieser Sprache schon da')}
      </Button>
      <Recordings work={work} language={language} />
    </View>
  )
}

/** A book Shelfarr found: what is known about it, the language and the request. */
export default function AudiobookWorkScreen() {
  const { workId, q } = useLocalSearchParams<{ workId: string; q?: string }>()
  const padding = useScreenPadding(48)
  const query = useWork(workId, q)
  const work = query.data

  return (
    <View className="flex-1 bg-background">
      <ScrollView contentContainerStyle={padding} contentContainerClassName="gap-5">
        <BackHeader title={t('Anfragen')} fallback="/audiobooks" />
        {query.isLoading && <Skeleton className="aspect-square w-48 self-center rounded-xl" />}
        {!query.isLoading && !work && (
          <EmptyState
            icon={SearchX}
            title={t('Nicht mehr gefunden')}
            text={query.error?.message ?? t('Bitte suche das Hörbuch noch einmal.')}
          />
        )}
        {work && (
          <>
            <View className="flex-row gap-4">
              <Cover src={work.cover} title={work.title} className="w-32 rounded-xl" />
              <View className="min-w-0 flex-1 gap-1">
                <Text accessibilityRole="header" className="text-xl font-bold">
                  {work.title}
                </Text>
                <Text className={work.author ? 'text-muted-foreground' : 'text-muted-foreground italic'}>
                  {work.author || t('Autor unbekannt')}
                </Text>
                {!!work.series && (
                  <Text className="text-sm text-muted-foreground">
                    {work.seriesPosition ? `${work.series} #${work.seriesPosition}` : work.series}
                  </Text>
                )}
                {!!work.year && <Text className="text-sm text-muted-foreground">{work.year}</Text>}
                {!!work.publishers?.length && (
                  <Text className="text-sm text-muted-foreground">{t`Verlag: ${work.publishers.join(', ')}`}</Text>
                )}
                {!!work.twins && <Text className="text-xs text-muted-foreground">{hitFacts(work).twins}</Text>}
                {work.sources?.map((source) =>
                  source.url ? (
                    <Pressable
                      key={source.name}
                      accessibilityRole="link"
                      onPress={() => void Linking.openURL(source.url!)}
                      className="flex-row items-center gap-1 active:opacity-70"
                    >
                      <Text className="text-sm text-primary">{t`Quelle: ${source.name}`}</Text>
                      <ExternalLink size={14} color={colors.primary} />
                    </Pressable>
                  ) : (
                    <Text key={source.name} className="text-sm text-muted-foreground">
                      {t`Quelle: ${source.name}`}
                    </Text>
                  ),
                )}
              </View>
            </View>
            <Request work={work} />
          </>
        )}
      </ScrollView>
    </View>
  )
}
