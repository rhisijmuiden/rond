/** Cuts a text into plain parts and web addresses, so an address someone pasted can be clicked. */
export function splitLinks(text: string): { text: string; link: boolean }[] {
  // A dot, comma or bracket at the end belongs to the sentence, not to the address, unless the bracket was opened in it.
  // With a name before the "@" an address looks like another one: https://rond.example.com@elsewhere.example.
  return text
    .split(/(https?:\/\/(?![\\/]*[^\s\\/?#]*@)(?:[^\s<>"]*\([^\s<>"()]*\)(?=['.,;:!?)\]}]*(?:[\s<>"]|$))|[^\s<>"]*[^\s<>"'.,;:!?)\]}]))/i)
    .map((part, i) => ({ text: part, link: i % 2 === 1 }))
    .filter((part) => part.text);
}
