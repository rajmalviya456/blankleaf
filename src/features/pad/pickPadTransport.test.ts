import { afterEach, describe, expect, it, vi } from 'vitest'

const made = vi.hoisted(() => ({ peer: 0, channel: [] as (string | undefined)[] }))
vi.mock('../share/peerTransport', () => ({
  createPeerTransport: () => {
    made.peer++
    return { kind: 'peer' }
  },
}))
vi.mock('../share/channelTransport', () => ({
  createChannelTransport: (name?: string) => {
    made.channel.push(name)
    return { kind: 'channel' }
  },
}))

import { TRANSPORT_FLAG } from '../share/pickTransport'
import { pickPadTransport } from './pickPadTransport'

afterEach(() => {
  localStorage.removeItem(TRANSPORT_FLAG)
  made.peer = 0
  made.channel = []
})

describe('pickPadTransport', () => {
  it('uses PeerJS normally', () => {
    expect(pickPadTransport()).toEqual({ kind: 'peer' })
    expect(made.peer).toBe(1)
  })

  it('keeps pads inside the browser when the share transport flag says channel', () => {
    localStorage.setItem(TRANSPORT_FLAG, 'channel')
    expect(pickPadTransport()).toEqual({ kind: 'channel' })
    // Its own channel, apart from the shares' test channel.
    expect(made.channel).toEqual(['blankleaf-pad-test'])
  })

  it('falls back to PeerJS when storage can’t be read', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(pickPadTransport()).toEqual({ kind: 'peer' })
    get.mockRestore()
  })
})
