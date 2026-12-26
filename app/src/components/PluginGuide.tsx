import { BookOpen } from 'lucide-react-native'
import { Linking } from 'react-native'
import { PLUGIN_GUIDE } from '@shared/plugin'
import { t } from '@shared/i18n'
import { Button } from '@/components/ui/button'
import { isTV } from '@/lib/tv'

/** Where an admin reads how to set up the Jellyfin plugin. A TV has no browser for it. */
export function PluginGuide() {
  if (isTV) return null
  return (
    <Button variant="secondary" icon={BookOpen} onPress={() => Linking.openURL(PLUGIN_GUIDE)}>
      {t('Anleitung für Admins')}
    </Button>
  )
}
