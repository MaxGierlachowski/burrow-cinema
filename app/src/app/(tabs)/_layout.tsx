import { NativeTabs } from 'expo-router/native-tabs'
import { useActiveDownloadCount } from '@shared/hooks/useDownloads'
import { useTopShelf } from '@/components/home/useTopShelf'
import { colors } from '@shared/theme'
import { useUpdateBannerSpace } from '@/components/UpdateBanner'
import { MiniPlayerAccessory, useMiniPlayerSpace, useTabBarAccessory } from '@/components/audiobooks/MiniPlayer'
import { audiobooksSetUp } from '@shared/audiobooks'
import { getPlugin } from '@shared/userSettings'
import { AppleTvTabs } from '@/components/tv/AppleTvTabs'
import { TvTabs } from '@/components/tv/TvTabs'
import { features } from '@/lib/features'
import { isAppleTV, isTV } from '@/lib/tv'
import { t } from '@shared/i18n'

/**
 * System navigation: Material 3 tab bar on Android, native tab bar on iOS, the tvOS sidebar on Apple TV; an own
 * sidebar on Android TV. Android allows five tabs, so the settings open from the gear in the library and the Auslosung
 * from a button in Entdecken; Hörbücher shows when the plugin offers them. Apple TV has Filme, Serien and
 * Einstellungen as tabs, like the Apple TV app. The Downloads tab counts what Radarr and Sonarr load right now (tvOS
 * has no badges in the sidebar). Audiobooks are not on TVs.
 */
export default function TabLayout() {
  useTopShelf()
  if (isAppleTV) return <AppleTvSidebar />
  if (isTV && features.tvShell) return <TvTabs />
  return <PhoneTabs />
}

function AppleTvSidebar() {
  return (
    <AppleTvTabs>
      <AppleTvTabs.Screen name="index" options={{ title: 'Start', systemImage: 'house' }} />
      <AppleTvTabs.Screen
        name="search"
        options={{ title: t('Suche'), systemImage: 'magnifyingglass', search: true, searchPrompt: t('Filme und Serien suchen') }}
      />
      <AppleTvTabs.Screen name="discover" options={{ title: t('Entdecken'), systemImage: 'safari' }} />
      <AppleTvTabs.Screen name="movies" options={{ title: t('Filme'), systemImage: 'film' }} />
      <AppleTvTabs.Screen name="series" options={{ title: t('Serien'), systemImage: 'tv' }} />
      <AppleTvTabs.Screen name="folders" options={{ title: t('Ordner'), systemImage: 'folder' }} />
      <AppleTvTabs.Screen name="downloads" options={{ title: 'Downloads', systemImage: 'arrow.down.circle' }} />
      <AppleTvTabs.Screen name="preferences" options={{ title: t('Einstellungen'), systemImage: 'gearshape' }} />
      <AppleTvTabs.Screen name="audiobooks" options={{ hidden: true }} />
    </AppleTvTabs>
  )
}

/** The badge polls Radarr and Sonarr, so only the phone tabs, which show it, ask for it. */
function PhoneTabs() {
  const active = useActiveDownloadCount()
  const content = { backgroundColor: colors.background, paddingBottom: useUpdateBannerSpace() + useMiniPlayerSpace() }
  const { library, requests } = audiobooksSetUp(getPlugin())
  const listening = useTabBarAccessory()
  return (
    <NativeTabs
      backgroundColor={colors.card}
      indicatorColor={colors.accent}
      labelVisibilityMode="labeled"
      tintColor={colors.primary}
      // Without explicit icon colors Android falls back to the Material 3 purple.
      iconColor={{ default: colors.mutedForeground, selected: colors.primary }}
      rippleColor={colors.accent}
      badgeBackgroundColor={colors.primary}
      labelStyle={{ default: { color: colors.mutedForeground }, selected: { color: colors.primary } }}
      // With a book the tab bar shrinks while scrolling and takes the mini player in, as in Apple Music.
      minimizeBehavior={listening ? 'onScrollDown' : undefined}
    >
      {listening && (
        <NativeTabs.BottomAccessory>
          <MiniPlayerAccessory />
        </NativeTabs.BottomAccessory>
      )}
      <NativeTabs.Trigger name="index" contentStyle={content}>
        <NativeTabs.Trigger.Label>{t('Bibliothek')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'film', selected: 'film.fill' }} md="movie" />
      </NativeTabs.Trigger>
      {/* Phones: search and Entdecken share one tab, TVs have both in the sidebar. */}
      <NativeTabs.Trigger name="search" contentStyle={content}>
        <NativeTabs.Trigger.Label>{isTV ? t('Suche') : t('Entdecken')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={isTV ? 'magnifyingglass' : 'safari'} md={isTV ? 'search' : 'explore'} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="discover" contentStyle={content} hidden={!isTV}>
        <NativeTabs.Trigger.Label>{t('Entdecken')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="safari" md="explore" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="audiobooks" contentStyle={content} hidden={isTV || !(library || requests)}>
        <NativeTabs.Trigger.Label>{t('Hörbücher')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'headphones', selected: 'headphones' }} md="headphones" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="folders" contentStyle={content}>
        <NativeTabs.Trigger.Label>{t('Ordner')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'folder', selected: 'folder.fill' }} md="folder_special" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="downloads" contentStyle={content}>
        <NativeTabs.Trigger.Label>Downloads</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'arrow.down.circle', selected: 'arrow.down.circle.fill' }} md="download" />
        <NativeTabs.Trigger.Badge hidden={!active}>{String(active)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
