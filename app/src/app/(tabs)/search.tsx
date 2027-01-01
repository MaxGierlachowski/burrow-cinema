import { useQuery } from '@tanstack/react-query'
import { Mic, Search as SearchIcon, X } from 'lucide-react-native'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { toast } from 'sonner-native'
import { ARR_LABEL, getArrSettings, searchArr, type ArrItem, type ArrKind } from '@shared/arr'
import { fromArr, fromJellyfin } from '@shared/folders'
import { useSession } from '@shared/hooks/useAuth'
import { getItems, posterUrl, searchPeople } from '@shared/jellyfin'
import { BurrowMark } from '@/components/BurrowMark'
import { DiscoverFeed } from '@/components/discover/DiscoverFeed'
import { DrawsButton } from '@/components/draws/DrawsButton'
import { EmptyState } from '@/components/EmptyState'
import { ArrStatusBadge } from '@/components/media/ArrStatus'
import { Row } from '@/components/media/DetailLayout'
import { MediaCard, PersonCard } from '@/components/media/MediaCard'
import { WrapGrid } from '@/components/media/WrapGrid'
import { PosterCard, PosterGridSkeleton } from '@/components/PosterCard'
import { PageHeader, Screen } from '@/components/Screen'
import { useSystemSearchText } from '@/components/tv/AppleTvTabs'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Text } from '@/components/ui/text'
import { isTV, TV, tvPageScrollProps } from '@/lib/tv'
import { listen, voiceAvailable } from '@/lib/voice'
import { PLUGIN_HINT } from '@shared/plugin'
import { t } from '@shared/i18n'

function useDebounced(value: string, delay = 400) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mt-8">
      <Text className="mb-3 text-lg font-semibold">{title}</Text>
      {children}
    </View>
  )
}

function Skeletons() {
  return (
    <View className="-mx-4">
      <PosterGridSkeleton count={6} />
    </View>
  )
}

/** TV: microphone next to the search field, opens the system voice input. */
function VoiceButton({ onResult }: { onResult: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="secondary"
      size="icon-lg"
      icon={Mic}
      loading={busy}
      accessibilityLabel={t('Sprachsuche')}
      onPress={async () => {
        setBusy(true)
        try {
          const text = await listen()
          if (text) onResult(text)
        } catch {
          toast.error(t('Sprachsuche ist auf diesem Gerät nicht verfügbar'))
        } finally {
          setBusy(false)
        }
      }}
    />
  )
}

/** Episodes and people matching the term; each row only shows up when there are hits. */
function MoreResults({ term }: { term: string }) {
  const session = useSession()
  const episodes = useQuery({
    queryKey: ['search-episodes', term],
    queryFn: () => getItems(session, { type: 'Episode', search: term, limit: 20 }),
  })
  const people = useQuery({ queryKey: ['search-people', term], queryFn: () => searchPeople(session, term) })
  return (
    <>
      {!!episodes.data?.Items.length && (
        <Row
          title={t('Folgen')}
          className="mt-8"
          data={episodes.data.Items}
          itemWidth={isTV ? TV.wide : 220}
          keyExtractor={(item) => item.Id}
          renderItem={(item) => <MediaCard item={item} />}
        />
      )}
      {!!people.data?.length && (
        <Row
          title={t('Personen')}
          className="mt-8"
          data={people.data}
          itemWidth={isTV ? TV.person : 80}
          keyExtractor={(person) => person.Id}
          renderItem={(person) => <PersonCard id={person.Id} name={person.Name} image={posterUrl(session, person, 200)} />}
        />
      )}
    </>
  )
}

function ArrResults({ kind, term, knownIds }: { kind: ArrKind; term: string; knownIds: Set<string> }) {
  const query = useQuery({ queryKey: ['arr-search', kind, term], queryFn: () => searchArr(kind, term) })
  const results = query.data?.filter((item) => !knownIds.has(item.id)) ?? []
  const label = kind === 'radarr' ? t('Filme') : t('Serien')

  const card = (item: ArrItem) => (
    <PosterCard
      item={fromArr(item)}
      // Like on a streaming service, a title that is not there yet looks the same and plays on demand.
      badge={item.inArr ? <ArrStatusBadge kind={kind} id={item.id} fallback={t('Angefragt')} /> : undefined}
    />
  )
  if (isTV && results.length) {
    return (
      <Row
        title={t`Weitere ${label}`}
        data={results.slice(0, 24)}
        itemWidth={TV.poster}
        keyExtractor={(item) => item.id}
        renderItem={card}
      />
    )
  }
  return (
    <Section title={t`Weitere ${label}`}>
      {query.isLoading && <Skeletons />}
      {query.isError && (
        <Text className="text-sm text-destructive">
          {ARR_LABEL[kind]}: {query.error.message}
        </Text>
      )}
      {query.isSuccess && results.length === 0 && <Text className="text-sm text-muted-foreground">{t('Keine weiteren Treffer.')}</Text>}
      <WrapGrid data={results.slice(0, 24)} keyExtractor={(item) => item.id} renderItem={card} />
    </Section>
  )
}

export default function Search() {
  const session = useSession()
  const [ownInput, setInput] = useState('')
  // Apple TV: the system search field and keyboard of the sidebar's search tab replace the own field.
  const systemText = useSystemSearchText()
  const input = systemText ?? ownInput
  const term = useDebounced(input.trim())
  const arr = getArrSettings()

  const library = useQuery({
    queryKey: ['search', term],
    queryFn: () => getItems(session, { type: 'Movie,Series', search: term, limit: 40 }),
    enabled: term.length >= 2,
    // Short, so a download that just reached Jellyfin moves from the Radarr/Sonarr results to the library.
    staleTime: 30_000,
  })

  const items = useMemo(() => library.data?.Items ?? [], [library.data])
  const knownIds = useMemo(
    () => new Set(items.flatMap((i) => [i.ProviderIds?.Tmdb, i.ProviderIds?.Tvdb]).filter((id): id is string => !!id)),
    [items],
  )
  const searching = term.length >= 2

  return (
    <Screen>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName={isTV ? 'px-12 pt-8' : 'px-4 pt-4 pb-10'}
        contentContainerStyle={isTV ? { paddingBottom: 320 } : undefined}
        {...tvPageScrollProps}
      >
        {!isTV && (
          <PageHeader title={t('Entdecken')} subtitle={t('Neu, beliebt und passend zu dir')}>
            <DrawsButton />
          </PageHeader>
        )}
        {systemText === undefined && (
          <View className="flex-row items-center gap-3">
            <View className="flex-1 justify-center">
              <Input
                value={input}
                onChangeText={setInput}
                placeholder={t('Filme und Serien suchen')}
                returnKeyType="search"
                autoCorrect={false}
                className="pl-11 pr-12"
              />
              <View pointerEvents="none" className="absolute left-3.5">
                <Icon as={SearchIcon} color="mutedForeground" />
              </View>
              {!!input && (
                // clearButtonMode is iOS only, so the clear button is drawn here.
                <Button
                  variant="ghost"
                  size="icon"
                  icon={X}
                  accessibilityLabel={t('Suche löschen')}
                  onPress={() => setInput('')}
                  className="absolute right-0.5"
                />
              )}
            </View>
            {isTV && voiceAvailable && <VoiceButton onResult={setInput} />}
          </View>
        )}

        {/* Phones: Entdecken shows while nothing is searched; TVs have it in the sidebar. */}
        {!searching && !isTV && <DiscoverFeed />}
        {!searching && isTV && (
          <View className="mt-8">
            <EmptyState
              icon={BurrowMark}
              title={t('Was möchtest du finden?')}
              text={t('Gesucht wird in deiner Jellyfin Bibliothek und, wenn eingerichtet, auch in Radarr und Sonarr.')}
            />
          </View>
        )}

        {searching && library.isSuccess && isTV && items.length > 0 && (
          <Row
            title={t('In deiner Bibliothek')}
            data={items}
            itemWidth={TV.poster}
            keyExtractor={(item) => item.Id}
            renderItem={(item) => <PosterCard item={fromJellyfin(session, item)} />}
          />
        )}
        {searching && library.isSuccess && (!isTV || items.length === 0) && (
          <Section title={t('In deiner Bibliothek')}>
            {items.length === 0 && <Text className="text-sm text-muted-foreground">{t('Nichts gefunden.')}</Text>}
            <WrapGrid
              data={items}
              keyExtractor={(item) => item.Id}
              renderItem={(item) => <PosterCard item={fromJellyfin(session, item)} />}
            />
          </Section>
        )}
        {searching && library.isSuccess && <MoreResults term={term} />}
        {searching && library.isError && (
          <View className="mt-8">
            <EmptyState icon={BurrowMark} title={t('Suche fehlgeschlagen')} text={library.error.message}>
              <Button variant="secondary" onPress={() => library.refetch()}>
                {t('Erneut versuchen')}
              </Button>
            </EmptyState>
          </View>
        )}
        {searching && library.isLoading && (
          <View className="mt-8">
            <Skeletons />
          </View>
        )}

        {/* Wait for the library so items already downloaded can be filtered out of the Radarr/Sonarr results. */}
        {searching &&
          library.isSuccess &&
          (['radarr', 'sonarr'] as const).map((kind) =>
            arr[kind] ? <ArrResults key={kind} kind={kind} term={term} knownIds={knownIds} /> : null,
          )}

        {searching && !arr.radarr && !arr.sonarr && (
          <View className="mt-8 rounded-xl border border-border bg-card p-4">
            <Text className="text-sm text-muted-foreground">
              {t('Mit Radarr und Sonarr findest du auch Titel, die noch nicht heruntergeladen sind.')} {PLUGIN_HINT}
            </Text>
          </View>
        )}
      </ScrollView>
    </Screen>
  )
}
