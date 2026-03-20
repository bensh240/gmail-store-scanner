# 🛍️ Gmail Store Scanner — Chrome Extension

A Chrome extension that scans your Gmail inbox for store/brand names, lets you manage a watchlist and blacklist, and supports both automatic and manual date-range scanning powered by Claude AI.

---

## ✨ Features

- **Auto Scan** — detects new emails as they arrive in Gmail
- **Date Range Scan** — manually scan any historical period
- **Claude AI Extraction** — smart store detection (falls back to regex if no key)
- **Watchlist** — stores you want to track
- **Blacklist** — stores you never want to see again
- **Export CSV** — export your watchlist anytime
- **Scan History** — log of all scans

---

## 🚀 Setup

### 1. Google OAuth (Gmail API)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project → Enable **Gmail API**
3. OAuth consent screen → External → Add your email as test user
4. Credentials → Create **OAuth 2.0 Client ID** → Chrome Extension
5. Copy the Client ID into `manifest.json` → `oauth2.client_id`

### 2. Claude API Key

1. Go to [console.anthropic.com](https://console.anthropic.com/)
2. Create an API key
3. Paste it in the extension's **Settings** tab after loading

### 3. Load Extension in Chrome

1. Open `chrome://extensions/`
2. Enable **Developer Mode** (top right)
3. Click **Load unpacked**
4. Select this folder

---

## 📁 Project Structure

```
gmail-store-scanner/
├── manifest.json                 # Extension config + permissions
├── background/
│   └── service-worker.js        # Gmail API calls, Claude AI, alarms
├── content/
│   └── gmail-scanner.js         # DOM observer — detects new emails
├── popup/
│   ├── popup.html               # UI layout
│   ├── popup.css                # Dark theme styles
│   └── popup.js                 # All UI logic
└── icons/
    └── (icon16/48/128.png)      # Add your own icons
```

---

## 🔧 Architecture Decisions

| Decision | Reason |
|---|---|
| **Manifest V3** | Required for new Chrome extensions |
| **Gmail API** (not DOM scraping) | More reliable, handles pagination, works even when Gmail tab is closed |
| **Claude AI** for extraction | Far more accurate than regex — handles multiple languages, edge cases |
| **chrome.storage.local** | Simple persistence, no backend needed |
| **Hangfire alarms** | Native Chrome API for scheduled background tasks |

---

## 📝 How It Works

```
New email arrives in Gmail
        ↓
Content script detects DOM change
        ↓
Background service-worker fetches email via Gmail API
        ↓
Claude AI extracts store names from subject + snippet
        ↓
New stores saved as "pending" in chrome.storage
        ↓
Badge count updated on extension icon
        ↓
User opens popup → decides: Watchlist or Blacklist
```

---

## ⚙️ Permissions Used

| Permission | Why |
|---|---|
| `identity` | Google OAuth for Gmail API |
| `storage` | Save watchlist/blacklist/settings |
| `alarms` | Scheduled auto-scan every 5 min |
| `notifications` | Alert user when new stores found |
| `host_permissions: gmail.com` | Access Gmail API |
| `host_permissions: anthropic.com` | Claude AI calls |
