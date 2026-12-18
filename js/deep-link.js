// Deep links - open a drill straight from a URL, so a lesson can link to it:
//   ?skill=<id>              practice focused on one skill (ids from skills.js)
//   ?mode=course&level=N     the course at the first challenge of level N (1-based)
//   ?incident=<id>           one incident (ids from incidents.js)
// Pure (no DOM). Anything unknown returns null, and the game shows the menu.

import { SKILL_BY_ID } from "./skills.js";
import { LEVELS } from "./game-data.js";
import { SCENARIOS } from "./incidents.js";

function parseDeepLink(search) {
  const params = new URLSearchParams(search);
  const skill = params.get("skill");
  if (skill !== null) return SKILL_BY_ID[skill] ? { mode: "practice", skill } : null;

  const incident = params.get("incident");
  if (incident !== null) return SCENARIOS.some((s) => s.id === incident) ? { mode: "incident", incident } : null;

  if (params.get("mode") === "course") {
    const level = Number(params.get("level") ?? 1);
    if (!Number.isInteger(level) || level < 1 || level > LEVELS.length) return null;
    const index = LEVELS.slice(0, level - 1).reduce((sum, l) => sum + l.challenges.length, 0);
    return { mode: "course", index };
  }
  return null;
}

export { parseDeepLink };
