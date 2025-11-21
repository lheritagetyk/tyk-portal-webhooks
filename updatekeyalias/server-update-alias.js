// server-update-alias.js
// A webhook that updates Tyk key alias when a new credential is registered
// Uses the appName from the Portal and updates the key alias via Dashboard API
// Handles: CredentialRegistered event (UI: "New Credential Registration")

import express from "express";

// ----------------------
// Config (via env vars)
// ----------------------
const {
  PORT = 8900,

  // Tyk Portal Admin API
  TYK_PORTAL_BASE_URL = "http://tyk-portal.localhost:3100",
  TYK_PORTAL_ADMIN_API_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJQcm92aWRlciI6Im5vbmUiLCJVc2VySUQiOiIkMmEkMTAkclhSVjhtSlFBYURtZU52cWMwbUtOT1NiVm9aMzVudEs4UzFJUm9pLng5Tms1L3dwVlZzbnEifQ.wAsjMCm9sTmQXfvZD8On31nW7v7W6aM2hBkHgvkHZ1c",

  // Tyk Dashboard API
  TYK_DASHBOARD_URL = "http://localhost:3000",
  TYK_DASHBOARD_API_KEY = "288d170386c44849723a5b61a8f287be",
} = process.env;

const app = express();
app.use(express.json({ limit: "1mb" }));

// ----------------------
// Helpers
// ----------------------

/**
 * Get app name from Portal API using AppID
 */
async function getAppNameFromPortal(appID) {
  console.log(`Fetching app name for AppID: ${appID}`);
  
  const url = `${TYK_PORTAL_BASE_URL}/portal-api/apps/${appID}`;
  
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": TYK_PORTAL_ADMIN_API_KEY,
        "Content-Type": "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch app: ${response.status} ${response.statusText}`);
    }

    const appData = await response.json();
    const appName = appData.Name;
    
    console.log(`App name retrieved: ${appName}`);
    return appName;
  } catch (error) {
    console.error(`Error fetching app name: ${error.message}`);
    throw error;
  }
}

/**
 * Get credential using simple endpoint (fallback if full path doesn't work)
 */
async function getKeyFromCredentialIDSimple(credentialID) {
  console.log(`Fetching key using simple endpoint for CredentialID: ${credentialID}`);
  
  const url = `${TYK_PORTAL_BASE_URL}/portal-api/credentials/${credentialID}`;
  
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": TYK_PORTAL_ADMIN_API_KEY,
        "Content-Type": "application/json"
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to fetch credential: ${response.status} ${errorText}`);
    }

    const credentialData = await response.json();
    
    const key = credentialData.CredentialHash || credentialData.credential_hash ||
                credentialData.Credential || credentialData.credential ||
                credentialData.key || credentialData.Key;
    
    if (!key) {
      throw new Error("No key found in credential data");
    }
    
    return key;
  } catch (error) {
    console.error(`Error fetching key from credential (simple): ${error.message}`);
    throw error;
  }
}

/**
 * Get key from credential ID
 * Portal API endpoint: /apps/{app_id}/access-requests/{access_request_id}/credentials/{credential_id}
 */
async function getKeyFromCredentialID(credentialID, appID, accessRequestID) {
  console.log(`Fetching key for CredentialID: ${credentialID}, AppID: ${appID}, AccessRequestID: ${accessRequestID}`);
  
  // Try the full path first (most reliable)
  let url = `${TYK_PORTAL_BASE_URL}/portal-api/apps/${appID}/access-requests/${accessRequestID}/credentials/${credentialID}`;
  
  try {
    let response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": TYK_PORTAL_ADMIN_API_KEY,
        "Content-Type": "application/json"
      }
    });

    // If that fails, try the simpler endpoint
    if (!response.ok && response.status === 404) {
      console.log(`Trying alternative credential endpoint...`);
      url = `${TYK_PORTAL_BASE_URL}/portal-api/credentials/${credentialID}`;
      response = await fetch(url, {
        method: "GET",
        headers: {
          "Authorization": TYK_PORTAL_ADMIN_API_KEY,
          "Content-Type": "application/json"
        }
      });
    }

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to fetch credential: ${response.status} ${errorText}`);
    }

    const credentialData = await response.json();
    console.log(`Credential data received:`, JSON.stringify({
      hasCredentialHash: !!credentialData.CredentialHash,
      hasCredential: !!credentialData.Credential,
      hasKey: !!credentialData.key,
      AccessRequestID: credentialData.AccessRequestID,
      fields: Object.keys(credentialData)
    }));
    
    // Prefer CredentialHash (shorter hash) over full Credential
    // CredentialHash is what we need for Dashboard API with hashed=1
    const key = credentialData.CredentialHash || credentialData.credential_hash ||
                credentialData.Credential || credentialData.credential ||
                credentialData.key || credentialData.Key;
    
    if (!key) {
      console.error("Credential data structure:", JSON.stringify(credentialData, null, 2));
      throw new Error("No key found in credential data. Available fields: " + Object.keys(credentialData).join(", "));
    }
    
    console.log(`Key retrieved from credential (type: ${key.length <= 32 ? 'hash' : 'full key'}, length: ${key.length})`);
    return key;
  } catch (error) {
    console.error(`Error fetching key from credential: ${error.message}`);
    throw error;
  }
}

/**
 * Determine if we should use hashed=1 parameter
 * Short hashes (typically 16-32 chars) need hashed=1
 * Full keys (longer) can be used directly
 */
function shouldUseHashed(key) {
  // If it's a short hash (typically 16-32 characters), use hashed=1
  // Full keys are usually much longer (40+ characters)
  return key && key.length <= 32;
}

/**
 * Get current key data from Dashboard API
 */
async function getKeyData(keyHash) {
  const useHashed = shouldUseHashed(keyHash);
  const url = useHashed 
    ? `${TYK_DASHBOARD_URL}/api/keys/${keyHash}?hashed=1`
    : `${TYK_DASHBOARD_URL}/api/keys/${keyHash}`;
  
  console.log(`Fetching key data for ${useHashed ? 'hash' : 'key'}: ${keyHash.substring(0, 16)}...`);
  
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": TYK_DASHBOARD_API_KEY,
        "Content-Type": "application/json"
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to fetch key: ${response.status} ${errorText}`);
    }

    const keyData = await response.json();
    console.log(`Key data retrieved successfully`);
    return keyData;
  } catch (error) {
    console.error(`Error fetching key data: ${error.message}`);
    throw error;
  }
}

/**
 * Fix null values in access_rights to empty arrays (required by Dashboard API)
 */
function fixNullValues(data) {
  if (data.access_rights) {
    const fixed = { ...data };
    fixed.access_rights = Object.entries(data.access_rights).reduce((acc, [apiId, accessRight]) => {
      acc[apiId] = {
        ...accessRight,
        versions: accessRight.versions || [],
        allowed_urls: accessRight.allowed_urls || []
      };
      return acc;
    }, {});
    return fixed;
  }
  return data;
}

/**
 * Update key alias using Dashboard API
 */
async function updateKeyAlias(keyHash, newAlias) {
  console.log(`Updating key alias to: ${newAlias}`);
  
  try {
    // Step 1: Get current key data
    const keyData = await getKeyData(keyHash);
    
    if (!keyData.data) {
      throw new Error("Invalid key data structure");
    }

    // Step 2: Update alias and fix null values
    const updatedData = {
      ...keyData.data,
      alias: newAlias
    };
    
    const fixedData = fixNullValues(updatedData);

    // Step 3: Update the key (use hashed=1 if it's a hash, otherwise use full key)
    const useHashed = shouldUseHashed(keyHash);
    const updateUrl = useHashed
      ? `${TYK_DASHBOARD_URL}/api/keys/${keyHash}?hashed=1`
      : `${TYK_DASHBOARD_URL}/api/keys/${keyHash}`;
    
    console.log(`Updating key via: ${updateUrl}`);
    
    const response = await fetch(updateUrl, {
      method: "PUT",
      headers: {
        "Authorization": TYK_DASHBOARD_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(fixedData)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to update key: ${response.status} ${errorText}`);
    }

    const result = await response.json();
    console.log(`Key alias updated successfully`);
    return result;
  } catch (error) {
    console.error(`Error updating key alias: ${error.message}`);
    throw error;
  }
}

// ----------------------
// Webhook endpoint
// ----------------------

app.use((req, _res, next) => {
  console.log(`[REQ] ${req.method} ${req.url}`);
  next();
});

app.head("/webhooks/tyk", (req, res) => {
  console.log("Webhook connectivity check (HEAD)");
  res.status(200).end();
});

app.post("/webhooks/tyk", async (req, res) => {
  console.log("Webhook received:", JSON.stringify(req.body, null, 2));
  
  try {
    const body = req.body || {};
    const event = body.Event;
    
    // Only handle CredentialRegistered event
    if (event !== "CredentialRegistered") {
      console.log(`Ignoring event: ${event}. Only CredentialRegistered events are supported.`);
      return res.status(200).json({ message: `Event ${event} ignored. Only CredentialRegistered events are supported.` });
    }

    // CredentialRegistered event payload structure:
    // {
    //   "Event": "CredentialRegistered",
    //   "Message": {
    //     "ID": 1,                    // Credential ID
    //     "ByUser": 3,
    //     "AccessRequestID": 1,       // Access Request ID
    //     "AppID": 3,                 // Application ID
    //     "CreatedAt": "..."
    //   }
    // }
    const message = body.Message || {};
    const credentialID = message.ID;
    const accessRequestID = message.AccessRequestID;
    const appID = message.AppID;

    console.log(`Processing CredentialRegistered event:`);
    console.log(`  CredentialID: ${credentialID}`);
    console.log(`  AccessRequestID: ${accessRequestID}`);
    console.log(`  AppID: ${appID}`);

    // Validate required fields
    if (!credentialID) {
      return res.status(400).json({ 
        error: "CredentialID is required",
        received: JSON.stringify(message)
      });
    }

    if (!appID) {
      return res.status(400).json({ 
        error: "AppID is required",
        received: JSON.stringify(message)
      });
    }

    if (!accessRequestID) {
      return res.status(400).json({ 
        error: "AccessRequestID is required",
        received: JSON.stringify(message)
      });
    }

    // Step 1: Get app name from Portal
    let appName;
    try {
      appName = await getAppNameFromPortal(appID);
      if (!appName) {
        return res.status(404).json({ error: `App name not found for AppID ${appID}` });
      }
      console.log(`App name: ${appName}`);
    } catch (error) {
      console.error(`Error fetching app name: ${error.message}`);
      return res.status(500).json({ 
        error: `Failed to get app name: ${error.message}`
      });
    }

    // Step 2: Get the credential key hash
    let keyHash;
    try {
      keyHash = await getKeyFromCredentialID(credentialID, appID, accessRequestID);
      
      if (!keyHash) {
        return res.status(404).json({ 
          error: `Could not retrieve key for CredentialID ${credentialID}`,
          credentialID,
          appID,
          accessRequestID
        });
      }

      console.log(`Key hash from credential: ${keyHash.substring(0, 16)}... (length: ${keyHash.length})`);
    } catch (error) {
      console.error(`Error getting credential: ${error.message}`);
      return res.status(500).json({ 
        error: `Failed to get credential: ${error.message}`,
        credentialID,
        appID,
        accessRequestID
      });
    }

    // Step 3: Update the key alias with app name
    try {
      const result = await updateKeyAlias(keyHash, appName);
      console.log(`Successfully updated key alias to: ${appName}`);
      
      return res.json({ 
        ok: true, 
        appName,
        keyHash: keyHash.substring(0, 16) + "...",
        event,
        message: `Key alias updated to: ${appName}`
      });
    } catch (error) {
      console.error(`Error updating key alias: ${error.message}`);
      return res.status(500).json({ 
        error: `Failed to update key alias: ${error.message}`
      });
    }

  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).json({ 
      error: String(err.message || err),
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined
    });
  }
});

app.get("/healthz", (_, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Key alias update webhook server listening on :${PORT}`);
  console.log(`Dashboard URL: ${TYK_DASHBOARD_URL}`);
  console.log(`Portal URL: ${TYK_PORTAL_BASE_URL}`);
});

