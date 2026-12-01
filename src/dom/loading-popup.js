import { t } from "../i18n/index.js";
import "./loading-popup.css";
const element = (tag, text, className) => { const node = document.createElement(tag); if (text != null) node.textContent = text; if (className) node.className = className; return node; };
export const loadingPopup = () => {
  const host = element("div", null, "monitor-loading");
  const popup = element("div", null, "monitor-loading-popup");
  popup.setAttribute("role", "status");
  popup.setAttribute("aria-live", "polite");
  const header = element("header", null, "monitor-loading-popup__header");
  header.append(element("h3", t("common.loading_data")));
  const content = element("div", null, "monitor-loading-popup__content");
  const spinner = element("span", null, "monitor-loading-popup__spinner");
  spinner.setAttribute("aria-hidden", "true");
  content.append(spinner, element("p", t("common.loading_in_progress")));
  popup.append(header, content); host.append(popup);
  // Keep the popup above scrolling panels without making navigation modal.
  if (typeof popup.showPopover === "function") {
    popup.setAttribute("popover", "manual");
    queueMicrotask(() => { if (popup.isConnected) popup.showPopover(); });
  }
  return host;
};
