/** A subscribe function that subscribes to nothing, for stores that are not there yet. */
export const noSub = (): (() => void) => () => {};
