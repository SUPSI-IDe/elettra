// Exercise the same sidebar in desktop mode and in the mobile drawer.
export async function clickSupervisionSection(page, name) {
  const link = page.locator(`[data-monitor-tab="${name}"]`);
  // Closing drawers remain visually present during their CSS transition.
  // Inspect popover state so a rapid next navigation opens the drawer again.
  if (await page.locator('.nav-toggle').isVisible() &&
      !await page.locator('#primary-nav').evaluate(nav => nav.matches(':popover-open'))) {
    await page.locator('.nav-toggle').click();
  }
  await link.click();
}

export function watchSupervisionNetwork(page, failures) {
  page.on('requestfailed', request => {
    const error = request.failure()?.errorText || '';
    if (/ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ECONNREFUSED|ERR_CONNECTION_REFUSED/.test(error)) {
      failures.push(`${error}: ${new URL(request.url()).pathname}`);
    }
  });
}
