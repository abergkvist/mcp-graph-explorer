const WITHIN_MS = 400;
const WITHIN_PX = 8;
const TYPES = ["pointerdown", "pointerup", "click"] as const;

/**
 * Takes the next press for itself if it comes quickly and at the same spot, whatever is there by
 * then: the first click on a node opens the panel, which moves the graph and may put the panel
 * itself under the pointer. Call it when the first button is released. Returns a function that
 * stops waiting.
 */
export function onSecondClick(target: EventTarget, first: { x: number; y: number }, second: () => void) {
  let taken = false;
  const listener = (event: Event) => {
    if (!taken) {
      // The first click's own "click" event may still be on its way.
      if (event.type !== "pointerdown") return;
      const { clientX, clientY } = event as Event & { clientX: number; clientY: number };
      if (Math.hypot(clientX - first.x, clientY - first.y) > WITHIN_PX) return stop();
      taken = true;
      clearTimeout(timer);
    }
    // Neither the graph nor a button in the panel gets any part of the second press.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "pointerup") {
      second();
      setTimeout(stop); // after the browser's "click", which follows at once
    }
  };
  // Capture: before whatever the press lands on.
  for (const type of TYPES) target.addEventListener(type, listener, { capture: true });
  const timer = setTimeout(() => stop(), WITHIN_MS);
  function stop() {
    clearTimeout(timer);
    for (const type of TYPES) target.removeEventListener(type, listener, { capture: true });
  }
  return stop;
}
