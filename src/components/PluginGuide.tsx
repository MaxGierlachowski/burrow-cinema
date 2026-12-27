import { BookOpen } from 'lucide-react'
import { PLUGIN_GUIDE } from '@shared/plugin'
import { Button } from '@/components/ui/button'

/** Where an admin reads how to set up the Jellyfin plugin. */
export function PluginGuide() {
  return (
    <Button asChild variant="secondary">
      <a href={PLUGIN_GUIDE} target="_blank" rel="noreferrer">
        <BookOpen /> Anleitung für Admins
      </a>
    </Button>
  )
}
