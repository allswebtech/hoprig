// A counter of the swaps a move made in this process: what the automations cached before it (the record of what each
// schedule handled last) is read again from disk when it changes, so a schedule A already ran is not run again on N.
let n = 0;
export const bump = () => ++n;
export const generation = () => n;
