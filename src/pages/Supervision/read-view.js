import { getCurrentLang, t } from "../../i18n/index.js";

export const key = value => t(`monitor.${value}`);
export const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
};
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
export const displayTime = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat(getCurrentLang(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : key("not_recorded");
export const number = value => Number.isSafeInteger(value) && value >= 0 ? new Intl.NumberFormat(getCurrentLang()).format(value) : "—";
export const vocabulary = value => {
  const translated = key(value);
  return translated === `monitor.${value}` ? String(value ?? "—") : translated;
};
export const button = (label, action) => {
  const node = element("button", label, "list-secondary-action");
  node.type = "button";
  node.addEventListener("click", action);
  return node;
};
export const identityName = (name, email) => name?.trim() || email?.trim() || key("unknown_user");
export const stacked = (primary, secondary, title) => {
  const node = element("div", null, "monitor-cell");
  node.append(primary instanceof Node ? primary : element("span", primary));
  if (secondary) node.append(element("small", secondary));
  if (title) node.title = title;
  return node;
};
export const person = (id, name, email, fallback = key("unknown_user")) =>
  stacked(id ? identityName(name, email) : fallback, name?.trim() && email ? email : null, id);
export const statusBadge = value => {
  const node = element("span", vocabulary(value), "monitor-status");
  node.dataset.status = value ?? "unknown";
  return node;
};
export const resourceLabel = row => row.resource_name?.trim() || vocabulary(row.resource_type || "resource");
export const table = (caption, headings, rows) => {
  const wrap = element("div", null, "monitor-table-scroll");
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", caption);
  const node = element("table");
  node.append(element("caption", caption));
  const head = element("thead"), tr = element("tr");
  for (const name of headings) { const th = element("th", key(name)); th.scope = "col"; tr.append(th); }
  head.append(tr);
  const body = element("tbody");
  for (const cells of rows) {
    const row = element("tr");
    for (const value of cells) { const cell = element("td"); cell.append(value instanceof Node ? value : document.createTextNode(String(value ?? "—"))); row.append(cell); }
    body.append(row);
  }
  node.append(head, body); wrap.append(node);
  return wrap;
};

export const renderCoverage = meta => {
  const wrap = element("div", null, "monitor-coverage");
  const details = element("details");
  details.append(element("summary", `${key("coverage")}${meta.coverage_complete_for_requested_window ? "" : ` · ${key("partial")}`}`));
  if (!meta.coverage_complete_for_requested_window) details.append(element("p", key("incomplete"), "monitor-warning"));
  if (meta.security_counts_are_sampled && meta.coverage.security_rejections) details.append(element("p", key("sampled")));
  details.append(element("p", `${key("generated")}: ${displayTime(meta.generated_at)} · ${key("activation")}: ${displayTime(meta.audit_enabled_at)}`));
  details.append(element("p", `${key("timezone")}: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`));
  details.append(element("p", key("labels_hint")));
  details.append(element("p", key("attribution")));
  details.append(table(key("coverage"), ["source", "available_from", "available_until", "coverage_state"],
    Object.entries(meta.coverage).map(([source, row]) => [vocabulary(source), displayTime(row.available_from), displayTime(row.available_until),
      [key(row.current_records_only ? "current_records" : row.complete ? "complete" : "partial"), row.sampled ? key("sampled_short") : ""].filter(Boolean).join(" · ")])));
  wrap.append(details);
  return wrap;
};
