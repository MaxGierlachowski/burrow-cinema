import { useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { ChevronRight, Headphones, SearchX } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { foundState, hitFacts, languageName, type AudiobookRequest, type AudiobookResult } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookSearch, useContinueListening, useMyRequests } from '@shared/hooks/useAudiobooks'
import { colors } from '@shared/theme'
import { EmptyState } from '@/components/EmptyState'
import { WrapGrid } from '@/components/media/WrapGrid'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { BookCard, Cover, StatusBadge } from './parts'
import { t } from '@shared/i18n'

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View className="mt-6">
      <View className="mb-3 flex-row items-center justify-between gap-3">
        <Text accessibilityRole="header" className="text-lg font-semibold">
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  )
}

function RowSkeleton() {
  return (
    <View className="flex-row gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-40 w-28 rounded-lg" />
      ))}
    </View>
  )
}

function Failed({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <EmptyState icon={SearchX} title={t('Server nicht erreichbar')} text={error.message}>
      <Button variant="secondary" onPress={retry}>
        {t('Erneut versuchen')}
      </Button>
    </EmptyState>
  )
}

/** Books the user started and did not finish, newest first. */
export function ContinueRow() {
  const session = useSession()
  const query = useContinueListening(session)
  if (query.isSuccess && !query.data.length) return null
  return (
    <Section title={t('Weiterhören')}>
      {query.isLoading && <RowSkeleton />}
      {query.isError && <Failed error={query.error} retry={() => query.refetch()} />}
      {query.isSuccess && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3">
          {query.data.map((book) => (
            <BookCard key={book.id} book={book} width={112} />
          ))}
        </ScrollView>
      )}
    </Section>
  )
}

export const requestHref = (id: number) => `/audiobooks/request/${id}` as const

function RequestRow({ request }: { request: AudiobookRequest }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`${request.title}, ${languageName(request.language)}, Anfrage öffnen`}
      onPress={() => {
        haptic.tap()
        router.push(requestHref(request.id))
      }}
      className="flex-row items-center gap-3 rounded-xl border border-border bg-card p-2.5 active:border-primary/50"
    >
      <Cover src={request.cover} title={request.title} className="h-14 w-14 rounded-md" />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-medium" numberOfLines={1}>
          {request.title}
        </Text>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {[request.author, languageName(request.language)].filter(Boolean).join(' · ')}
        </Text>
        <StatusBadge request={request} />
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  )
}

/** The user's own requests with their live state; cancelled ones are left out. */
export function RequestsSection() {
  const session = useSession()
  const query = useMyRequests(session)
  const requests = (query.data ?? []).filter((r) => r.status !== 'cancelled')
  if (query.isSuccess && !requests.length) return null
  return (
    <Section title={t('Meine Anfragen')}>
      {query.isLoading && <Skeleton className="h-20 rounded-xl" />}
      {query.isError && <Failed error={query.error} retry={() => query.refetch()} />}
      <View className="gap-2">
        {requests.map((request) => (
          <RequestRow key={request.id} request={request} />
        ))}
      </View>
    </Section>
  )
}

function ResultRow({ result, term }: { result: AudiobookResult; term: string }) {
  const client = useQueryClient()
  const { notes } = foundState(result)
  const facts = hitFacts(result)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[result.title, facts.byline, facts.details, ...notes].filter(Boolean).join(', ')}
      onPress={() => {
        haptic.tap()
        // The details page shows what the search found; after a restart it searches the title again.
        client.setQueryData(['audiobooks', 'work', result.workId], result)
        router.push({ pathname: '/audiobooks/work', params: { workId: result.workId, q: term } })
      }}
      className="flex-row items-center gap-3 rounded-xl border border-border bg-card p-2.5 active:border-primary/50"
    >
      <Cover src={result.cover} title={result.title} className="h-16 w-16 rounded-md" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-medium" numberOfLines={2}>
          {result.title}
        </Text>
        <Text className={cn('text-xs text-muted-foreground', !result.author && 'italic')} numberOfLines={1}>
          {facts.byline}
        </Text>
        {!!facts.details && (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {facts.details}
          </Text>
        )}
        {notes.map((note) => (
          <Text key={note} className="text-xs font-medium text-primary" numberOfLines={1}>
            {note}
          </Text>
        ))}
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  )
}

/** One search, two clearly separated answers: books in the library and books to request. */
export function SearchResults({ term }: { term: string }) {
  const session = useSession()
  const { library, requests, setUp } = useAudiobookSearch(session, term)
  return (
    <View>
      {setUp.library && (
        <Section title={t('In deiner Bibliothek')}>
          {library.isLoading && <RowSkeleton />}
          {library.isError && <Failed error={library.error} retry={() => library.refetch()} />}
          {library.isSuccess && !library.data.length && <Text className="text-sm text-muted-foreground">{t('Nichts gefunden.')}</Text>}
          {library.isSuccess && <WrapGrid data={library.data} keyExtractor={(b) => b.id} renderItem={(book) => <BookCard book={book} />} />}
        </Section>
      )}
      {setUp.requests && (
        <Section title={t('Zum Anfragen')}>
          {requests.isLoading && <Skeleton className="h-20 rounded-xl" />}
          {requests.isError && <Failed error={requests.error} retry={() => requests.refetch()} />}
          {requests.isSuccess && !requests.data.length && (
            <Text className="text-sm text-muted-foreground">{t('Shelfarr hat nichts gefunden.')}</Text>
          )}
          <View className="gap-2">
            {requests.data?.map((result) => (
              <ResultRow key={result.workId} result={result} term={term} />
            ))}
          </View>
        </Section>
      )}
    </View>
  )
}

/** Shown when nothing is set up (reached only by a link, the tab is hidden then). */
export function NotSetUp({ children }: { children?: ReactNode }) {
  return (
    <EmptyState
      icon={Headphones}
      title={t('Hörbücher sind nicht eingerichtet')}
      text={t('Mit Audiobookshelf hörst du Hörbücher hier, mit Shelfarr fragst du neue an.')}
    >
      {children}
    </EmptyState>
  )
}
