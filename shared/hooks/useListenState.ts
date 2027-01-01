import { useSyncExternalStore } from 'react'
import type { Listener, ListenState } from '../listen.ts'

const IDLE: ListenState = {
  book: null,
  phase: 'idle',
  error: null,
  playing: false,
  buffering: false,
  position: 0,
  rate: 1,
  sleep: null,
  undo: null,
}
const none = () => () => undefined
const idle = () => IDLE

/** The state of the audiobook player, or an idle one without a player (no plugin, signed out, TV). */
export function useListenState(listener: Listener | null): ListenState {
  return useSyncExternalStore(listener?.subscribe ?? none, listener?.getState ?? idle)
}
