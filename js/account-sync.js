// Account sync: keep progress on a school account (neural-os-school, paid
// plan) so it follows the learner across devices. DOM-free: storage and fetch
// are passed in. The local copy always stays, so offline play is unchanged.
//
// The sync code comes from the school's profile page: "<API URL>|<token>".
// The newer save wins: the server answers 409 with its copy when it holds a
// later exportedAt, and on start the later of the two copies is kept.

import { exportProgress, parseProgress } from "./progress-io.js";

const CODE_KEY = "grepMasterSyncCode";
const SAVED_AT_KEY = "grepMasterSavedAt";
const PUSH_DELAY_MS = 2000;

function parseSyncCode(code) {
  const text = String(code).trim();
  const bar = text.lastIndexOf("|");
  if (bar < 1 || bar === text.length - 1) return null;
  const url = text.slice(0, bar);
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) return null;
  } catch {
    return null;
  }
  return { url, token: text.slice(bar + 1) };
}

// On start: "pull" the account copy, "push" the local one, or "none" (same save).
function startAction(localSavedAt, remote) {
  if (!remote) return "push";
  const remoteAt = Date.parse(remote.exportedAt);
  if (!localSavedAt || remoteAt > localSavedAt) return "pull";
  return remoteAt === localSavedAt ? "none" : "push";
}

const PROBLEMS = {
  401: "The sync code isn't recognised. Make a new one on your profile page.",
  402: "Your plan isn't active, so progress is only saved in this browser.",
};

function createSync({ storage, fetch, getLearner, applyRemote, onStatus = () => {}, pushDelay = PUSH_DELAY_MS }) {
  let timer = null;
  let applying = false; // a pulled copy is being saved locally: not a new save
  const code = () => parseSyncCode(storage.getItem(CODE_KEY) || "");
  const savedAt = () => Number(storage.getItem(SAVED_AT_KEY)) || null;

  async function request(method, body) {
    const { url, token } = code();
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (PROBLEMS[response.status]) throw new Error(PROBLEMS[response.status]);
    if (response.status === 204) return null;
    if (!response.ok && response.status !== 409) throw new Error(`The account didn't answer (${response.status}).`);
    return { status: response.status, data: await response.json() };
  }

  function pull(data) {
    applying = true;
    try {
      applyRemote(parseProgress(JSON.stringify(data)));
    } finally {
      applying = false;
    }
    storage.setItem(SAVED_AT_KEY, String(Date.parse(data.exportedAt)));
    onStatus("Loaded the newer progress from your account.", "ok");
  }

  async function push() {
    const result = await request("PUT", exportProgress(getLearner(), savedAt() || Date.now()));
    if (result?.status === 409) pull(result.data);
  }

  // Network problems never stop play: report them and try again next time.
  const guarded = (job) => async () => {
    if (!code()) return;
    try {
      await job();
    } catch (error) {
      onStatus(error instanceof TypeError ? "Offline: progress will sync next time." : error.message, "error");
    }
  };

  const start = guarded(async () => {
    const remote = await request("GET");
    const action = startAction(savedAt(), remote?.data);
    if (action === "pull") pull(remote.data);
    else if (action === "push") await push();
    if (action !== "pull") onStatus("Synced with your account.", "ok");
  });

  return {
    connected: () => Boolean(code()),
    start,
    async connect(text) {
      if (!parseSyncCode(text)) {
        onStatus("That isn't a sync code. Copy it from your profile page on the school site.", "error");
        return false;
      }
      storage.setItem(CODE_KEY, text.trim());
      await start();
      return true;
    },
    disconnect() {
      storage.removeItem(CODE_KEY);
      onStatus("Disconnected. Progress stays in this browser.", "ok");
    },
    // Call after every local save; the upload waits for a quiet moment.
    markSaved(now = Date.now()) {
      if (applying) return;
      storage.setItem(SAVED_AT_KEY, String(now));
      if (!code()) return;
      clearTimeout(timer);
      timer = setTimeout(guarded(push), pushDelay);
    },
  };
}

export { parseSyncCode, startAction, createSync };
