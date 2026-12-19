// Cookie-free visit and activation counts. GoatCounter's count.js (loaded in
// index.html) records page visits and the referrer on its own; this file adds
// the activation events. Offline or blocked, window.goatcounter is missing
// and the event is dropped.

const SOLVED_MILESTONES = [1, 5];

function count(event) {
  globalThis.goatcounter?.count?.({ path: event, event: true });
}

function solvedTotal(learner) {
  return Object.keys(learner.course.solved).length + learner.practice.solved;
}

// Counts each milestone the learner crossed between two solved totals.
function countMilestones(before, after) {
  const crossed = SOLVED_MILESTONES.filter((n) => before < n && after >= n);
  crossed.forEach((n) => count(`solved-${n}`));
  return crossed;
}

export { count, solvedTotal, countMilestones };
