/** In a module of its own so tests can replace it: jsdom cannot reload, nor let it be mocked. */
export function reloadPage(): void {
  window.location.reload()
}
