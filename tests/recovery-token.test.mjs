import test from "node:test";
import assert from "node:assert/strict";
import { captureRecoveryToken, getRecoveryToken, clearRecoveryToken } from "../src/utils/recovery-token.js";

test("capture scrubs URL and history immediately, keeping a valid proof only in memory", t => {
  const prior = { location: globalThis.location, history: globalThis.history };
  t.after(() => { clearRecoveryToken(); for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  const writes = [];
  const token = "a".repeat(43);
  globalThis.location = { href: `http://localhost/elettra/#reset-password?token=${token}` };
  globalThis.history = { replaceState: (...args) => { writes.push(args); globalThis.location.href = new URL(args[2], location.href).href; } };
  assert.equal(captureRecoveryToken(), true); assert.equal(getRecoveryToken(), token);
  assert.deepEqual(writes, [[null, "", "/elettra/#reset-password"]]);
  assert.equal(captureRecoveryToken(), false); assert.equal(getRecoveryToken(), token);
  for (const query of ["token=bad-private-canary", `token=${token}&token=${token}`, "token=%00", "x=1"]) {
    location.href = `http://localhost/elettra/#reset-password?${query}`;
    assert.equal(captureRecoveryToken(), true); assert.equal(getRecoveryToken(), null);
    assert.equal(location.href, "http://localhost/elettra/#reset-password");
  }
  location.href = `http://localhost/elettra/#reset-password?token=${token}`;
  captureRecoveryToken(); clearRecoveryToken("older-proof"); assert.equal(getRecoveryToken(), token);
  clearRecoveryToken(token); assert.equal(getRecoveryToken(), null);
});
