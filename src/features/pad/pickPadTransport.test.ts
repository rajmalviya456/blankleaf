import { afterEach, describe, expect, it, vi } from 'vitest'

const made = vi.hoisted(() => ({ peer: 0, channel: [] as (string | undefined)[], bridge: 0 }))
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

vi.mock('./bridgeTransport', () => ({
  createBridgeTransport: () => {
    made.bridge++
    return {
      host: async (id: string) => ({ kind: 'bridge-host', id }),
      connect: async (id: string) => ({ kind: 'bridge-conn', id }),
    }
  },
}))

import { TRANSPORT_FLAG } from '../share/pickTransport'
import { pickPadTransport } from './pickPadTransport'

afterEach(() => {
  localStorage.removeItem(TRANSPORT_FLAG)
  made.peer = 0
  made.channel = []
  made.bridge = 0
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

  it('relays pads between browser contexts when the flag says bridge, loading it on first use', async () => {
    localStorage.setItem(TRANSPORT_FLAG, 'bridge')
    const t = pickPadTransport()
    expect(made.bridge).toBe(0)
    expect(await t.host('slot-0', () => {})).toEqual({ kind: 'bridge-host', id: 'slot-0' })
    expect(await t.connect('slot-1')).toEqual({ kind: 'bridge-conn', id: 'slot-1' })
    // One transport, made once.
    expect(made.bridge).toBe(1)
    expect(made.peer).toBe(0)
    expect(made.channel).toEqual([])
  })

  it('falls back to PeerJS when storage can’t be read', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(pickPadTransport()).toEqual({ kind: 'peer' })
    get.mockRestore()
  })
})
