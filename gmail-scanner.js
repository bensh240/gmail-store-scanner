// ============================================================
// Gmail Content Script
// Watches for new emails appearing in the DOM and triggers scans
// ============================================================

let lastEmailCount = 0;
let debounceTimer = null;

function init() {
  console.log('[Store Scanner] Content script active on Gmail');
  observeInbox();
}

// Watch for new email rows appearing in Gmail's inbox
function observeInbox() {
  const observer = new MutationObserver((mutations) => {
    const hasNewRows = mutations.some(m =>
      [...m.addedNodes].some(node =>
        node.nodeType === 1 && (
          node.matches?.('[data-legacy-thread-id]') ||
          node.querySelector?.('[data-legacy-thread-id]')
        )
      )
    );

    if (hasNewRows) {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        triggerScan();
      }, 3000); // debounce — wait 3s after last DOM change
    }
  });

  // Observe the main inbox container
  const target = document.body;
  observer.observe(target, { childList: true, subtree: true });
}

function triggerScan() {
  chrome.runtime.sendMessage({ type: 'SCAN_NEW_EMAILS' }, (res) => {
    if (res?.count > 0) {
      console.log(`[Store Scanner] Found ${res.count} new stores`);
    }
  });
}

init();
