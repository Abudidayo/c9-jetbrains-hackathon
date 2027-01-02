const controls = "a[href], button, input, summary, label";

/** What a press lands on. A label stands for its own field. */
function controlAt(target: EventTarget | null) {
  const control = target instanceof Element ? target.closest<HTMLElement>(controls) : null;
  return control instanceof HTMLLabelElement ? control.control : control;
}

/**
 * Gives a control the focus when it is clicked, as every browser but Safari does by itself. Without it Esc doesn't reach
 * the pop-up a button opened, Tab starts again from the top of the page, and a closed window can't give the focus back.
 * A press that its own control keeps from taking the focus, as a bar over a text field does, is left alone.
 */
export function focusPressedControls() {
  let pressed: HTMLElement | null = null;
  const press = (event: MouseEvent) => { pressed = event.defaultPrevented ? null : controlAt(event.target); };
  const click = (event: MouseEvent) => {
    const control = controlAt(event.target);
    if (control && control === pressed && !control.contains(document.activeElement)) control.focus({ preventScroll: true });
  };
  window.addEventListener("mousedown", press);
  // Before the click does anything, so a window it opens knows where to give the focus back.
  window.addEventListener("click", click, true);
  return () => {
    window.removeEventListener("mousedown", press);
    window.removeEventListener("click", click, true);
  };
}
