# Deployment and release checks

## Closed beta

Use a billing-enabled Google Cloud/Firebase project with Firebase Hosting, Cloud Run, Cloud Build, Artifact Registry, and Firebase App Check enabled. Create a regional Docker repository named `plyfinity` in `us-central1`. Create runtime service accounts named `plyfinity-api` and `plyfinity-engine`. Grant Firebase App Check Token Verifier to the public API’s service account. Grant the deployment identity permission to submit builds, deploy and invoke the Firebase and Cloud Run services, and act as the runtime identities. The deploy script grants the API permission to invoke the private engine.

Register the Firebase web app, enable Google sign-in for tester accounts, and register the hosting domain for reCAPTCHA Enterprise App Check. Configure the browser variables shown in [the environment example](../.env.example) in the deployment shell. Keep the Cloud project, Firebase app, App Check site key, and Auth domain aligned.

Configure a project-scoped budget alert and verify notifications, including thresholds at 50%, 90%, and 100%. Alerts trigger notifications independently of service availability. Set log retention for the beta project and configure [registry cleanup](../infra/registry-cleanup.json) in dry-run mode. Compare its candidates against release and rollback images before enabling deletion. The policy keeps the most recent five versions per image and retains tags starting with `hold-`. Use a hold tag for any older release you still need.

```powershell
gcloud artifacts repositories set-cleanup-policies plyfinity --project $Project --location us-central1 --policy infra/registry-cleanup.json --dry-run
./infra/deploy.ps1 -Project $Project -FirebaseAppId $env:VITE_FIREBASE_APP_ID -BetaEmails $TesterEmails
```

The script builds separate images, deploys the IAM-protected engine and public API, then publishes the editor through Firebase Hosting. The developer tools use local loopback or the Compose network. The browser deploys with App Check enforcement and requires a verified tester account during the closed beta.

## Beta acceptance and rollback

1. Confirm the private engine rejects a direct unauthenticated request. Confirm the API rejects missing and reused App Check tokens. Sign in as a tester and generate cut sheets, then repeat with an account outside the allowlist.
2. Let the services go idle and confirm scale-to-zero. Record cold and warm export latency through Hosting. Check structured `svg_export` logs for failures and compare Cloud Run compute, Artifact Registry, and Hosting usage to the budget.
3. Exercise an oversized part, a saturated engine, and a timed-out job. Check for the intended status and error message. Inspect the returned ZIP after a successful retry.
4. Record the Firebase Hosting release and both Cloud Run revision names. Roll back Hosting to its prior release and restore API and engine traffic to the corresponding revisions. Repeat an export to verify compatibility.
5. Confirm the physical fit in [the architecture release gates](architecture.md), publish the matching [engine source release](../engine/README.md), and set its HTTPS URL in `VITE_ENGINE_SOURCE_URL`. Redeploy with `-PublicRelease`. Enable ads only after configuring a provider-approved script and consent process. When `VITE_AD_SCRIPT_URL` is configured, PlyFinity waits for opt-in before loading it, places its slot below the editor, and lets the user withdraw consent. Use a provider integration that targets `#plyfinity-ad` and meets the launch markets’ requirements.

## Staged engine checks

Deploy the candidate engine image with a revision tag and `--no-traffic`, keeping zero minimum instances. Use a fresh revision for each cold smoke test. Send the fixture as the first authenticated request to the tagged URL, then repeat it on the warm instance. Run both `engine/fixtures/mixed-drawers.yaml` and `engine/fixtures/gridfinity-shelves.yaml`. Verify that each result fits within the API's 23-second upstream request budget and that its ZIP contains the expected sheet and part counts and candidate source revision.

After the export tests, check `GET /v1/health` for the same engine revision. Health probes can start the engine, so run them after the cold export. Cloud Run reserves some paths ending in `z`. In Cloud Logging, correlate startup events and request latency with the engine's `fabrication_export` entries for generation and packing timings and timeout errors. Record the tagged revision and the existing production revisions before promoting the candidate.

## Public beta export quotas

Enable both Google and Anonymous providers in Firebase Authentication. Create the default Firestore database in Native mode and grant the API runtime service account `roles/datastore.user`. Deploy the deny-all client rules in `infra/firestore.rules`. Configure Firestore TTL for the `expiresAt` field of the `exportQuotas` collection group to clean up expired quota documents.

Each valid public SVG export reserves a slot in Firestore after App Check and before fabrication. Guests use a Firebase anonymous account that persists in their browser. All Firebase users receive the 1-per-minute and 5-per-hour limits unless their token verifies a Google sign-in and verified email. Verified Google users receive 3 starts per minute and 20 per hour. Both windows roll per Firebase UID. A failed fabrication still consumes the reserved slot. Local mode skips cloud authentication and quotas.

Before opening exports, exercise the guest and Google limits through the hosted site and verify the guest sign-in prompt, retry time, and that a denied request never reaches the engine. Monitor quota rejections and App Check failures alongside export usage and spend. An anonymous UID is tied to its browser session data. The Cloud Run instance limits bound concurrent fabrication when traffic comes from many accounts.

## Paid DXF

Deploy the deny-all client Firestore rules, enable Firebase Auth, and configure a private Cloud Storage bucket with public access prevention and uniform bucket-level access. Grant the API service account Firestore access and access limited to the purchase bucket. Store Stripe’s secret key and webhook signing secret in Secret Manager as `plyfinity-stripe-key` and `plyfinity-stripe-webhook`, and grant the API identity access to those secrets individually.

Create a one-time Stripe price. Use Stripe test mode to register this API’s `/api/v1/stripe/webhook` through the direct Cloud Run URL for the signed events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, and `charge.refunded`. Use the deployment parameters `-PurchaseBucket`, `-PublicOrigin`, and `-StripePriceId` to enable the paid flow. Start with test-mode prices and keys.

The API generates and privately stores the exact DXF before checkout. The verified webhook grants entitlement to the signed-in owner after settlement, and a full refund revokes access. Preserve paid bucket objects long term. Before switching to live Stripe keys, validate delayed settlement, repeated deliveries, failures, refunds, cross-account denial, and identical re-downloads. Review retention for abandoned checkout artifacts separately from paid orders.
