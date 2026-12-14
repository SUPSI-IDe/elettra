import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createRuntimeConfigLoader } from "../src/config/runtime-config.js";
import {
  resolveTurnstileConfig, TURNSTILE_TEST_SITE_KEY, TURNSTILE_TEST_SITE_KEYS,
} from "../src/config/turnstile.js";
import { loadTurnstileScript, TURNSTILE_SCRIPT_URL } from "../src/utils/turnstile-script.js";
import { captchaTranslations } from "../src/i18n/captcha.js";
import { translations } from "../src/i18n/translations.js";

test("Vite development defaults to an official public test key", () => {
  assert.deepEqual(resolveTurnstileConfig({}, { DEV: true }), {
    mode: "development", siteKey: TURNSTILE_TEST_SITE_KEY,
  });
});

for (const mode of ["staging", "production"]) {
  test(`${mode} runtime configuration overrides all local build settings`, () => {
    assert.deepEqual(resolveTurnstileConfig({
      TURNSTILE_MODE: mode, TURNSTILE_SITE_KEY: "0x-public-live-key",
    }, { DEV: true, VITE_TURNSTILE_MODE: "local", VITE_TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY }), {
      mode, siteKey: "0x-public-live-key",
    });
  });
  for (const siteKey of TURNSTILE_TEST_SITE_KEYS) {
    test(`${mode} rejects public test key ${siteKey}`, () => {
      assert.throws(() => resolveTurnstileConfig({
        TURNSTILE_MODE: mode, TURNSTILE_SITE_KEY: siteKey,
      }), /test sitekeys are forbidden/);
    });
  }
}

for (const siteKey of TURNSTILE_TEST_SITE_KEYS) {
  test(`explicit local configuration accepts ${siteKey}`, () => {
    assert.equal(resolveTurnstileConfig({
      TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: siteKey,
    }).siteKey, siteKey);
  });
}

test("local configuration refuses live keys", () => {
  assert.throws(() => resolveTurnstileConfig({
    TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "0x-live-key",
  }), /official test sitekey/);
});

test("a production bundle never silently defaults to a test key", () => {
  assert.throws(() => resolveTurnstileConfig({}, { DEV: false }), /SITE_KEY/);
});

for (const runtime of [
  { TURNSTILE_MODE: "staging" },
  { TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "", TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "disabled", TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: "" },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: 'bad"key' },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: null },
]) {
  test(`invalid runtime configuration cannot fall back to local: ${JSON.stringify(runtime)}`, () => {
    assert.throws(() => resolveTurnstileConfig(runtime, { DEV: true }));
  });
}

test("static builds can explicitly configure a live public key", () => {
  assert.deepEqual(resolveTurnstileConfig({}, {
    VITE_TURNSTILE_MODE: "production", VITE_TURNSTILE_SITE_KEY: "0x-live-key",
  }), { mode: "production", siteKey: "0x-live-key" });
});

test("runtime configuration is fetched once for concurrent integrations", async () => {
  let calls = 0;
  const loader = createRuntimeConfigLoader({
    baseUrl: "/custom/",
    fetchImpl: async (url, options) => {
      ++calls;
      assert.equal(url, "/custom/runtime-config.json");
      assert.equal(options.cache, "no-store");
      return { ok: true, json: async () => ({ CARTO_API_KEY: "carto", TURNSTILE_MODE: "local" }) };
    },
  });
  const [left, right] = await Promise.all([loader(), loader()]);
  assert.equal(left, right);
  assert.equal((await loader()).CARTO_API_KEY, "carto");
  assert.equal(calls, 1);
});

for (const failure of ["network", "http", "json", "array", "null"]) {
  test(`runtime config can recover from ${failure} failures`, async () => {
    let calls = 0;
    const loader = createRuntimeConfigLoader({ fetchImpl: async () => {
      if (++calls > 1) return { ok: true, json: async () => ({ CARTO_API_KEY: "recovered" }) };
      if (failure === "network") throw new Error("network");
      return {
        ok: failure !== "http",
        json: async () => {
          if (failure === "json") throw new Error("invalid JSON");
          return failure === "array" ? [] : null;
        },
      };
    } });
    assert.deepEqual(await loader(), {});
    assert.equal((await loader()).CARTO_API_KEY, "recovered");
  });
}

function scriptEnvironment() {
  const nodes = [];
  const document = {
    head: { append: (script) => nodes.push(script) },
    createElement: () => {
      const script = new EventTarget();
      script.dataset = {};
      script.remove = () => nodes.splice(nodes.indexOf(script), 1);
      return script;
    },
  };
  const window = {};
  return { document, window, nodes };
}

const fakeApi = () => ({ render() {}, reset() {}, remove() {} });

test("concurrent consumers share one explicit script load", async () => {
  const env = scriptEnvironment();
  const first = loadTurnstileScript(env);
  const second = loadTurnstileScript(env);
  assert.equal(first, second);
  assert.equal(env.nodes.length, 1);
  assert.equal(env.nodes[0].src, TURNSTILE_SCRIPT_URL);
  env.window.turnstile = fakeApi();
  env.nodes[0].dispatchEvent(new Event("load"));
  assert.equal(await first, env.window.turnstile);
  assert.equal(await loadTurnstileScript(env), env.window.turnstile);
  assert.equal(env.nodes.length, 1);
});

for (const failure of ["error", "timeout", "missing-api"]) {
  test(`a ${failure} script failure cleans up and allows retry`, async () => {
    const env = scriptEnvironment();
    const pending = loadTurnstileScript({ ...env, timeoutMs: 10 });
    if (failure !== "timeout") env.nodes[0].dispatchEvent(new Event(failure === "error" ? "error" : "load"));
    await assert.rejects(pending, /unavailable/);
    assert.equal(env.nodes.length, 0);
    const retried = loadTurnstileScript(env);
    env.window.turnstile = fakeApi();
    env.nodes[0].dispatchEvent(new Event("load"));
    await retried;
  });
}

function writeRuntime(env = {}) {
  const directory = mkdtempSync(join(tmpdir(), "elettra-turnstile-"));
  try {
    const output = join(directory, "runtime-config.json");
    const result = spawnSync("sh", [new URL("../docker/40-write-runtime-config.sh", import.meta.url).pathname], {
      encoding: "utf8",
      env: { ...process.env, CARTO_API_KEY: "carto-test", TURNSTILE_MODE: "", TURNSTILE_SITE_KEY: "",
        TURNSTILE_SECRET_KEY: "must-never-be-published", ...env, RUNTIME_CONFIG_PATH: output },
    });
    return { ...result, config: result.status === 0 ? JSON.parse(readFileSync(output, "utf8")) : null };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("runtime writer requires a matching deployment target and widget", () => {
  assert.notEqual(writeRuntime().status, 0);
  assert.notEqual(writeRuntime({ ELETTRA_DEPLOYMENT_ENV: "production" }).status, 0);
  assert.notEqual(writeRuntime({ ELETTRA_DEPLOYMENT_ENV: "production",
    TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY }).status, 0);
  assert.notEqual(writeRuntime({ TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: "live" }).status, 0);
});

test("runtime writer explicitly enables personal workspaces", () => {
  const dev = { TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY };
  assert.equal(writeRuntime({ ...dev, PERSONAL_WORKSPACES_ENABLED: "true" }).config.PERSONAL_WORKSPACES_ENABLED, true);
  assert.equal(writeRuntime(dev).config.PERSONAL_WORKSPACES_ENABLED, undefined);
  assert.notEqual(writeRuntime({ ...dev, PERSONAL_WORKSPACES_ENABLED: "invalid" }).status, 0);
});

for (const mode of ["staging", "production", "local", "development"]) {
  test(`runtime writer publishes only the public ${mode} configuration`, () => {
    const key = ["development", "local"].includes(mode) ? TURNSTILE_TEST_SITE_KEY : "0x-live-key";
    const result = writeRuntime({ ELETTRA_DEPLOYMENT_ENV: mode, TURNSTILE_MODE: mode, TURNSTILE_SITE_KEY: key });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.config, {
      CARTO_API_KEY: "carto-test", TURNSTILE_MODE: mode, TURNSTILE_SITE_KEY: key,
    });
    assert.ok(!JSON.stringify(result).includes("must-never-be-published"));
  });
}

for (const env of [
  { TURNSTILE_MODE: "production" },
  { TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "invalid", TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "0x-live-key" },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY },
  { TURNSTILE_MODE: "staging", TURNSTILE_SITE_KEY: TURNSTILE_TEST_SITE_KEY },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: 'key"injection' },
  { TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: "key\nnewline" },
]) {
  test(`runtime writer refuses invalid configuration ${JSON.stringify(env)}`, () => {
    assert.notEqual(writeRuntime({ ELETTRA_DEPLOYMENT_ENV: env.TURNSTILE_MODE, ...env }).status, 0);
  });
}

test("CAPTCHA messages exist in all four application languages", () => {
  const keys = Object.keys(captchaTranslations.en).sort();
  for (const language of ["en", "de", "fr", "it"]) {
    assert.deepEqual(Object.keys(captchaTranslations[language]).sort(), keys);
    for (const key of keys) {
      assert.equal(translations[language][key], captchaTranslations[language][key]);
      assert.ok(translations[language][key].length > 0);
    }
  }
});
