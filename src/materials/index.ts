import { createMobileMaterialsClient } from '../core/client.ts'
import { postJson } from '../core/platform.ts'
import { completeAi } from '../ai/client.ts'
import { discoverTimeouts, rerankMaterials, rewriteQuery } from '../ai/materials.ts'
import { effectiveEffort } from '../ai/providers.ts'
import { aiAvailability, loadMobileAiSettings } from '../ai/settings.ts'
import { createMaterialsState } from './state.ts'

export const mobileClient = createMobileMaterialsClient()

export const materials = createMaterialsState({
  client: mobileClient,
  storage: typeof localStorage === 'undefined' ? null : localStorage,
  now: () => Date.now(),
  rerankAvailable: () => aiAvailability(loadMobileAiSettings()),
  rewrite: async (input, signal) => {
    const ai = loadMobileAiSettings()
    const effort = effectiveEffort(ai.provider, ai.model, ai.effort)
    const { rewrite } = discoverTimeouts(effort)
    return rewriteQuery(input, {
      signal,
      timeoutMs: rewrite,
      complete: options => completeAi(ai, options, postJson),
    })
  },
  rerank: async (input, signal) => {
    const ai = loadMobileAiSettings()
    const effort = effectiveEffort(ai.provider, ai.model, ai.effort)
    const { rerank } = discoverTimeouts(effort)
    return rerankMaterials(input, {
      signal,
      timeoutMs: rerank,
      model: ai.model,
      complete: options => completeAi(ai, options, postJson),
    })
  },
})
