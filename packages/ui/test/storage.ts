/** Storage like the one of a browser: what is stored are properties of the object itself. */
export class FakeStorage {
  [key: string]: unknown;
}
Object.defineProperties(FakeStorage.prototype, {
  getItem: { value(this: FakeStorage, key: string) { return Object.hasOwn(this, key) ? this[key] : null; } },
  setItem: { value(this: FakeStorage, key: string, value: string) { this[key] = value; } },
  removeItem: { value(this: FakeStorage, key: string) { delete this[key]; } },
});
/** Puts something in the place of sessionStorage or localStorage. A function is called at every use, so it can throw. */
export const useStorage = (name: "sessionStorage" | "localStorage", storage: unknown) =>
  Object.defineProperty(globalThis, name, { configurable: true, get: typeof storage === "function" ? (storage as () => unknown) : () => storage });
