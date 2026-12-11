/** Open the full chooser while retaining the original media tab. */
export async function openDownloadWindow(query: URLSearchParams) {
  query.set('window', '1')
  await browser.windows.create({
    type: 'popup',
    focused: true,
    width: 740,
    height: 720,
    url: `${browser.runtime.getURL('/popup.html')}?${query.toString()}`
  })
}
