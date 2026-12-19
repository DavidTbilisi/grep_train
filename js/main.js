// Main Application Entry Point

import { terminalEffects } from "./terminal-effects.js";
import { GrepGameEngine } from "./game-engine.js";
import { loadSettings, updateSettingsUI, setSound, setTheme } from "./settings.js";
import { showScreen, showTransition, hideLoading } from "./ui.js";
import { playClickSound, playCommandSound } from "./audio.js";
import { animateTutorialContent, animateSettingsContent } from "./animations.js";
import { attachCommandAutocomplete } from "./command-autocomplete.js";
import { setupProgressTransfer, setProgressStatus } from "./progress-ui.js";
import { parseDeepLink } from "./deep-link.js";
import { count } from "./analytics.js";
import { createSync } from "./account-sync.js";

let game;

function goTo(screenId, afterShow) {
  showTransition(() => {
    showScreen(screenId);
    if (afterShow) afterShow();
  });
}

function backToMenu() {
  game.stop();
  goTo("welcome-screen");
}

function isSuccessModalOpen() {
  return document.getElementById("success-modal").classList.contains("active");
}

function executeCommand() {
  const input = document.getElementById("command-input");
  if (!input.value.trim()) {
    terminalEffects.shakeElement(input);
    return;
  }
  playCommandSound();
  terminalEffects.highlightCommand(input.parentElement);
  game.executeCommand();
}

// Every button declares what it does with data-action="...".
const ACTIONS = {
  practice: () => showTransition(() => game.startPractice()),
  course: () => showTransition(() => game.startCourse()),
  placement: () => showTransition(() => game.startPlacement()),
  skills: () => goTo("skills-screen", () => game.renderSkills()),
  incidents: () => goTo("incidents-screen", () => game.renderIncidents()),
  incident: (button) => showTransition(() => game.startIncident(button.dataset.scenario)),
  "practice-skill": (button) => showTransition(() => game.startPractice(button.dataset.skill)),
  tutorial: () => goTo("tutorial-screen", animateTutorialContent),
  settings: () => goTo("settings-screen", () => {
    updateSettingsUI();
    setProgressStatus("");
    animateSettingsContent();
  }),
  menu: backToMenu,
  execute: executeCommand,
  hint: () => game.getHint(),
  solution: () => game.showSolution(),
  prev: () => game.previous(),
  next: () => game.skip(),
  choose: (button) => game.answerChoice(Number(button.dataset.choice)),
  continue: () => {
    if (isSuccessModalOpen()) game.continueAfterSuccess();
  },
  "reset-progress": () => {
    if (confirm("Reset all progress: course, skills, and practice?")) {
      game.resetProgress();
      setProgressStatus("Progress reset.", "ok");
    }
  },
};

document.addEventListener("DOMContentLoaded", () => {
  loadSettings();
  terminalEffects.init();
  game = new GrepGameEngine();
  game.init();
  Object.assign(ACTIONS, setupProgressTransfer(() => game));
  setupAccountSync();
  const commandInput = document.getElementById("command-input");
  attachCommandAutocomplete(commandInput, () => game);
  commandInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      if (isSuccessModalOpen()) ACTIONS.continue();
      else executeCommand();
    }
  });

  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-action]");
    if (!button) return;
    if (button.dataset.action !== "execute") playClickSound();
    ACTIONS[button.dataset.action](button);
  });

  document.getElementById("sound-toggle").addEventListener("change", (e) => setSound(e.target.checked));
  document.getElementById("theme-select").addEventListener("change", (e) => setTheme(e.target.value));

  hideLoading();
  openDeepLink();
});

// Account sync (account-sync.js): progress also saved to a school account.
function setupAccountSync() {
  const status = document.getElementById("sync-status");
  const box = document.getElementById("sync-code");
  const disconnect = document.querySelector('[data-action="sync-disconnect"]');
  const sync = createSync({
    storage: localStorage,
    fetch: (...args) => fetch(...args),
    getLearner: () => game.learner,
    // Keep the challenge on screen: only the progress behind it changes.
    applyRemote: (learner) => {
      game.learner = learner;
      game.save();
      game.updateMenu();
    },
    onStatus: (text, kind) => {
      status.textContent = text;
      status.className = `progress-status ${kind}`;
    },
  });
  const showConnected = () => {
    disconnect.hidden = !sync.connected();
    box.placeholder = sync.connected()
      ? "Connected: progress is saved to your account too."
      : "With a school plan, paste the sync code from your profile page to keep progress on your account.";
  };
  game.onSave = () => sync.markSaved();
  ACTIONS["sync-connect"] = async () => {
    if (await sync.connect(box.value)) box.value = "";
    showConnected();
  };
  ACTIONS["sync-disconnect"] = () => {
    sync.disconnect();
    showConnected();
  };
  showConnected();
  sync.start();
}

// A lesson can link straight to a drill (see deep-link.js). The query is
// dropped afterwards, so a reload or the menu doesn't jump back into it.
function openDeepLink() {
  const link = parseDeepLink(location.search);
  if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  if (!link) return;
  // Which lesson links bring people in; count.js has loaded by window load.
  window.addEventListener("load", () => count(`deep-link-${link.mode}`));
  if (link.mode === "practice") game.startPractice(link.skill);
  else if (link.mode === "course") game.startCourse(link.index);
  else game.startIncident(link.incident);
}

// Keyboard shortcuts (ignored while typing in the command input)
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;

  if (isSuccessModalOpen() && (e.key === "Enter" || e.key === "Escape")) {
    e.preventDefault();
    ACTIONS.continue();
  } else if (e.key === "Escape" && !document.getElementById("welcome-screen").classList.contains("active")) {
    backToMenu();
  } else if ((e.key === "h" || e.key === "H") && game && game.gameStarted) {
    game.getHint();
  }
});

// Offline play: sw.js caches the game (not on file:// pages, where it can't run).
function updateOfflineStatus(saved) {
  const status = document.getElementById("offline-status");
  if (!navigator.onLine) status.textContent = "You're offline: playing from the saved copy.";
  else status.textContent = saved ? "Saved for offline play." : "";
}

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  let saved = false;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {
      // No offline copy (private mode, blocked storage): the game still works online.
    });
    navigator.serviceWorker.ready.then(() => {
      saved = true;
      updateOfflineStatus(saved);
    });
    updateOfflineStatus(saved);
  });
  window.addEventListener("online", () => updateOfflineStatus(saved));
  window.addEventListener("offline", () => updateOfflineStatus(saved));
}

// Debug handle for the browser console
window.gameDebug = { game: () => game, effects: () => terminalEffects };
