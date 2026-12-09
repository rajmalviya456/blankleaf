import { phoneStore } from '../src/features/phone/phoneStore'

type PhoneState = ReturnType<typeof phoneStore.getState>

/**
 * For a beforeEach: lets the last test's unmount step back over its history entries (two of
 * jsdom's tasks later), then starts on an entry of no sheet's with nothing on the phone's stack, as
 * a fresh page load does. `patch` resets more of the phone store.
 */
export async function freshPhoneHistory(patch: Partial<PhoneState> = {}): Promise<void> {
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], ...patch })
}
