// A single scoped, memory-only bookmark. Never store response payloads here.
export class SupervisionWorkspace {
  #scope = "";
  #snapshot = null;
  remember(scope, snapshot) {
    this.clear();
    if (!scope) return;
    this.#scope = scope;
    this.#snapshot = structuredClone(snapshot);
  }
  restore(scope) {
    if (!scope || scope !== this.#scope) { this.clear(); return null; }
    return structuredClone(this.#snapshot);
  }
  clear() { this.#scope = ""; this.#snapshot = null; }
}
