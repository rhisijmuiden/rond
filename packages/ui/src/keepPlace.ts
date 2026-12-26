import { useLayoutEffect } from "react";

/**
 * For something that can appear above a form: what has the focus stays in its place on the screen. Otherwise a message
 * that comes in pushes away the box in which somebody is typing.
 */
export function useKeepPlace() {
  const focused = document.activeElement!;
  const { top } = focused.getBoundingClientRect();
  useLayoutEffect(() => {
    const { offsetTop, height } = window.visualViewport!;
    // Out of sight at the bottom, or behind the keyboard: then somebody is reading higher up.
    if (document.activeElement === focused && top < offsetTop + height) window.scrollBy(0, focused.getBoundingClientRect().top - top);
  });
}
