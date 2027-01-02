import { FlashList } from '@shopify/flash-list'
import { useQueryClient } from '@tanstack/react-query'
import { Headphones, Search as SearchIcon, X } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { ActivityIndicator, RefreshControl, View } from 'react-native'
import type { AudiobookSort } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookLibrary, useAudiobooksSetUp } from '@shared/hooks/useAudiobooks'
import { PLUGIN_HINT } from '@shared/plugin'
import { colors } from '@shared/theme'
import { ContinueRow, NotSetUp, RequestsSection, SearchResults, Section } from '@/components/audiobooks/Sections'
import { BookCard } from '@/components/audiobooks/parts'
import { useManualRefresh } from '@/components/draws/useManualRefresh'
import { EmptyState } from '@/components/EmptyState'
import { Segmented } from '@/components/media/Segmented'
import { PluginGuide } from '@/components/PluginGuide'
import { PageHeader, Screen } from '@/components/Screen'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { t } from '@shared/i18n'

const SORTS: { value: AudiobookSort; label: string }[] = [
  { value: 'added', label: t('Neu') },
  { value: 'title', label: t('Titel') },
  { value: 'author', label: t('Autor') },
  { value: 'published', label: t('Jahr') },
]
const COLUMNS = 3

function useDebounced(value: string, delay = 400) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/**
 * Hörbücher (phones): one search for the library and for requests, then Weiterhören, the user's requests with their
 * live state and the library with sorting and paging. Shows only what is set up (Audiobookshelf, Shelfarr).
 */
export default function Audiobooks() {
  const session = useSession()
  const setUp = useAudiobooksSetUp()
  const [input, setInput] = useState('')
  const term = useDebounced(input.trim())
  const searching = term.length >= 2
  const [sort, setSort] = useState<AudiobookSort>('added')
  const library = useAudiobookLibrary(session, sort)
  const client = useQueryClient()
  const { refreshing, onRefresh } = useManualRefresh(() => client.invalidateQueries({ queryKey: ['audiobooks'] }))

  if (!setUp.library && !setUp.requests) {
    return (
      <Screen className="px-4">
        <PageHeader title={t('Hörbücher')} />
        <NotSetUp>
          <Text className="max-w-xs text-center text-sm text-muted-foreground">{PLUGIN_HINT}</Text>
          <PluginGuide />
        </NotSetUp>
      </Screen>
    )
  }

  const books = searching || !setUp.library ? [] : (library.data?.pages.flatMap((p) => p.items) ?? [])
  const header = (
    <View>
      <PageHeader title={t('Hörbücher')} subtitle={setUp.library ? t('Hören, weiterhören und anfragen') : t('Neue Hörbücher anfragen')} />
      <View className="justify-center">
        <Input
          value={input}
          onChangeText={setInput}
          placeholder={setUp.library ? t('Hörbücher suchen') : t('Hörbücher zum Anfragen suchen')}
          accessibilityLabel={t('Hörbücher suchen')}
          returnKeyType="search"
          autoCorrect={false}
          className="pl-11 pr-12"
        />
        <View pointerEvents="none" className="absolute left-3.5">
          <Icon as={SearchIcon} color="mutedForeground" />
        </View>
        {!!input && (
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
      {searching && <SearchResults term={term} />}
      {!searching && setUp.library && <ContinueRow />}
      {!searching && setUp.requests && <RequestsSection />}
      {!searching && !setUp.library && (
        <View className="mt-6">
          <EmptyState
            icon={Headphones}
            title={t('Was möchtest du hören?')}
            text={t('Such nach Titel oder Autor und frag das Hörbuch in deiner Sprache an.')}
          />
        </View>
      )}
      {!searching && setUp.library && (
        <Section title={t('Bibliothek')}>
          <Segmented value={sort} onChange={setSort} options={SORTS} className="mb-4" />
          {library.isLoading && (
            <View className="flex-row gap-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-40 flex-1 rounded-lg" />
              ))}
            </View>
          )}
          {library.isError && <EmptyState icon={Headphones} title={t('Server nicht erreichbar')} text={library.error.message} />}
          {library.isSuccess && !books.length && (
            <EmptyState icon={Headphones} title={t('Noch keine Hörbücher')} text={t('Die Bibliothek in Audiobookshelf ist leer.')} />
          )}
        </Section>
      )}
    </View>
  )

  return (
    <Screen>
      <FlashList
        data={books}
        numColumns={COLUMNS}
        keyExtractor={(book) => book.id}
        renderItem={({ item }) => (
          <View className="px-1.5 pb-4">
            <BookCard book={item} />
          </View>
        )}
        ListHeaderComponent={<View className="px-1.5">{header}</View>}
        ListFooterComponent={library.isFetchingNextPage ? <ActivityIndicator color={colors.primary} className="py-4" /> : null}
        onEndReached={() => {
          if (!searching && library.hasNextPage && !library.isFetchingNextPage) void library.fetchNextPage()
        }}
        onEndReachedThreshold={0.5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.card}
          />
        }
      />
    </Screen>
  )
}
