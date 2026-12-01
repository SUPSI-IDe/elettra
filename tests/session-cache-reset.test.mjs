import assert from "node:assert/strict";
import test from "node:test";
import { clearDataCache, getCurrentUserId, setCurrentUserId, writeFlash } from "../src/store.js";

class Storage {
  data = new Map();
  get length() { return this.data.size; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
  key(index) { return [...this.data.keys()][index] ?? null; }
}

test("session boundaries remove private caches and flash state while preserving public preferences", t => {
  const previous = [globalThis.localStorage, globalThis.sessionStorage];
  globalThis.localStorage = new Storage();
  globalThis.sessionStorage = new Storage();
  t.after(() => { [globalThis.localStorage, globalThis.sessionStorage] = previous; });
  setCurrentUserId("previous-user");
  for (const key of ["cache.buses.owned", "cache.busModels.list", "cache.activeYearlyAnalysis", "cache.agencyCentroid.agency"]) localStorage.setItem(key, "private");
  localStorage.setItem("elettra_lang", "it");
  localStorage.setItem("elettra.usageNotice.dismissed.v1", "true");
  writeFlash("private model name");
  clearDataCache();
  assert.equal(getCurrentUserId(), "");
  assert.deepEqual([...localStorage.data.keys()].sort(), ["elettra.usageNotice.dismissed.v1", "elettra_lang"]);
  assert.equal(sessionStorage.getItem("flash.busModels"), null);
});
