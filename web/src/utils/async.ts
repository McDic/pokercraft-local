/**
 * Async utilities for UI responsiveness
 */

/**
 * Yield to browser for UI updates.
 * Uses double requestAnimationFrame + setTimeout to ensure
 * React state updates are flushed and rendered before continuing.
 */
export function yieldToBrowser(): Promise<void> {
  return new Promise(resolve => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 0)
      })
    })
  })
}

/** Longest stretch of work between two chances for the page to paint or take a click. */
const SLICE_MS = 12

/**
 * For a long loop on the main thread: a function to call on every iteration, which gives way to
 * the browser only once `SLICE_MS` of work has gone by. It returns null when it is not yet due,
 * so that the loop does not await, and lose time, on every iteration.
 *
 * Unlike `yieldToBrowser` it does not wait for a frame, which costs more than the work between
 * two calls and never comes at all in a background browser tab.
 */
export function createTimeSlicer(): () => Promise<void> | null {
  let sliceStart = performance.now()
  return () => {
    if (performance.now() - sliceStart < SLICE_MS) return null
    return nextTask().then(() => {
      sliceStart = performance.now()
    })
  }
}

/** A new task, without the delay browsers add to nested `setTimeout` calls. */
function nextTask(): Promise<void> {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })
}
