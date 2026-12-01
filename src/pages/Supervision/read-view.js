import { getCurrentLang, t } from "../../i18n/index.js";

export const key = value => t(`monitor.${value}`);
export const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
};
export { loadingPopup } from "../../dom/loading-popup.js";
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
  if (!meta.coverage_complete_for_requested_window) wrap.append(element("span", key("history_partial"), "monitor-history-status"));
  return wrap;
};
