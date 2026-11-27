import { createHash, randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Storage } from '@google-cloud/storage'
import express, { type Express, type Request, type RequestHandler } from 'express'
import type { App } from 'firebase-admin/app'
import type { DecodedIdToken } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { strFromU8, unzipSync } from 'fflate'
import Stripe from 'stripe'
import type { CutJob } from '../shared/job'
import type { Engine } from './engine'
import { ApiError, engineYaml } from './job'
import { nextStatus, type PaymentSignal, type PurchaseStatus } from './payment-state'

type Purchase = {
  uid: string
  status: PurchaseStatus
  attempt: string
  leaseUntil: number
  engineRevision: string
  sessionId?: string
  object?: string
  generation?: string
  createdAt: number
}

type Dependencies = {
  app: Express
  firebase: App
  engine: Engine
  env: NodeJS.ProcessEnv
  verifyUser: (request: Request) => Promise<DecodedIdToken>
  verifyExport: (request: Request) => Promise<void>
  yamlBody: RequestHandler
  jobFrom: (request: Request) => CutJob
}

export function addPurchases({ app, firebase, engine, env, verifyUser, verifyExport, yamlBody, jobFrom }: Dependencies) {
  const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_DXF_PRICE_ID, PLYFINITY_PURCHASE_BUCKET, PLYFINITY_PUBLIC_ORIGIN } = env
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET || !STRIPE_DXF_PRICE_ID || !PLYFINITY_PURCHASE_BUCKET || !PLYFINITY_PUBLIC_ORIGIN) {
    throw new Error('Paid DXF requires the Stripe keys and price, a private purchase bucket, and the public editor origin.')
  }
  const origin = new URL(PLYFINITY_PUBLIC_ORIGIN).origin
  const stripe = new Stripe(STRIPE_SECRET_KEY, { timeout: 7000, maxNetworkRetries: 1 })
  const db = getFirestore(firebase)
  const purchases = db.collection('plyfinityPurchases')
  const events = db.collection('plyfinityPaymentEvents')
  const bucket = new Storage({ projectId: env.GOOGLE_CLOUD_PROJECT }).bucket(PLYFINITY_PURCHASE_BUCKET)

  app.post('/api/v1/purchases', yamlBody, async (request, response) => {
    const job = jobFrom(request)
    await verifyExport(request)
    const user = await verifyUser(request)
    const revision = await engine.revision()
    const purchaseId = createHash('sha256').update(JSON.stringify([user.uid, revision, engineYaml(job)])).digest('hex')
    const reference = purchases.doc(purchaseId)
    const previous = (await reference.get()).data() as Purchase | undefined
    if (previous?.status === 'pending' && previous.sessionId) {
      const pending = await stripe.checkout.sessions.retrieve(previous.sessionId)
      if (pending.status === 'open' && pending.url) { response.json({ url: pending.url }); return }
      if (pending.status === 'complete') throw new ApiError(409, 'purchase_pending', 'This payment is processing. Check Purchases.')
      await db.runTransaction(async transaction => {
        const current = (await transaction.get(reference)).data() as Purchase | undefined
        if (current?.status === 'pending' && current.sessionId === previous.sessionId) transaction.update(reference, { status: 'failed' })
      })
    }
    const attempt = randomUUID()
    await db.runTransaction(async transaction => {
      const current = (await transaction.get(reference)).data() as Purchase | undefined
      if (current?.status === 'paid') throw new ApiError(409, 'already_purchased', 'This file is available in Purchases.')
      if (current?.status === 'refunded') throw new ApiError(409, 'purchase_refunded', 'This cut job was refunded.')
      if (current?.status === 'pending' || (current?.status === 'preparing' && current.leaseUntil > Date.now())) {
        throw new ApiError(409, 'purchase_pending', 'This checkout is being prepared. Try again in a moment.')
      }
      const reservation: Purchase = { uid: user.uid, status: 'preparing', attempt, leaseUntil: Date.now() + 120_000,
        engineRevision: revision, createdAt: current?.createdAt || Date.now() }
      transaction.set(reference, reservation)
    })
    let sessionCreated = false
    try {
      const artifact = await engine.generate(job, 'dxf')
      const manifest = JSON.parse(strFromU8(unzipSync(new Uint8Array(artifact), {
        filter: file => file.name === 'manifest.json',
      })['manifest.json']))
      if (manifest.engineRevision !== revision || manifest.format !== 'dxf') {
        throw new ApiError(503, 'engine_changed', 'The fabrication engine just updated. Restart checkout.')
      }
      const object = `purchases/${purchaseId}/${attempt}.zip`
      const file = bucket.file(object)
      await file.save(artifact, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'application/zip', cacheControl: 'private, no-store' } })
      const [metadata] = await file.getMetadata()
      if (!metadata.generation) throw new Error('Purchased artifact generation is missing.')
      await reference.update({ object, generation: String(metadata.generation) })

      const identifiers = { purchaseId, attempt }
      const session = await stripe.checkout.sessions.create({
        mode: 'payment', line_items: [{ price: STRIPE_DXF_PRICE_ID, quantity: 1 }],
        success_url: `${origin}/?purchase=${purchaseId}`, cancel_url: `${origin}/`,
        client_reference_id: purchaseId, metadata: identifiers, payment_intent_data: { metadata: identifiers },
        customer_email: user.email, expires_at: Math.floor(Date.now() / 1000) + 2100,
      }, { idempotencyKey: `plyfinity-${attempt}` })
      sessionCreated = true
      if (!session.url) throw new Error('Stripe returned no checkout URL.')
      await db.runTransaction(async transaction => {
        const current = (await transaction.get(reference)).data() as Purchase
        if (current.attempt !== attempt) throw new ApiError(409, 'purchase_pending', 'A newer checkout is being prepared.')
        transaction.update(reference, { sessionId: session.id, ...(current.status === 'preparing' ? { status: 'pending' } : {}) })
      })
      response.json({ url: session.url })
    } catch (error) {
      if (!sessionCreated) await db.runTransaction(async transaction => {
        const current = (await transaction.get(reference)).data() as Purchase | undefined
        if (current?.status === 'preparing' && current.attempt === attempt) transaction.update(reference, { status: 'failed' })
      })
      throw error
    }
  })

  app.get('/api/v1/purchases', async (request, response) => {
    const user = await verifyUser(request)
    const entries = await purchases.where('uid', '==', user.uid).limit(100).get()
    const items = entries.docs.map(doc => ({ id: doc.id, status: doc.get('status'), createdAt: doc.get('createdAt') }))
    response.json({ items: items.sort((left, right) => right.createdAt - left.createdAt) })
  })

  app.get('/api/v1/purchases/:id/download', async (request, response) => {
    const user = await verifyUser(request)
    const id = request.params.id
    const item = typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
      ? (await purchases.doc(id).get()).data() as Purchase | undefined : undefined
    if (!item || item.uid !== user.uid || item.status !== 'paid' || !item.object || !item.generation) {
      throw new ApiError(404, 'download_unavailable', 'This purchase is unavailable.')
    }
    response.attachment('plyfinity-dxf.zip').type('application/zip')
    await pipeline(bucket.file(item.object, { generation: item.generation }).createReadStream(), response)
  })

  app.post('/api/v1/stripe/webhook', express.raw({ type: 'application/json', limit: '256kb', inflate: false }), async (request, response) => {
    let event: Stripe.Event
    try { event = stripe.webhooks.constructEvent(request.body, request.header('stripe-signature') || '', STRIPE_WEBHOOK_SECRET) }
    catch { throw new ApiError(400, 'invalid_webhook', 'Stripe signature verification failed.') }
    let signal: PaymentSignal | undefined
    let metadata: Stripe.Metadata | null = null
    let sessionId: string | undefined
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const session = event.data.object
        if (session.mode === 'payment' && session.client_reference_id === session.metadata?.purchaseId) {
          metadata = session.metadata
          sessionId = session.id
          signal = session.payment_status === 'paid' ? 'settled'
            : event.type === 'checkout.session.async_payment_failed' || event.type === 'checkout.session.expired' ? 'failed' : undefined
        }
        break
      }
      case 'charge.refunded': {
        const charge = event.data.object
        if (charge.refunded && typeof charge.payment_intent === 'string') {
          metadata = (await stripe.paymentIntents.retrieve(charge.payment_intent)).metadata
          signal = 'refunded'
        }
        break
      }
    }
    if (signal && metadata && /^[a-f0-9]{64}$/.test(metadata.purchaseId || '') && metadata.attempt) {
      const purchaseRef = purchases.doc(metadata.purchaseId)
      const eventRef = events.doc(event.id)
      const attempt = metadata.attempt
      const next = signal
      await db.runTransaction(async transaction => {
        if ((await transaction.get(eventRef)).exists) return
        const item = (await transaction.get(purchaseRef)).data() as Purchase | undefined
        if (item?.attempt === attempt && (!sessionId || !item.sessionId || item.sessionId === sessionId)) {
          if (next === 'settled' && (!item.object || !item.generation)) throw new Error('Purchase artifact is missing.')
          transaction.update(purchaseRef, { status: nextStatus(item.status, next), updatedAt: FieldValue.serverTimestamp() })
        }
        transaction.create(eventRef, { processedAt: FieldValue.serverTimestamp() })
      })
    }
    response.json({ received: true })
  })
}
