/** The answer can get lost on its way back. When the same comes in again within this time, it has to stay one. */
export const AGAIN_MINUTES = 10;

export const now = () => new Date().toISOString();
export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
