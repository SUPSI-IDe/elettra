// Only leaf text is refreshed. Inputs, selections and their event handlers stay mounted.
const bindings = new WeakMap();

export function setLocalizedText(element, text) {
  if (typeof text === "function") {
    bindings.set(element, text);
    element.setAttribute("data-localized-text", "");
    element.textContent = text();
  } else {
    if (bindings.delete(element)) element.removeAttribute("data-localized-text");
    element.textContent = text ?? "";
  }
}

export function refreshLocalizedText(root) {
  for (const element of root.querySelectorAll("[data-localized-text]")) {
    const translate = bindings.get(element);
    if (translate) element.textContent = translate();
  }
}
