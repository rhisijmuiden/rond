import { useState } from "react";

/**
 * For a page that shows a change right away and saves it afterwards. The calls go one by one, in the order they were
 * made. Gives null when another one followed: that answer is old news, and showing it would undo what someone just did.
 */
export function inOrder() {
  let last = 0;
  let line: Promise<unknown> = Promise.resolve();
  return async <T>(call: () => Promise<T>): Promise<T | null> => {
    const mine = ++last;
    const answer = line.then(call);
    line = answer.catch(() => undefined);
    const value = await answer;
    return mine === last ? value : null;
  };
}

/** One line of calls for as long as the component is there. */
export const useInOrder = () => useState(inOrder)[0];
