/**
 * For the `ref` of something that stays in sight while the page scrolls. It keeps in a variable of the page how much of
 * the window that takes, so the field with the focus (styles.css) and what else stays in sight keep clear of it.
 */
export const takesRoom =
  (name: `--${string}`, /** What is left open around it, in px. */ space = 0) =>
  (element: HTMLDivElement) => {
    const page = document.documentElement.style;
    const observer = new ResizeObserver(() => page.setProperty(name, `${element.offsetHeight + space}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.removeProperty(name);
    };
  };
