import { router, useLocalSearchParams } from 'expo-router'
import { Headphones, SearchX, X } from 'lucide-react-native'
import { Alert, Pressable, ScrollView, View } from 'react-native'
import { toast } from 'sonner-native'
import { formatSize } from '@shared/arr'
import { languageName, releaseFacts, requestCancellable, type Release } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookActions, useAudiobookRequest, useReleases } from '@shared/hooks/useAudiobooks'
import { Cover, StatusBadge, bookHref } from '@/components/audiobooks/parts'
import { BackHeader, useScreenPadding } from '@/components/draws/DrawParts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { haptic } from '@/lib/haptics'
import { t } from '@shared/i18n'

function ReleaseRow({ release, busy, onPick }: { release: Release; busy: boolean; onPick: () => void }) {
  const named = releaseFacts(release.title)
  const facts = [
    release.language && languageName(release.language),
    named.format,
    named.abridged === undefined ? undefined : named.abridged ? t('gekürzt') : t('ungekürzt'),
    named.narrator && t`gelesen von ${named.narrator}`,
    formatSize(release.size),
    release.seeders !== undefined && t`${release.seeders} Seeder`,
    release.indexer,
  ]
    .filter(Boolean)
    .join(' · ')
  const usable = release.downloadable !== false && !release.blocklisted
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${release.title}, ${facts}`}
      accessibilityHint={t('Diesen Release laden')}
      accessibilityState={{ disabled: !usable || busy }}
      disabled={!usable || busy}
      onPress={() => {
        haptic.tap()
        onPick()
      }}
      className="gap-1 rounded-xl border border-border bg-card p-3 active:border-primary/50 disabled:opacity-50"
    >
      <Text className="text-sm font-medium" numberOfLines={2}>
        {release.title}
      </Text>
      <Text className="text-xs text-muted-foreground">{facts}</Text>
    </Pressable>
  )
}

/** One of the user's requests: its state live, cancel, and the choice of a release when Shelfarr waits for one. */
export default function AudiobookRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const requestId = Number(id)
  const session = useSession()
  const padding = useScreenPadding(48)
  const query = useAudiobookRequest(session, requestId)
  const request = query.data
  const releases = useReleases(session, requestId, !!request?.attention)
  const { cancel, grab } = useAudiobookActions(session)

  const confirmCancel = () =>
    Alert.alert(t('Anfrage abbrechen?'), t('Shelfarr hört auf, das Hörbuch zu suchen.'), [
      { text: t('Behalten'), style: 'cancel' },
      {
        text: t('Abbrechen'),
        style: 'destructive',
        onPress: () =>
          cancel.mutate(requestId, { onSuccess: () => toast.success(t('Anfrage abgebrochen')), onError: (e) => toast.error(e.message) }),
      },
    ])

  return (
    <View className="flex-1 bg-background">
      <ScrollView contentContainerStyle={padding} contentContainerClassName="gap-5">
        <BackHeader title={t('Anfrage')} fallback="/audiobooks" />
        {query.isLoading && <Skeleton className="h-32 rounded-xl" />}
        {query.isError && (
          <EmptyState icon={SearchX} title={t('Anfrage nicht gefunden')} text={query.error.message}>
            <Button variant="secondary" onPress={() => query.refetch()}>
              {t('Erneut versuchen')}
            </Button>
          </EmptyState>
        )}
        {request && (
          <>
            <View className="flex-row gap-4">
              <Cover src={request.cover} title={request.title} className="w-28 rounded-xl" />
              <View className="min-w-0 flex-1 gap-1.5">
                <Text accessibilityRole="header" className="text-xl font-bold">
                  {request.title}
                </Text>
                <Text className="text-sm text-muted-foreground">
                  {[request.author, languageName(request.language)].filter(Boolean).join(' · ')}
                </Text>
                <StatusBadge request={request} />
                {!!request.issue && <Text className="text-sm text-muted-foreground">{request.issue}</Text>}
              </View>
            </View>

            {request.itemId && (
              <Button testID="audiobook-open-book" size="lg" icon={Headphones} onPress={() => router.replace(bookHref(request.itemId!))}>
                {t('Zum Hörbuch')}
              </Button>
            )}

            {request.attention && (
              <View className="gap-2">
                <Text accessibilityRole="header" className="text-lg font-semibold">
                  {t('Release wählen')}
                </Text>
                <Text className="text-sm text-muted-foreground">
                  {t('Shelfarr hat mehrere Releases gefunden und wartet auf deine Wahl.')}
                </Text>
                {releases.isLoading && <Skeleton className="h-16 rounded-xl" />}
                {releases.isError && <Text className="text-sm text-destructive">{releases.error.message}</Text>}
                {releases.isSuccess && !releases.data.length && (
                  <Text className="text-sm text-muted-foreground">{t('Keine Releases gefunden.')}</Text>
                )}
                {releases.data?.map((release) => (
                  <ReleaseRow
                    key={release.id}
                    release={release}
                    busy={grab.isPending}
                    onPick={() =>
                      grab.mutate(
                        { id: requestId, releaseId: release.id },
                        { onSuccess: () => toast.success(t('Release wird geladen')), onError: (e) => toast.error(e.message) },
                      )
                    }
                  />
                ))}
              </View>
            )}

            {requestCancellable(request.status) && (
              <Button variant="outline" icon={X} loading={cancel.isPending} onPress={confirmCancel}>
                {t('Anfrage abbrechen')}
              </Button>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}
