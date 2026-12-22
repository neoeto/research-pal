import { initSelectionBubble, showInPageToast } from "./bubble";
import { extractFullPage, extractSelection } from "./extract";

declare global {
  interface Window {
    __rpContentLoaded?: boolean;
  }
}

if (!window.__rpContentLoaded) {
  window.__rpContentLoaded = true;
  void initSelectionBubble();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.type === "RP_EXTRACT_SELECTION") {
      sendResponse(extractSelection());
      return true;
    }
    if (msg.type === "RP_EXTRACT_PAGE") {
      sendResponse(extractFullPage());
      return true;
    }
    if (msg.type === "RP_TOAST") {
      showInPageToast(String(msg.text || ""), msg.kind || "ok");
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
}
