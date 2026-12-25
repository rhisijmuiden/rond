import { useEffect, type RefObject } from "react";

/** What the focus can fall back on: something with a meaning of its own, not just any box. */
const PLACES = "li, ul, ol, form, fieldset, section, [role=group], main";

/**
 * A button often takes itself away: "Take it" is gone once you have it. Or a colleague was faster, and the list changes
 * while you are in it. The browser then forgets where the keyboard was. This gives the focus to the closest thing around
 * it that is still there, so the Tab key and a screen reader go on from that place.
 */
export function useKeepFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const page = root.current!;
    let last: Element | null = null;
    let around: HTMLElement[] = [];
    const arrive = (e: FocusEvent) => {
      last = e.target as Element;
      around = [];
      for (let el = last.parentElement; el && page.contains(el); el = el.parentElement) if (el.matches(PLACES)) around.push(el);
    };
    /** Someone clicked next to it: then there is nothing to keep. */
    const leave = () => {
      const left = last;
      setTimeout(() => {
        if (last === left && left?.isConnected && document.activeElement !== left) last = null;
      });
    };
    const observer = new MutationObserver(() => {
      if (!last || last.isConnected || document.activeElement !== document.body) return;
      last = null;
      const place = around.find((el) => el.isConnected);
      if (!place) return;
      if (!place.hasAttribute("tabindex")) {
        place.tabIndex = -1;
        place.addEventListener("blur", () => place.removeAttribute("tabindex"), { once: true });
      }
      place.focus({ preventScroll: true });
    });
    observer.observe(page, { childList: true, subtree: true });
    page.addEventListener("focusin", arrive);
    page.addEventListener("focusout", leave);
    return () => {
      observer.disconnect();
      page.removeEventListener("focusin", arrive);
      page.removeEventListener("focusout", leave);
    };
  }, [root]);
}
