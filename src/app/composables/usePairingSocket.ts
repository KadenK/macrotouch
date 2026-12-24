import { getCurrentInstance, onBeforeUnmount, reactive, readonly } from 'vue'
import { leaveIfCertificateRefused, masterSocketUrl } from '~/composables/useWebSocket'
import type { ClientToMasterMessage, MasterToClientMessage, ProtocolErrorCode } from '~~/packages/shared/protocol'
import type { PairableRole } from '~~/packages/shared/types/device'

export type PairingPhase = 'idle' | 'sending' | 'pending' | 'choices' | 'done' | 'failed'

/**
 * A socket for the pages that run before this browser is paired.
 *
 * It is separate from the main connection: it carries no `hello`, so the master
 * only accepts the claim and pair messages on it. A claim or pairing ends in a
 * one-time ticket, which {@link completeTicket} trades for the device cookie.
 */
export const usePairingSocket = () => {
  const state = reactive({
    phase: 'idle' as PairingPhase,
    requestId: '',
    /** Epoch milliseconds when the pending request times out. */
    expiresAt: 0,
    choices: [] as number[],
    /** Set once a claim or pairing succeeded. Pass it to `completeTicket`. */
    ticket: '',
    error: null as { code: ProtocolErrorCode; message: string } | null,
  })

  let socket: WebSocket | null = null
  const queued: ClientToMasterMessage[] = []

  function reset() {
    state.phase = 'idle'
    state.requestId = ''
    state.expiresAt = 0
    state.choices = []
    state.ticket = ''
    state.error = null
  }

  function fail(code: ProtocolErrorCode, message: string) {
    state.error = { code, message }
    state.phase = 'failed'
  }

  function onMessage(data: MasterToClientMessage) {
    switch (data.type) {
      case 'claimed':
        state.ticket = data.ticket
        state.phase = 'done'
        break
      case 'pair-pending':
        state.requestId = data.requestId
        state.expiresAt = data.expiresAt
        state.phase = 'pending'
        break
      case 'pair-choices':
        state.requestId = data.requestId
        state.choices = data.choices
        state.phase = 'choices'
        break
      case 'pair-result':
        if (data.ok && data.ticket) {
          state.ticket = data.ticket
          state.phase = 'done'
        } else if (!state.error) {
          fail('pair-failed', 'Pairing was not completed.')
        }
        break
      case 'error':
        fail(data.error.code, data.error.message)
        break
    }
  }

  function open() {
    if (socket) return
    const ws = new WebSocket(masterSocketUrl())
    socket = ws
    let opened = false
    ws.onopen = () => {
      opened = true
      for (const message of queued.splice(0)) ws.send(JSON.stringify(message))
    }
    ws.onmessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as MasterToClientMessage
        if (data && typeof data === 'object' && 'type' in data) onMessage(data)
      } catch {
        // Not for us.
      }
    }
    ws.onclose = () => {
      socket = null
      if (!opened) void leaveIfCertificateRefused()
      // Closed with the request still open: the master went away or timed out.
      if (state.phase === 'sending' || state.phase === 'pending' || state.phase === 'choices') {
        fail('pair-failed', 'The connection to the computer was lost.')
      }
    }
  }

  function send(message: ClientToMasterMessage) {
    open()
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    else queued.push(message)
  }

  /** Submit the setup code. Accepts `XXXX-XXXX` in any case. */
  function claim(code: string) {
    reset()
    state.phase = 'sending'
    send({ type: 'claim', code: code.trim() })
  }

  function requestPairing(role: PairableRole, label: string) {
    reset()
    state.phase = 'sending'
    send({ type: 'pair-request', role, label })
  }

  function answer(requestId: string, choice: number) {
    state.phase = 'sending'
    send({ type: 'pair-answer', requestId, choice })
  }

  /** Trade a ticket for the device cookie. Throws with a message fit to show. */
  async function completeTicket(ticket: string): Promise<void> {
    let response: Response
    try {
      response = await fetch('/api/pair/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ ticket }),
      })
    } catch {
      throw new Error('Could not reach the computer to finish pairing.')
    }
    if (response.ok) return
    const { error } = (await response.json().catch(() => ({}))) as { error?: string }
    if (error === 'bad-origin')
      throw new Error('This page is not being served by the MacroTouch computer, so it refused to finish pairing.')
    throw new Error('The pairing expired before it finished. Please try again.')
  }

  function close() {
    queued.length = 0
    const ws = socket
    socket = null
    ws?.close()
  }

  if (getCurrentInstance()) onBeforeUnmount(close)

  return { state: readonly(state), claim, requestPairing, answer, completeTicket, reset, close }
}
