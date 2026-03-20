// ============================================================
// Background Service Worker
// Handles: Gmail OAuth, new email detection, scheduled scans
// ============================================================

const GMAIL_API_BASE = 'https://www.googleapis.com/gmail/v1/users/me';
const CHECK_INTERVAL_MINUTES = 5;

// מילות מפתח שמסמנות מייל כהזמנה אמיתית
const ORDER_KEYWORDS = /order|receipt|purchase|invoice|confirmation|shipped|delivery|payment|checkout|bought|transaction|חשבונית|הזמנה|אישור|משלוח|התקבלה|רכישה|תשלום|קנייה/i;

// מילות מפתח שמסמנות מייל שאינו הזמנה
const EXCLUDE_KEYWORDS = /welcome|newsletter|sign.?up|verify|activate|unsubscribe|password|reset|login|alert|notification|subscription|free trial|getting started|תודה שנרשמת|ברוך הבא/i;

// שירותים/כלים שאינם חנויות
const EXCLUDED_BRANDS = new Set([
  'finnhub', 'stripe', 'github', 'google', 'apple', 'microsoft', 'facebook',
  'instagram', 'twitter', 'linkedin', 'slack', 'notion', 'figma', 'vercel',
  'netlify', 'heroku', 'aws', 'firebase', 'sendgrid', 'twilio', 'zoom',
  'dropbox', 'spotify', 'netflix', 'youtube', 'gmail', 'outlook',
]);

// ── Init ────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  console.log('[Scanner] Extension installed');
  const existing = await chrome.storage.local.get('settings');

  if (!existing.settings) {
    await chrome.storage.local.set({
      settings: {
        claudeApiKey: '',
        autoScan: true,
        scanIntervalMinutes: CHECK_INTERVAL_MINUTES,
      },
    });
  }

  const data = await chrome.storage.local.get(['watchlist', 'blacklist', 'scanLog']);
  if (!data.watchlist) await chrome.storage.local.set({ watchlist: [] });
  if (!data.blacklist) await chrome.storage.local.set({ blacklist: [] });
  if (!data.scanLog) await chrome.storage.local.set({ scanLog: [] });

  setupAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  setupAlarm();
});

// ── Alarm ────────────────────────────────────────────────────
function setupAlarm() {
  chrome.alarms.clearAll(() => {
    chrome.alarms.create('autoScan', { periodInMinutes: CHECK_INTERVAL_MINUTES });
  });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'autoScan') return;
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings?.autoScan) return;
  await scanNewEmails();
});

// ── Messages ─────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case 'SCAN_NEW_EMAILS':
          const newResult = await scanNewEmails();
          sendResponse({ success: true, ...newResult });
          break;
        case 'SCAN_DATE_RANGE':
          const rangeResult = await scanDateRange(message.startDate, message.endDate);
          sendResponse({ success: true, ...rangeResult });
          break;
        case 'GET_AUTH_TOKEN':
          const token = await getAuthToken();
          sendResponse({ success: true, token });
          break;
        case 'UPDATE_INTERVAL':
          chrome.alarms.clear('autoScan', () => {
            chrome.alarms.create('autoScan', { periodInMinutes: message.minutes });
          });
          sendResponse({ success: true });
          break;
        default:
          sendResponse({ success: false, error: 'Unknown message type' });
      }
    } catch (err) {
      console.error('[Scanner] Error:', err);
      sendResponse({ success: false, error: err.message });
    }
  })();
  return true;
});

// ── Auth ─────────────────────────────────────────────────────
async function getAuthToken(interactive = true) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(token);
      }
    });
  });
}

// ── Scan new emails ──────────────────────────────────────────
async function scanNewEmails() {
  const token = await getAuthToken(true).catch(() => null);
  if (!token) return { count: 0, newStores: [] };

  const { lastCheckedAt } = await chrome.storage.local.get('lastCheckedAt');
  const after = lastCheckedAt
    ? Math.floor(new Date(lastCheckedAt).getTime() / 1000)
    : Math.floor(Date.now() / 1000) - 60 * 60 * 24;

  const result = await fetchAndProcess(token, `after:${after}`);
  await chrome.storage.local.set({ lastCheckedAt: new Date().toISOString() });

  if (result.newStores.length > 0) {
    updateBadge(result.newStores.length);
    showNotification(result.newStores);
  }

  return result;
}

// ── Scan date range ──────────────────────────────────────────
async function scanDateRange(startDate, endDate) {
  const token = await getAuthToken(true);
  const afterTs = Math.floor(new Date(startDate).getTime() / 1000);
  const beforeTs = Math.floor(new Date(endDate).getTime() / 1000) + 86400;
  return await fetchAndProcess(token, `after:${afterTs} before:${beforeTs}`, true);
}

// ── Core fetch + process ─────────────────────────────────────
async function fetchAndProcess(token, query, isManual = false) {
  const { blacklist = [], watchlist = [] } = await chrome.storage.local.get(['blacklist', 'watchlist']);
  const knownStores = new Set([
    ...blacklist.map((s) => s.name.toLowerCase()),
    ...watchlist.map((s) => s.name.toLowerCase()),
  ]);

  const listRes = await gmailFetch(token, `/messages?q=${encodeURIComponent(query)}&maxResults=100`);
  const messages = listRes.messages || [];

  if (messages.length === 0) return { count: 0, newStores: [], emailsScanned: 0 };

  // שלב 1: שלוף פרטי מיילים
  const emailsWithIds = [];
  for (const msg of messages.slice(0, 100)) {
    const detail = await gmailFetch(token, `/messages/${msg.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
    const subject = getHeader(detail, 'Subject') || '';
    const from    = getHeader(detail, 'From') || '';
    const snippet = detail.snippet || '';
    const fullText = `From: ${from}\nSubject: ${subject}\nSnippet: ${snippet}`;

    // סנן מיילים שברור שאינם הזמנות
    if (EXCLUDE_KEYWORDS.test(fullText) && !ORDER_KEYWORDS.test(fullText)) continue;

    emailsWithIds.push({
      id: msg.id,
      gmailUrl: `https://mail.google.com/mail/u/0/#inbox/${msg.id}`,
      text: fullText,
    });
  }

  const { settings } = await chrome.storage.local.get('settings');
  let extractedStores = [];

  if (settings?.claudeApiKey) {
    extractedStores = await extractStoresWithClaude(emailsWithIds, settings.claudeApiKey);
  } else {
    extractedStores = extractStoresWithRegex(emailsWithIds);
  }

  // סנן חנויות ידועות + מותגים שאינם חנויות
  const newStores = extractedStores.filter(
    (s) =>
      !knownStores.has(s.name.toLowerCase()) &&
      !EXCLUDED_BRANDS.has(s.name.toLowerCase())
  );

  if (newStores.length > 0) {
    const { pendingStores = [] } = await chrome.storage.local.get('pendingStores');
    await chrome.storage.local.set({ pendingStores: mergeStores(pendingStores, newStores) });
  }

  await appendScanLog({ query, emailsScanned: messages.length, newStoresFound: newStores.length, isManual });

  return { count: newStores.length, newStores, emailsScanned: messages.length };
}

// ── Claude AI extraction ─────────────────────────────────────
async function extractStoresWithClaude(emailsWithIds, apiKey) {
  const batchSize = 20;
  const allStores = [];

  for (let i = 0; i < emailsWithIds.length; i += batchSize) {
    const batch = emailsWithIds.slice(i, i + batchSize);
    const batchText = batch
      .map((e, idx) => `[EMAIL_${idx}]\n${e.text}`)
      .join('\n---\n');

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 1000,
        messages: [
          {
            role: 'user',
            content: `Extract ONLY stores/brands where the user made a real purchase or received an order/receipt.

INCLUDE: order confirmations, receipts, shipping notifications, payment confirmations
EXCLUDE: welcome emails, newsletters, sign-up confirmations, marketing emails, API/developer tools, SaaS platforms, password resets, account alerts

Each email is labeled [EMAIL_0], [EMAIL_1], etc.
Return ONLY a JSON array:
[{"name": "StoreName", "category": "fashion/food/tech/other", "confidence": "high/medium/low", "emailIndex": 0}]

Rules:
- emailIndex = the [EMAIL_N] number where the store was found
- Exclude: personal names, email providers, developer tools (Finnhub, Stripe, GitHub, Google, Apple, etc.)
- Only include stores where a real transaction occurred
- If no qualifying stores found, return []

Emails:
${batchText}

Return ONLY the JSON array, no explanation.`,
          },
        ],
      }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      console.error('[Claude] API error:', response.status, err?.error?.message);
      continue;
    }

    const data = await response.json();
    const text = data.content?.[0]?.text || '[]';

    try {
      const cleaned = text.replace(/```json|```/g, '').trim();
      const stores = JSON.parse(cleaned);

      for (const store of stores) {
        const emailIdx = store.emailIndex ?? 0;
        const source = batch[emailIdx];
        if (source) store.gmailUrl = source.gmailUrl;
        delete store.emailIndex;
        allStores.push(store);
      }
    } catch (e) {
      console.error('[Claude] Parse error:', e);
    }
  }

  return deduplicateStores(allStores);
}

// ── Regex fallback ───────────────────────────────────────────
function extractStoresWithRegex(emailsWithIds) {
  const storePatterns = [
  // אנגלית — "order from X" / "receipt from X"
  /(?:order from|receipt from|purchase from|payment to|charged by)\s+([A-Za-z][a-zA-Z0-9\s&.'-]{1,30})/gi,
  /([A-Za-z][a-zA-Z0-9&.'-]+(?:\s[A-Za-z][a-zA-Z0-9&.'-]+)?)\s+(?:order|receipt|invoice|confirmation)/gi,

  // עברית — שם חנות באנגלית אחרי מילות מפתח עבריות
  /(?:מהאתר|מחנות|מ-|באתר|בחנות|של)\s+([A-Za-z][a-zA-Z0-9\s&.'-]{1,30})/gi,

  // עברית — שם חנות בעברית אחרי מילות מפתח עבריות
  /(?:מהאתר|מחנות|מ-|באתר|בחנות|של)\s+([\u0590-\u05FF][^\n,]{1,30})/gi,

  // עברית — "הזמנה מ-X" / "רכישה אצל X"
  /(?:הזמנה|קנייה|רכישה|חשבונית|תשלום).*?(?:מ|ב|של|אצל)\s+([A-Za-z\u0590-\u05FF][a-zA-Z0-9\u0590-\u05FF\s&.'-]{1,30})/gi,
];

  const found = new Map();
  for (const email of emailsWithIds) {
    // רק מיילים שנראים כהזמנות
    if (!ORDER_KEYWORDS.test(email.text)) continue;
    if (EXCLUDE_KEYWORDS.test(email.text) && !ORDER_KEYWORDS.test(email.text)) continue;

    for (const pattern of storePatterns) {
      const matches = [...email.text.matchAll(pattern)];
      for (const match of matches) {
        const name = match[1].trim();
        if (
          name.length > 2 &&
          name.length < 40 &&
          !EXCLUDED_BRANDS.has(name.toLowerCase())
        ) {
          found.set(name.toLowerCase(), {
            name,
            category: 'other',
            confidence: 'low',
            gmailUrl: email.gmailUrl,
          });
        }
      }
    }
  }

  return Array.from(found.values());
}

// ── Helpers ──────────────────────────────────────────────────
async function gmailFetch(token, path) {
  const res = await fetch(`${GMAIL_API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Gmail API error: ${res.status}`);
  return res.json();
}

function getHeader(message, name) {
  return message.payload?.headers?.find((h) => h.name === name)?.value || '';
}

function deduplicateStores(stores) {
  const map = new Map();
  for (const store of stores) {
    const key = store.name.toLowerCase();
    if (!map.has(key)) map.set(key, store);
  }
  return Array.from(map.values());
}

function mergeStores(existing, incoming) {
  const map = new Map(existing.map((s) => [s.name.toLowerCase(), s]));
  for (const s of incoming) {
    if (!map.has(s.name.toLowerCase())) {
      map.set(s.name.toLowerCase(), { ...s, addedAt: new Date().toISOString() });
    }
  }
  return Array.from(map.values());
}

async function appendScanLog(entry) {
  const { scanLog = [] } = await chrome.storage.local.get('scanLog');
  scanLog.unshift({ ...entry, timestamp: new Date().toISOString() });
  await chrome.storage.local.set({ scanLog: scanLog.slice(0, 50) });
}

function updateBadge(count) {
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#4F46E5' });
}

function showNotification(stores) {
  const names = stores.slice(0, 3).map((s) => s.name).join(', ');
  const more = stores.length > 3 ? ` +${stores.length - 3} more` : '';
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon48.png'),
    title: `${stores.length} new store${stores.length > 1 ? 's' : ''} found`,
    message: `${names}${more}`,
  });
}