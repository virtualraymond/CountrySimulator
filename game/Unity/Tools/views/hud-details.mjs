import { worksQueue } from '../worker/works-queue.js';
import { depeasant } from '../worker/depeasant.js';
import { trends } from './construction.mjs';
import { watchDetails } from './watch-details.mjs';

// Use the same construction order, stall flags and recent pace as the browser strip.
export function hudDetails(sim, n) {
  const { sites, queue, paused, cashHold } = worksQueue(sim, n, trends(sim));
  return {
    ...watchDetails(sim,n),
    binding: depeasant({sim, me:n}).binding,
    paused: paused && !cashHold, cashHold,
    projects: sites.map(({type,state,size,public:gov,work,weeksLeft,stalled,shortages}) =>
      ({type,state,size,public:gov,work,weeksLeft,stalled,shortages})),
    waiting: queue.map(({type,state,size}) => ({type,state,size,queued:true}))
  };
}
