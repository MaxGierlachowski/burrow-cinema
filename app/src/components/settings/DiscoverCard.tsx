import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'
import { toast } from 'sonner-native'
import { discoverSettings, setDiscover } from '@shared/discover/source'
import type { DiscoverSettings } from '@shared/discover/types'
import { normalizeUrl } from '@shared/storage'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Choice, type Option } from '@/components/ui/choice'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Text } from '@/components/ui/text'
import { haptic } from '@/lib/haptics'
import { isTV } from '@/lib/tv'
import { t } from '@shared/i18n'

const ON_OFF: Option<boolean>[] = [
  { value: true, label: t('An') },
  { value: false, label: t('Aus') },
]

type Ai = NonNullable<DiscoverSettings['ai']>
const NO_AI: Ai = { url: '', apiKey: '', model: '' }

const FIELDS: { key: keyof Ai; label: string; placeholder?: string }[] = [
  { key: 'url', label: t('Adresse'), placeholder: 'https://api.openai.com/v1' },
  { key: 'apiKey', label: 'API Key' },
  { key: 'model', label: t('Modell') },
]

async function testAi({ url, apiKey }: Ai) {
  const res = await fetch(`${url}/models`, { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined })
  if (res.status === 401 || res.status === 403) throw new Error(t('KI Schlüssel ungültig'))
  if (!res.ok) throw new Error(t`Fehler ${res.status}`)
}

const store = (ai?: Ai) => setDiscover({ ai }).catch(() => toast.warning(t('Nur auf diesem Gerät gespeichert, Jellyfin Profil nicht erreichbar')))

/** The user's own model: tested before it is saved in the Jellyfin profile. */
function AiForm() {
  const saved = discoverSettings().ai
  const [values, setValues] = useState<Ai>(saved ?? NO_AI)
  const [connected, setConnected] = useState(!!saved)
  const [busy, setBusy] = useState(false)

  const connect = async () => {
    const ai = { url: normalizeUrl(values.url), apiKey: values.apiKey.trim(), model: values.model.trim() }
    setBusy(true)
    try {
      await testAi(ai)
      await store(ai)
      setValues(ai)
      setConnected(true)
      haptic.success()
      toast.success(t('KI Vorschläge verbunden'))
    } catch (err) {
      haptic.error()
      toast.error(t`KI Vorschläge: ${err instanceof TypeError ? t('nicht erreichbar') : (err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const disconnect = () => {
    void store()
    setValues(NO_AI)
    setConnected(false)
  }

  return (
    <View className="gap-3 border-t border-border pt-4">
      <View>
        <Text className="font-medium">{t('KI Vorschläge (optional)')}</Text>
        <Text className="text-xs text-muted-foreground">
          {t(
            'Eine OpenAI kompatible Schnittstelle, die Tools unterstützt. Sie sieht deine Lieblingstitel, Genres und Antworten beim Swipen, sonst nichts.',
          )}
        </Text>
      </View>
      {FIELDS.map(({ key, label, placeholder }) => (
        <View key={key}>
          <Label>{label}</Label>
          <Input
            value={values[key]}
            onChangeText={(text) => setValues((v) => ({ ...v, [key]: text }))}
            placeholder={placeholder}
            secureTextEntry={key === 'apiKey'}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
      ))}
      <View className="flex-row gap-2">
        <Button loading={busy} disabled={FIELDS.some(({ key }) => !values[key])} onPress={connect}>
          {connected ? t('Erneut testen') : t('Verbinden')}
        </Button>
        {connected && (
          <Button variant="ghost" onPress={disconnect}>
            {t('Trennen')}
          </Button>
        )}
      </View>
    </View>
  )
}

/** Entdecken: personal suggestions and the optional model. */
export function DiscoverCard() {
  const settings = discoverSettings()
  const [personal, setPersonal] = useState(settings.personal !== false)
  const [hidden, setHidden] = useState(settings.hidden?.length ?? 0)
  const queryClient = useQueryClient()
  return (
    <Card>
      <CardTitle>{t('Entdecken')}</CardTitle>
      <CardDescription>{t('Neue Filme und Serien, die noch nicht in Jellyfin sind.')}</CardDescription>
      <Choice
        label={t('Persönliche Vorschläge')}
        hint={t('Nach deinen Sternen, gesehenen Titeln und Favoriten')}
        options={ON_OFF}
        value={personal}
        onChange={(value) => {
          setPersonal(value)
          void setDiscover({ personal: value })
        }}
      />
      {/* Typing keys with a remote is no fun; they come from the Jellyfin profile, set on the phone. */}
      {isTV ? (
        <Text className="text-sm text-muted-foreground">{t('Die KI trägst du in der App auf dem Handy ein, sie gilt dann auch hier.')}</Text>
      ) : (
        <AiForm />
      )}
      {hidden > 0 && (
        <Button
          variant="secondary"
          className="self-start"
          onPress={() => {
            setHidden(0)
            queryClient.setQueryData(['discover-hidden'], [])
            void setDiscover({ hidden: [] })
            toast.success(t('Ausgeblendete Titel werden wieder vorgeschlagen'))
          }}
        >
          {t`${hidden} ausgeblendete Titel zurücksetzen`}
        </Button>
      )}
      <Text className="text-xs text-muted-foreground">
        {t('Dieses Produkt nutzt die TMDB API, ist aber nicht von TMDB unterstützt oder zertifiziert.')}
      </Text>
    </Card>
  )
}
