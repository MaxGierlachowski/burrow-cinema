import { useState, type ComponentType } from 'react'
import { View, type TextInputProps } from 'react-native'
import { toast } from 'sonner-native'
import { ARR_LABEL, canSetUpArr, connectArr, disconnectArr, getArrForm, getArrSettings, type ArrKind } from '@shared/arr'
import { normalizeUrl } from '@shared/storage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { haptic } from '@/lib/haptics'
import { t } from '@shared/i18n'

export function ARR_HINT(kind: ArrKind) {
  const label = ARR_LABEL[kind]
  if (canSetUpArr()) return t`Den API Key findest du in ${label} unter Settings, General, Security.`
  return getArrSettings()[kind]
    ? t`${label} ist für alle Benutzer dieses Jellyfin Servers eingerichtet.`
    : t`${label} ist noch nicht eingerichtet. Das macht der Admin deines Jellyfin Servers einmal für alle.`
}

type Props = { kind: ArrKind; onChange?: (connected: boolean) => void; InputComponent?: ComponentType<TextInputProps> }

/** Same behaviour as the web ArrForm: test the connection, then store it (see connectArr). */
export function ArrForm({ kind, onChange, InputComponent = Input }: Props) {
  const saved = getArrSettings()[kind]
  const form = getArrForm(kind)
  const [url, setUrl] = useState(form.url)
  const [apiKey, setApiKey] = useState(form.apiKey)
  const [testing, setTesting] = useState(false)
  const label = ARR_LABEL[kind]

  const connect = async () => {
    setTesting(true)
    try {
      const version = await connectArr(kind, { url, apiKey })
      setUrl(normalizeUrl(url))
      haptic.success()
      toast.success(t`${label} ${version} verbunden`)
      onChange?.(true)
    } catch (err) {
      haptic.error()
      toast.error(`${label}: ${err instanceof TypeError ? t('nicht erreichbar') : (err as Error).message}`)
    } finally {
      setTesting(false)
    }
  }

  const disconnect = async () => {
    try {
      await disconnectArr(kind)
      setUrl('')
      setApiKey('')
      onChange?.(false)
    } catch (err) {
      toast.error(`${label}: ${(err as Error).message}`)
    }
  }

  return (
    <View className="gap-4">
      <View>
        <Label>{t('Adresse')}</Label>
        <InputComponent value={url} onChangeText={setUrl} placeholder={`${kind}.example.com`} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      </View>
      <View>
        <Label>API Key</Label>
        <InputComponent
          value={apiKey}
          onChangeText={setApiKey}
          placeholder={form.keyStored ? t('Gespeichert, nur zum Ändern eingeben') : undefined}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      <View className="flex-row gap-2">
        <Button loading={testing} disabled={!url || (!apiKey && !form.keyStored)} onPress={connect}>
          {saved ? t('Erneut testen') : t('Verbinden')}
        </Button>
        {saved && (
          <Button variant="ghost" onPress={disconnect}>
            {t('Trennen')}
          </Button>
        )}
      </View>
    </View>
  )
}
