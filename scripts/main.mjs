import { checkGrant } from "./grants.mjs";
import { actions } from "./lab.mjs";
import { QUERY, command, labJournal, readLab, registerCommands, synchronizePermissions } from "./storage.mjs";
import { SpellCreator } from "./spells.mjs";
import { GMWindow, LabWindow } from "./windows.mjs";
import { ID, errorText } from "./ui.mjs";
import { registerRoller } from "./roller.mjs";
import { registerNotices } from "./notices.mjs";

const windows = new Map();
let gmWindow;

function open(actor, tab) {
  const document = actor.isToken ? game.actors.get(actor.id) : actor;
  if (!document?.isOwner || document.type !== "character") return;
  let app = windows.get(document.id);
  if (!app) {
    app = new LabWindow({ actor: document });
    windows.set(document.id, app);
  }
  if (tab) app.tab = tab;
  return app.render({ force: true });
}

function openGM() {
  if (!game.user.isGM) return;
  gmWindow ??= new GMWindow();
  return gmWindow.render({ force: true });
}

Hooks.once("init", () => {
  registerCommands(actions);
  registerRoller();
  registerNotices(open);
});

Hooks.once("ready", async () => {
  game.modules.get(ID).api = {
    open,
    openGM,
    openCreator: actor => new SpellCreator({ actor }).render({ force: true })
  };
  const journal = game.journal.find(entry => entry.getFlag(ID, "campaignLists"));
  for (const page of journal?.pages ?? []) await dnd5e.registry.spellLists.register(page.uuid);
});

Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
  const actor = app.document;
  if (actor?.documentName !== "Actor" || actor.type !== "character" || !actor.isOwner) return;
  controls.push({
    action: "laboratorioArcano", label: "Laboratório Arcano", icon: "fa-solid fa-flask",
    onClick: () => open(actor)
  });
});

Hooks.on("renderApplicationV2", (app, html) => {
  const actor = app.document;
  if (actor?.documentName !== "Actor" || actor.type !== "character" || !actor.isOwner) return;
  const header = app.element?.querySelector(".window-header");
  if (!header || header.querySelector(".la-open-sheet")) return;
  const control = document.createElement("button");
  control.type = "button";
  control.className = "header-control la-open-sheet icon fa-solid fa-flask";
  control.title = "Laboratório Arcano";
  control.setAttribute("aria-label", control.title);
  control.addEventListener("click", () => open(actor));
  header.querySelector("[data-action=toggleControls]")?.before(control);
});

Hooks.on("getSceneControlButtons", controls => {
  if (!game.user.isGM || !controls.tokens?.tools) return;
  controls.tokens.tools.laboratorioArcano = {
    name: "laboratorioArcano", title: "Laboratório Arcano · Painel do mestre",
    icon: "fa-solid fa-flask", order: 85, button: true, onChange: () => openGM()
  };
});

Hooks.on("dnd5e.restCompleted", (actor, result, config) => {
  if (actor.type !== "character" || !labJournal(game.actors.get(actor.id) ?? actor) || (result?.longRest !== true && (result?.type ?? config?.type) !== "long")) return;
  const event = result.message?.id ?? result.message?._id;
  command(game.actors.get(actor.id) ?? actor, "rest", { event }, event).catch(error => {
    console.warn(ID, "Falha ao registrar descanso longo.", error);
    ui.notifications.warn(errorText(error));
  });
});

Hooks.on("updateActor", (actor, changes) => {
  if (changes.ownership) synchronizePermissions(actor)?.catch(error => console.error(QUERY, error));
});

function updateJournal(journal) {
  const actorId = journal.getFlag(ID, "actor");
  const app = windows.get(actorId);
  if (app?.rendered && !app.busy) app.render();
  if (actorId && gmWindow?.rendered) gmWindow.render();
}

Hooks.on("createJournalEntry", updateJournal);
Hooks.on("updateJournalEntry", updateJournal);
Hooks.on("deleteJournalEntry", updateJournal);
Hooks.on("createJournalEntryPage", page => {
  if (page.parent?.getFlag(ID, "campaignLists")) dnd5e.registry.spellLists.register(page.uuid);
});
Hooks.on("updateJournalEntryPage", page => {
  if (page.parent?.getFlag(ID, "campaignLists")) dnd5e.registry.spellLists.register(page.uuid);
});

Hooks.on("dnd5e.preActivityConsumption", checkGrant);

Hooks.on("dnd5e.postUseActivity", activity => {
  const actor = game.actors.get(activity.actor?.id);
  if (!actor?.isOwner || activity.item.type !== "spell" || !labJournal(actor)) return;
  if (Object.values(readLab(actor).tasks).some(task => task.type === "echo" && !task.triggered)) {
    command(actor, "echoTrigger", { spell: activity.item.name }).catch(error => ui.notifications.warn(errorText(error)));
  }
});
