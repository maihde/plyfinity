import express, { type Express, type Request, type Response } from 'express'
import { getAppCheck } from 'firebase-admin/app-check'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { createEngine, type Engine } from './engine'
import { ExportRateLimitError, reserveExport } from './export-quota'
import { ApiError, parseJob, parseWallboardJob } from './job'
import { MAX_CUT_JOB_BYTES } from '../shared/cut-job-yaml'
import type { CutJob } from '../shared/job'
import type { WallboardCutJob } from '../shared/wallboard'
import { addPurchases } from './purchases'

export function makeServer(engine: Engine, env: NodeJS.ProcessEnv) {
  const app = express()
  const local = env.PLYFINITY_RUN_MODE === 'local' && !env.K_SERVICE
  if (!local && (!env.PLYFINITY_APP_CHECK_APP_ID || !env.GOOGLE_CLOUD_PROJECT)) {
    throw new Error('Hosted API requires GOOGLE_CLOUD_PROJECT and PLYFINITY_APP_CHECK_APP_ID.')
  }
  const firebase = local && env.PLYFINITY_PAID_DXF !== 'true' ? undefined
    : getApps()[0] || initializeApp({ projectId: env.GOOGLE_CLOUD_PROJECT })
  const gate = new Set((env.PLYFINITY_BETA_EMAILS || '').toLowerCase().split(',').map(email => email.trim()).filter(Boolean))
  const exportQuotas = !local && !gate.size && firebase ? getFirestore(firebase) : null
  app.disable('x-powered-by')
  app.use((_, response, next) => {
    response.set('Cache-Control', 'no-store')
    response.set('X-Content-Type-Options', 'nosniff')
    next()
  })

  async function verifyUser(request: Request): Promise<DecodedIdToken> {
    const header = request.header('authorization') || ''
    if (!firebase || !header.startsWith('Bearer ')) throw new ApiError(401, 'sign_in_required', 'Sign in to continue.')
    try { return await getAuth(firebase).verifyIdToken(header.slice(7)) }
    catch { throw new ApiError(401, 'sign_in_required', 'Sign in again to continue.') }
  }

  async function verifyExport(request: Request) {
    if (local) return
    const token = request.header('X-Firebase-AppCheck')
    if (!token || !firebase) throw new ApiError(401, 'attestation_required', 'Open the PlyFinity website and retry the export.')
    try {
      const result = await getAppCheck(firebase).verifyToken(token, { consume: true })
      if (result.alreadyConsumed || result.appId !== env.PLYFINITY_APP_CHECK_APP_ID) throw new Error('Incorrect token')
    } catch {
      throw new ApiError(401, 'attestation_required', 'The export verification expired or failed. Try again.')
    }
    if (gate.size) {
      const user = await verifyUser(request)
      if (!user.email_verified || !user.email || !gate.has(user.email.toLowerCase())) {
        throw new ApiError(403, 'beta_access_required', 'This account does not have access to the closed beta.')
      }
    }
  }

  const yamlBody = express.raw({ type: 'application/yaml', limit: MAX_CUT_JOB_BYTES, inflate: false })
  function yamlFrom(request: Request): Buffer {
    if (!Buffer.isBuffer(request.body)) throw new ApiError(415, 'invalid_content_type', 'Send an application/yaml job.')
    return request.body
  }

  function jobFrom(request: Request) {
    return parseJob(yamlFrom(request))
  }

  async function exportSvg(request: Request, response: Response, job: CutJob | WallboardCutJob, filename: string) {
    await verifyExport(request)
    if (exportQuotas) await reserveExport(exportQuotas, await verifyUser(request))
    const started = Date.now()
    try {
      const result = await engine.generate(job, 'svg', AbortSignal.timeout(29_000))
      console.info(JSON.stringify({ event: 'svg_export', durationMs: Date.now() - started, result: 'ok' }))
      response.attachment(filename).type('application/zip').send(result)
    } catch (error) {
      console.info(JSON.stringify({ event: 'svg_export', durationMs: Date.now() - started,
        result: error instanceof ApiError ? error.code : 'failed' }))
      throw error
    }
  }

  app.get('/api/healthz', (_, response) => { response.json({ status: 'ready' }) })
  app.post('/api/v1/cut-jobs', yamlBody, async (request, response) => {
    await exportSvg(request, response, jobFrom(request), 'plyfinity-cut-sheets.zip')
  })
  app.post('/api/v1/wallboard-cut-jobs', yamlBody, async (request, response) => {
    const job = parseWallboardJob(yamlFrom(request))
    await exportSvg(request, response, job, 'plyfinity-wallboard-cut-sheets.zip')
  })

  if (env.PLYFINITY_PAID_DXF === 'true' && firebase) {
    addPurchases({ app, firebase, engine, env, verifyUser, verifyExport, yamlBody, jobFrom })
  }

  app.use('/api', (_request, _response, next) => next(new ApiError(404, 'not_found', 'API route not found.')))
  app.use((error: Error & { status?: number }, _request: Request, response: Response, _next: express.NextFunction) => {
    if (response.headersSent) { _next(error); return }
    if (error.status === 413 && !(error instanceof ApiError)) error = new ApiError(413, 'job_too_large', 'The request exceeds the upload limit.')
    if (error.status === 415 && !(error instanceof ApiError)) error = new ApiError(415, 'invalid_content_type', 'Send an uncompressed application/yaml job.')
    const failure = error instanceof ApiError ? error : new ApiError(500, 'internal_error', 'The request failed. Try again.')
    if (failure instanceof ExportRateLimitError) response.set('Retry-After', String(failure.retryAfter))
    if (!(error instanceof ApiError)) console.error('API request failed', error.message)
    response.status(failure.status).json({ error: { code: failure.code, message: failure.message, partId: failure.partId } })
  })
  return app
}

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT || 8080)
  const local = process.env.PLYFINITY_RUN_MODE === 'local' && !process.env.K_SERVICE
  const engine = createEngine(process.env.PLYFINITY_ENGINE_URL || (local ? 'http://127.0.0.1:8081' : ''), !local)
  const app: Express = makeServer(engine, process.env)
  const host = process.env.PLYFINITY_API_HOST || (local ? '127.0.0.1' : '0.0.0.0')
  app.listen(port, host, error => {
    if (error) {
      console.error(`Could not start the PlyFinity API on ${host}:${port}. ${error.message}`)
      process.exitCode = 1
      return
    }
    console.info(`PlyFinity API listening on ${port}`)
  })
}
