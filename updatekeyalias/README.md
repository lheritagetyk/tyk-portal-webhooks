# Tyk Portal Webhook - Update Key Alias

This webhook automatically updates the Tyk key alias with the application name when a new credential is registered.

## Overview

When a `CredentialRegistered` event is received from Tyk Portal, this webhook:
1. Gets the app name from the Portal API
2. Retrieves the credential/key hash from the Portal API
3. Updates the key alias in Tyk Dashboard using the app name

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Set these environment variables (or update the defaults in `server-update-alias.js`):

```bash
export PORT=8900
export TYK_PORTAL_BASE_URL="http://tyk-portal.localhost:3100"
export TYK_PORTAL_ADMIN_API_KEY="your-portal-api-key"
export TYK_DASHBOARD_URL="http://localhost:3000"
export TYK_DASHBOARD_API_KEY="your-dashboard-api-key"
```

### 3. Run the Webhook

```bash
npm start
# or
node server-update-alias.js
```

## Registering the Webhook in Tyk Portal

1. Go to Portal Admin UI
2. Navigate to **Webhooks** (or **Settings** → **Webhooks**)
3. Create a new webhook with:
   - **Name**: Update Key Alias
   - **Event Type**: **New Credential Registration** (this is the UI name; the event value is `CredentialRegistered`)
   - **URL**: `http://your-server:8900/webhooks/tyk`
   - **Method**: `POST`

## Supported Events

- **New Credential Registration** - UI name for `CredentialRegistered` event
  - Has credential ID directly in the payload
  - This is the only event supported by this webhook

## API Endpoints

- `POST /webhooks/tyk` - Main webhook endpoint
- `HEAD /webhooks/tyk` - Connectivity check
- `GET /healthz` - Health check

## How It Works

1. Portal sends `CredentialRegistered` event with:
   - `Message.ID` - Credential ID
   - `Message.AppID` - Application ID
   - `Message.AccessRequestID` - Access Request ID

2. Webhook fetches:
   - App name from `/portal-api/apps/{appID}`
   - Credential key hash from `/portal-api/apps/{appID}/access-requests/{accessRequestID}/credentials/{credentialID}`

3. Webhook updates:
   - Key alias via Dashboard API: `PUT /api/keys/{keyHash}?hashed=1`

## Troubleshooting

Check the console logs for detailed information about:
- Which endpoints are being called
- What data is received
- Any errors encountered

The webhook includes extensive logging to help debug issues.

