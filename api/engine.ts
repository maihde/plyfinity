import { GoogleAuth } from 'google-auth-library'
import type { CutJob } from '../shared/job'
import type { WallboardCutJob } from '../shared/wallboard'
import { ApiError, engineYaml } from './job'

const MAX_ARCHIVE = 12 * 1024 * 1024
const auth = new GoogleAuth()

export function createEngine(url: string, useIam: boolean) {
  const audience = new URL(url).origin

  async function request(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers)
    try {
      if (useIam) {
        const client = await auth.getIdTokenClient(audience)
        const iam = await client.getRequestHeaders()
        const bearer = iam.get('authorization')
        if (!bearer) throw new Error('Cloud Run identity is unavailable')
        headers.set('Authorization', bearer)
      }
      const response = await fetch(new URL(path, audience), { ...options, headers,
        signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(23_000)]) : AbortSignal.timeout(23_000) })
      if (!response.ok) {
        const data = response.headers.get('content-type')?.startsWith('application/json') ? await response.json() : null
        if ([400, 413, 415, 422, 503, 504].includes(response.status) && data?.error?.code) {
          throw new ApiError(response.status, data.error.code, data.error.message, data.error.partId)
        }
        throw new Error(`Engine responded ${response.status}`)
      }
      return response
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
        throw new ApiError(504, 'job_timed_out', 'The fabrication service timed out. Try a smaller job.')
      }
      console.error('Fabrication request failed', error instanceof Error ? error.message : 'unknown error')
      throw new ApiError(502, 'engine_unavailable', 'The fabrication service is unavailable. Try again in a moment.')
    }
  }

  return {
    async generate(job: CutJob | WallboardCutJob, format: 'svg' | 'dxf', signal?: AbortSignal) {
      const response = await request(`/v1/cut-jobs?format=${format}`, {
        method: 'POST', headers: { 'Content-Type': 'application/yaml' }, body: engineYaml(job), signal,
      })
      if (response.headers.get('content-type') !== 'application/zip' || !response.body) {
        throw new ApiError(502, 'invalid_export', 'The fabrication service returned an unexpected file.')
      }
      const stream = response.body.getReader()
      const chunks = []
      let total = 0
      try {
        while (true) {
          const { value, done } = await stream.read()
          if (done) break
          total += value.length
          if (total > MAX_ARCHIVE) {
            await stream.cancel()
            throw new ApiError(413, 'job_too_large', 'The output exceeds the 12 MiB download limit.')
          }
          chunks.push(value)
        }
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError(504, 'job_timed_out', 'The fabrication service did not complete the download.')
      }
      return Buffer.concat(chunks, total)
    },
    async revision() {
      const response = await request('/v1/health')
      return (await response.json()).revision as string
    },
  }
}

export type Engine = ReturnType<typeof createEngine>
