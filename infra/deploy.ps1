#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Project,
    [Parameter(Mandatory)] [string] $FirebaseAppId,
    [string[]] $BetaEmails = @(),
    [switch] $PublicRelease,
    [string] $PurchaseBucket,
    [string] $PublicOrigin,
    [string] $StripePriceId
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$region = 'us-central1'
$repository = 'plyfinity'
$engine = 'plyfinity-engine'
$api = 'plyfinity-api'
$apiIdentity = "plyfinity-api@$Project.iam.gserviceaccount.com"
$engineIdentity = "plyfinity-engine@$Project.iam.gserviceaccount.com"
$root = Split-Path -Parent $PSScriptRoot
$payments = [bool]$PurchaseBucket
if ($PublicRelease -eq [bool]$BetaEmails.Count) { throw 'Specify either beta email addresses or -PublicRelease.' }
if ($payments -and (!$PublicOrigin -or !$StripePriceId)) { throw 'Paid DXF requires the public origin and Stripe price ID.' }
foreach ($tool in 'gcloud','firebase','npm','git') { $null = Get-Command $tool -ErrorAction Stop }

Push-Location -LiteralPath $root
try {
    if (git status --porcelain) { throw 'Commit the release sources so the image and corresponding source are traceable.' }
    $version = (git rev-parse HEAD).Trim()
    $registry = "$region-docker.pkg.dev/$Project/$repository"
    $engineImage = "${registry}/${engine}:$version"
    $apiImage = "${registry}/${api}:$version"

    $env:VITE_CLOSED_BETA = (![bool]$PublicRelease).ToString().ToLowerInvariant()
    $env:VITE_PAID_DXF = $payments.ToString().ToLowerInvariant()
    if ($env:VITE_FIREBASE_APP_ID -ne $FirebaseAppId -or !$env:VITE_RECAPTCHA_SITE_KEY -or $env:VITE_FIREBASE_PROJECT_ID -ne $Project -or !$env:VITE_FIREBASE_API_KEY) {
        throw 'Set the matching VITE Firebase app and reCAPTCHA variables before deploying.'
    }
    if ((!$PublicRelease -or $payments) -and !$env:VITE_FIREBASE_AUTH_DOMAIN) { throw 'Set the Firebase Auth domain for sign-in.' }
    if ($PublicRelease -and $env:VITE_ENGINE_SOURCE_URL -notmatch '^https://') { throw 'Set VITE_ENGINE_SOURCE_URL to the matching published engine release.' }
    if (!$PublicRelease -and $env:VITE_AD_SCRIPT_URL) { throw 'Disable ads during the closed beta.' }
    npm ci
    npm run check
    npm test
    npm run build

    gcloud builds submit engine --tag $engineImage --project $Project --region $region
    gcloud run deploy $engine --image $engineImage --project $Project --region $region --service-account $engineIdentity --no-allow-unauthenticated `
      --cpu 1 --memory 1Gi --cpu-throttling --min 0 --max 3 --concurrency 1 --timeout 25s --set-env-vars "PLYFINITY_ENGINE_REVISION=$version"
    gcloud run services add-iam-policy-binding $engine --project $Project --region $region --member "serviceAccount:$apiIdentity" --role roles/run.invoker
    $engineUrl = (gcloud run services describe $engine --project $Project --region $region --format 'value(status.url)').Trim()

    gcloud builds submit . --tag $apiImage --project $Project --region $region
    $variables = "^|^GOOGLE_CLOUD_PROJECT=$Project|PLYFINITY_ENGINE_URL=$engineUrl|PLYFINITY_APP_CHECK_APP_ID=$FirebaseAppId"
    $variables += "|PLYFINITY_BETA_EMAILS=$($BetaEmails -join ',')|PLYFINITY_PAID_DXF=$($payments.ToString().ToLowerInvariant())"
    $secrets = @('--clear-secrets')
    if ($payments) {
        $variables += "|PLYFINITY_PURCHASE_BUCKET=$PurchaseBucket|PLYFINITY_PUBLIC_ORIGIN=$PublicOrigin|STRIPE_DXF_PRICE_ID=$StripePriceId"
        $secrets = @('--set-secrets', 'STRIPE_SECRET_KEY=plyfinity-stripe-key:latest,STRIPE_WEBHOOK_SECRET=plyfinity-stripe-webhook:latest')
    }
    gcloud run deploy $api --image $apiImage --project $Project --region $region --service-account $apiIdentity --allow-unauthenticated `
      --cpu 1 --memory 512Mi --cpu-throttling --min 0 --max 3 --concurrency 8 --timeout 30s --set-env-vars $variables @secrets
    firebase deploy --only hosting --project $Project
} finally {
    Pop-Location
}
