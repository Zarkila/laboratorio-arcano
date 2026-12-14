import { ID, clone, uid } from "./ui.mjs";
import { emptyLab } from "./rules.mjs";
import { approvals, notifyGM } from "./notices.mjs";
import { ROLL_QUERY, autoRoll, promptRoll } from "./roller.mjs";

export const QUERY = `${ID}.action`;
const queue = new Map();
// Ações que podem esperar o jogador decidir uma rolagem na janela interativa.
const INTERACTIVE = new Set(["turn", "prototype", "task", "archive"]);
const ROLL_TIMEOUT = 15 * 60_000;

export function labJournal(actor) {
  return game.journal.find(entry => entry.getFlag(ID, "actor") === actor.id);
}

export function readLab(actor) {
  const encoded = labJournal(actor)?.getFlag(ID, "lab");
  return encoded ? { ...emptyLab(), ...JSON.parse(encoded) } : emptyLab();
}

export function labOwnership(actor) {
  const { NONE, OBSERVER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
  return Object.fromEntries([
    ["default", NONE],
    ...game.users.filter(user => !user.isGM && actor.testUserPermission(user, "OWNER")).map(user => [user.id, OBSERVER])
  ]);
}

async function writeLab(actor, state) {
  const journal = labJournal(actor);
  const encoded = JSON.stringify(state);
  if (journal) {
    await journal.update({ [`flags.${ID}.lab`]: encoded });
  } else {
    await JournalEntry.implementation.create({
      name: `Laboratório de ${actor.name}`, ownership: labOwnership(actor),
      flags: { [ID]: { actor: actor.id, lab: encoded } }
    });
  }
}

export function synchronizePermissions(actor) {
  if (!game.users.activeGM?.isSelf || !labJournal(actor)) return;
  return runQueued(actor.id, async () => {
    const journal = labJournal(actor);
    if (!journal) return;
    const state = readLab(actor);
    const ownership = labOwnership(actor);
    const replace = foundry.data.operators.ForcedReplacement.create;
    await journal.update({ ownership: replace(ownership) });
    for (const project of Object.values(state.projects)) {
      const spell = game.items.get(project.itemId);
      if (spell && !project.addToLists) await spell.update({ ownership: replace(ownership) });
    }
  });
}

export async function command(actor, action, data = {}, request = uid()) {
  const gm = game.users.activeGM;
  if (!gm) throw new Error("Precisa haver um mestre ativo para executar esta ação.");
  const body = { actorId: actor.id, action, data, request };
  const timeout = INTERACTIVE.has(action) ? ROLL_TIMEOUT + 60_000 : 60_000;
  const result = gm.isSelf ? await handle(body, { user: game.user }) : await gm.query(QUERY, body, { timeout });
  if (!result?.ok) throw new Error(result?.error ?? "O mestre ativo não respondeu.");
  if (result.notified?.length && !game.user.isGM) {
    ui.notifications.info(`O mestre foi notificado: ${result.notified.join("; ")}`);
  }
  return result.value;
}

// A rolagem acontece no cliente de quem pediu a ação, para que o jogador ajuste bônus e rerrolagens.
async function requestRoll(user, spec, deadline) {
  let result;
  const remaining = deadline - Date.now();
  try {
    if (remaining < 5000) result = null;
    else if (user.isSelf) result = await promptRoll(spec);
    else if (user.active) result = await user.query(ROLL_QUERY, spec, { timeout: remaining });
  } catch (error) {
    console.warn(ID, "A janela de rolagem não respondeu. O mestre rolou automaticamente.", error);
  }
  if (result?.cancelled) {
    if (spec.cancellable) throw new Error("Rolagem cancelada. Nenhuma alteração foi feita.");
    result = null;
  }
  const valid = Number.isFinite(result?.total) && (result.natural === null || result.natural === undefined || Number.isInteger(result.natural));
  if (!valid) result = await autoRoll(spec);
  return { notes: [], ...result, notes: Array.isArray(result.notes) ? result.notes.map(String).slice(0, 20) : [] };
}

let commands;

export function registerCommands(handlers) {
  commands = handlers;
  CONFIG.queries[QUERY] = handle;
}

async function handle(body, { user } = {}) {
  const { actorId, action, data, request } = body ?? {};
  const actor = game.actors.get(actorId);
  if (!game.users.activeGM?.isSelf || !user || actor?.type !== "character" || !actor.testUserPermission(user, "OWNER")) {
    return { ok: false, error: "Você não tem acesso a este laboratório." };
  }
  if (!/^[a-zA-Z0-9]{16}$/.test(request ?? "") || !Object.hasOwn(commands, action)) {
    return { ok: false, error: "Ação inválida." };
  }
  let notified = [];
  try {
    const value = await runQueued(actor.id, async () => {
      const state = readLab(actor);
      const before = approvals(state);
      const prior = state.receipts.find(entry => entry.id === request && entry.user === user.id);
      if (prior) return prior.value;
      const tx = new Changes(actor);
      try {
        const deadline = Date.now() + ROLL_TIMEOUT;
        const roll = spec => requestRoll(user, spec, deadline);
        const value = await commands[action]({ actor, state, data: data ?? {}, user, tx, roll });
        if (value?.skip) return value.value;
        if (value?.deleteJournal) {
          await tx.commit();
          const deleted = await value.deleteJournal.delete();
          if (!deleted) throw new Error("O registro do laboratório não pôde ser excluído.");
          return;
        }
        state.receipts.push({ id: request, user: user.id, value });
        state.receipts = state.receipts.slice(-80);
        await tx.commit();
        await writeLab(actor, state);
        if (!user.isGM) {
          const fresh = [...approvals(state)].filter(([key]) => !before.has(key)).map(([, item]) => item);
          if (fresh.length) {
            notified = fresh.map(item => item.label);
            await notifyGM(actor, user, fresh).catch(error => console.error(ID, "Falha ao notificar o mestre.", error));
          }
        }
        return value;
      } catch (error) {
        await tx.rollback();
        throw error;
      }
    });
    return { ok: true, value, notified };
  } catch (error) {
    return { ok: false, error: String(error.message ?? error) };
  }
}

function runQueued(id, work) {
  const running = (queue.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  queue.set(id, running);
  return running.finally(() => { if (queue.get(id) === running) queue.delete(id); });
}

const COINS = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };

export function chargeCoins(currency, gold) {
  const copper = Math.round(gold * 100);
  if (!Number.isSafeInteger(copper) || copper < 0) throw new Error("Custo inválido.");
  const coins = Object.fromEntries(Object.keys(COINS).map(key => [key, Number(currency[key]) || 0]));
  const total = Object.entries(COINS).reduce((sum, [key, weight]) => sum + coins[key] * weight, 0);
  if (total < copper) throw new Error(`A ficha precisa de ${gold.toLocaleString("pt-BR")} po disponíveis.`);
  let due = copper;
  for (const key of ["gp", "ep", "sp", "cp", "pp"]) {
    const used = Math.min(coins[key], Math.floor(due / COINS[key]));
    coins[key] -= used;
    due -= used * COINS[key];
  }
  if (due > 0) {
    const key = Object.keys(COINS).find(k => coins[k] > 0 && COINS[k] >= due);
    coins[key]--;
    let change = COINS[key] - due;
    for (const denomination of ["gp", "sp", "cp"]) {
      coins[denomination] += Math.floor(change / COINS[denomination]);
      change %= COINS[denomination];
    }
  }
  return coins;
}

class Changes {
  constructor(actor) {
    this.actor = actor;
    this.operations = [];
    this.undo = [];
    this.total = 0;
  }

  charge(gold) {
    this.total += gold;
    chargeCoins(this.actor.system.currency, this.total);
  }

  stage(apply, undo) {
    this.operations.push({ apply, undo });
  }

  actorUpdate(path, value) {
    const previous = clone(foundry.utils.getProperty(this.actor, path));
    this.stage(() => this.actor.update({ [path]: value }), () => this.actor.update({ [path]: previous }));
  }

  consume(item, quantity = 1) {
    if (!item || item.parent?.id !== this.actor.id) throw new Error("Selecione um item do personagem.");
    const before = item.toObject();
    if (Number(item.system.quantity ?? 1) < quantity) throw new Error("Quantidade insuficiente.");
    this.stage(async () => {
      const current = this.actor.items.get(item.id);
      if (!current || (current.system.quantity ?? 1) < quantity) throw new Error("O item selecionado não está mais disponível.");
      const remaining = (current.system.quantity ?? 1) - quantity;
      if (remaining > 0) await current.update({ "system.quantity": remaining });
      else await current.delete();
    }, async () => {
      const current = this.actor.items.get(item.id);
      if (current) await current.update({ "system.quantity": before.system.quantity });
      else await this.actor.createEmbeddedDocuments("Item", [before], { keepId: true });
    });
  }

  restoreItemUnit(source) {
    let restorePrevious;
    this.stage(async () => {
      const current = this.actor.items.get(source._id);
      if (current) {
        const quantity = Number(current.system.quantity ?? 1);
        await current.update({ "system.quantity": quantity + 1 });
        restorePrevious = () => current.update({ "system.quantity": quantity });
        return;
      }
      const [created] = await this.actor.createEmbeddedDocuments("Item", [{
        ...source, system: { ...source.system, quantity: 1 }
      }], { keepId: true });
      if (!created) throw new Error("O componente consumido não pôde ser devolvido.");
      restorePrevious = () => created.delete();
    }, () => restorePrevious());
  }

  addItem(source, actor = this.actor) {
    const id = source._id ?? uid();
    this.stage(
      () => actor.createEmbeddedDocuments("Item", [{ ...clone(source), _id: id }], { keepId: true }),
      () => actor.items.get(id)?.delete()
    );
    return id;
  }

  async commit() {
    if (this.total > 0) {
      const previous = clone(this.actor.system.currency);
      this.operations.unshift({
        apply: () => this.actor.update({ "system.currency": chargeCoins(this.actor.system.currency, this.total) }),
        undo: () => this.actor.update({ "system.currency": previous })
      });
    }
    for (const operation of this.operations) {
      await operation.apply();
      this.undo.push(operation.undo);
    }
  }

  async rollback() {
    for (const undo of this.undo.reverse()) {
      try { await undo(); } catch (error) { console.error(ID, "Falha ao reverter uma operação.", error); }
    }
  }
}
