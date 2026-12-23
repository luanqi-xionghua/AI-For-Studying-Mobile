import { createMobileMaterialsClient } from '../core/client.ts'
import { createMaterialsState } from './state.ts'

export const mobileClient = createMobileMaterialsClient()

export const materials = createMaterialsState({
  client: mobileClient,
  storage: typeof localStorage === 'undefined' ? null : localStorage,
  now: () => Date.now(),
})
