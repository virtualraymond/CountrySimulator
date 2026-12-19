// Which states are a nation's: the one place that reads the state -> nation array.
//   ownStatesOf(stateNation, me) -> state indices of nation me (stateNation: static.stateNation)
//   ownStates(store, me)         -> the same from the store
export function ownStatesOf(stateNation, me) {
  const out = [];
  for (let s = 0; s < (stateNation?.length ?? 0); s++) if (stateNation[s] === me) out.push(s);
  return out;
}
export const ownStates = (store, me) => ownStatesOf(store?.static?.stateNation, me);
