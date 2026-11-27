export const turnstileScriptUrl =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
export const captchaTestToken = "XXXX.DUMMY.TOKEN.XXXX";

export const turnstileMockScript = `
window.captchaInstances = [];
window.captchaRemovals = [];
window.turnstile = {
  render(container, options) {
    const id = String(window.captchaInstances.length);
    window.captchaInstances.push({ id, container, options });
    if (window.failCaptchaRender) throw new Error("render failed");
    const iframe = document.createElement("iframe");
    iframe.title = "Security verification";
    iframe.style.width = options.size === "compact" ? "150px" : "300px";
    iframe.style.height = "65px";
    iframe.style.border = "0";
    container.append(iframe);
    if (window.synchronousCaptchaToken) options.callback(window.synchronousCaptchaToken);
    return id;
  },
  reset() {},
  remove(id) {
    window.captchaRemovals.push(id);
    window.captchaInstances.find(instance => instance.id === id)?.container.replaceChildren();
  }
};`;

export async function mockTurnstile(page, { autoPass = false } = {}) {
  await page.route(turnstileScriptUrl, route => route.fulfill({
    contentType: "application/javascript",
    body: turnstileMockScript + (autoPass
      ? `\nwindow.synchronousCaptchaToken = ${JSON.stringify(captchaTestToken)};` : ""),
  }));
}
