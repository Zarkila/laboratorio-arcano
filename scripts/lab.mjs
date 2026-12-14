import { labJournal, labOwnership } from "./storage.mjs";
import { grantedSpell } from "./grants.mjs";
import { ID, clone, escape, uid } from "./ui.mjs";
import { createSpell, spellLists, spellSource, validateSpell } from "./spells.mjs";
import { COMPLICATIONS, ELEMENT_DAMAGE, MODULES, SCROLL_2024, SERVANT, TIERS, gradeUpgradeKey, projectTerms, researchPoints, reversibleUpgrades } from "./rules.mjs";

const WEEK = 7 * 86400;
const nativeRoll = async (formula, actor, flavor) => {
  const roll = await new Roll(formula).evaluate();
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: escape(flavor) });
  return roll.total;
};
const COMPLICATION_TABLE = Object.fromEntries(COMPLICATIONS.slice(1).map(([name], index) => [String(index + 1), name]));
const noted = result => result.notes?.length ? ` (${result.notes.join(" · ")})` : "";
const askRoll = (ctx, spec) => ctx.roll({
  actorId: ctx.actor.id, details: [], kind: "formula", allowMode: false, allowBonus: false, cancellable: false, ...spec
});
async function tableRoll(ctx, title, flavor = title) {
  const result = await askRoll(ctx, { title, flavor, formula: "1d6", table: COMPLICATION_TABLE,
    details: ["Resultados: " + Object.entries(COMPLICATION_TABLE).map(([key, name]) => `${key} ${name}`).join(" · ")] });
  return { ...result, total: Math.min(6, Math.max(1, Math.round(result.total))) };
}
const announce = (actor, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>${escape(text)}</p>` });
const text = (value, max = 1200) => String(value ?? "").trim().slice(0, max);
const requireRule = (value, message) => { if (!value) throw new Error(message); };
const gmOnly = user => requireRule(user.isGM, "Esta ação depende do mestre.");
const live = state => requireRule(state.tier && !state.destroyed, "O laboratório precisa estar montado.");
const addLog = (state, description) => {
  state.history.unshift({ date: Date.now(), description });
  state.history.length = Math.min(state.history.length, 100);
};
const task = (state, type, title, projectId = null, extra = {}) => {
  const id = uid();
  state.tasks[id] = { id, type, title, projectId, ...extra };
  return state.tasks[id];
};
const actorList = actor => [
  ...Object.keys(actor.spellcastingClasses ?? {}).map(id => `class:${id}`),
  ...Object.keys(actor.subclasses ?? {}).map(id => `subclass:${id}`)
];
const nativeSlot = (actor, key) => actor.system.spells?.[key];
const pocket = actor => Object.entries(actor.system.spells ?? {}).filter(([key]) => /^spell[1-9]$|^pact$/.test(key));
export const slotLevel = (key, slot) => key === "pact" ? Number(slot.level) : Number(key.slice(5));
export const canCast = (actor, circle) => {
  const features = (actor.itemTypes.spell ?? []).filter(item => !item.getFlag(ID, "grant"));
  const classes = Object.values(actor.spellcastingClasses ?? {});
  const caster = classes.length || features.length || pocket(actor).some(([, slot]) => slot.max > 0);
  if (circle === 0) return Boolean(caster);
  if (features.some(spell => spell.system.level >= circle && spell.system.method !== "ritual")) return true;
  if (classes.length > 1) return classes.some(cls => {
    const type = cls.spellcasting.type;
    if (!type) return false;
    const progression = { [type]: 0 };
    const slots = Object.fromEntries(pocket(actor).map(([key]) => [key, {}]));
    actor.constructor.computeClassProgression(progression, cls, { actor, count: 1 });
    actor.constructor.prepareSpellcastingSlots(slots, type, progression, { actor });
    return Object.entries(slots).some(([key, slot]) => slot.max > 0 && slotLevel(key, slot) >= circle);
  });
  return pocket(actor).some(([key, slot]) => slot.max > 0 && slotLevel(key, slot) >= circle);
};
export const availableSlots = (actor, level) => Object.fromEntries(pocket(actor)
  .filter(([key, slot]) => slot.value > 0 && slotLevel(key, slot) >= level)
  .map(([key, slot]) => [key, `${key === "pact" ? "Pacto" : "Espaço"} de ${slotLevel(key, slot)}º (${slot.value} disponível)`]));
const spendSlot = (actor, tx, key, level) => {
  const slot = nativeSlot(actor, key);
  requireRule(slot && Object.hasOwn(availableSlots(actor, level), key), "Selecione um espaço de magia disponível.");
  let previous;
  tx.stage(async () => {
    previous = Number(nativeSlot(actor, key)?.value ?? 0);
    requireRule(previous > 0, "O espaço de magia foi gasto enquanto a ação estava aberta.");
    await actor.update({ [`system.spells.${key}.value`]: previous - 1 });
  }, () => actor.update({ [`system.spells.${key}.value`]: previous }));
};
const itemChoices = (item, name) => item?.name?.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
  .includes(name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase());
const genie = actor => Object.values(actor.subclasses ?? {}).some(item =>
  /genie|g[eê]nio/i.test(`${item.identifier} ${item.name}`) &&
  /warlock|bruxo/i.test(`${item.system.classIdentifier} ${item.flags?.plutonium?.parentClassName}`));
const hasProject = (state, id) => Object.hasOwn(state.projects, id) ? state.projects[id] : null;
const getActive = state => {
  const project = hasProject(state, state.active);
  requireRule(project?.status === "active", "Ative um projeto de pesquisa.");
  requireRule(!Object.values(state.tasks).some(t => t.projectId === project.id && t.blocking), "Resolva a pendência do projeto antes de continuar.");
  requireRule(!project.special || project.points < Math.ceil(project.terms.goal / 2) || project.tested, "Faça o teste supervisionado do protótipo antes de continuar.");
  return project;
};
const scrollMatches = (item, level) => {
  const marked = item?.getFlag(ID, "rehearsal");
  if (marked) return marked.level === level;
  const linkedLevel = item?.system?.spell?.system?.level ?? item?.getFlag("dnd5e", "spellLevel")?.base ??
    item?.getFlag("dnd5e", "spellLevel")?.value;
  return item?.type === "consumable" && item?.system?.type?.value === "scroll" && linkedLevel === level;
};
export const eligibleScrolls = (actor, level) => actor.items.filter(item => scrollMatches(item, level));
const availableWeek = (state, key) => state.used[key] === undefined || game.time.worldTime - state.used[key] >= WEEK;
const enforceAccess = (state, data) => {
  requireRule(data.access === true, "Confirme o acesso pelo tempo completo no laboratório.");
  const needed = state.modules.hourglass ? 2 : 4;
  requireRule(data.hours === null || data.hours === undefined || (Number.isFinite(data.hours) && data.hours >= needed),
    `O acesso precisa durar ao menos ${needed} horas.`);
};

// Regras da troca no Grimório, usadas pela ação e pela interface para explicar o mesmo resultado.
export function swapWindow(actor, state, entry, name = entry.name) {
  if (!state.tier || state.destroyed) return { ok: false, reason: "O laboratório precisa estar montado para fazer a troca." };
  if (entry.inaccessible) return { ok: false, reason: "Esta fórmula ainda não pode ser aprendida. Ensine a um aliado apto ou encomende pergaminhos." };
  if (!canCast(actor, entry.level)) return { ok: false, reason: `Seu personagem ainda não conjura magias de ${entry.level}º círculo. A troca fica liberada quando ele puder.` };
  if (actor.items.some(other => other.type === "spell" && other.name === name)) return { ok: false, reason: "Essa magia já está na sua ficha." };
  if (!state.rest) return { ok: false, reason: "A troca abre depois de um descanso longo registrado pela ficha. Descanse e volte aqui." };
  if (state.rest.swap) return { ok: false, reason: `Você já fez a troca do descanso ${state.rounds}. A próxima troca abre após o próximo descanso longo.` };
  return { ok: true, reason: `Disponível agora: uma troca no descanso ${state.rounds}, válida até o próximo descanso longo.` };
}

export function swapPlan(entry, prior, isGM = false) {
  if (!prior || prior.type !== "spell") return { ok: false, reason: "Selecione uma magia da ficha para sair." };
  if (prior.getFlag(ID, "grant")) return { ok: false, reason: "Protótipos e infusões temporárias não podem ser trocados." };
  if (entry.level === 0 && prior.system.level !== 0) return { ok: false, reason: "Um truque só substitui outro truque." };
  if (entry.level > 0 && prior.system.level === 0) return { ok: false, reason: "Uma magia de círculo não substitui um truque." };
  if (entry.level >= 6 && prior.system.level !== entry.level) return { ok: false, reason: `A partir do 6º círculo, a magia que sai precisa ser de ${entry.level}º círculo.` };
  if (entry.level > 0 && !(prior.system.prepared > 0) && !isGM) return { ok: false, reason: "A magia que sai precisa estar preparada." };
  const prepares = CONFIG.DND5E.spellcasting[prior.system.method]?.prepares === true && prior.system.method !== "pact";
  const mode = prior.system.level > 0 && prepares ? "unprepared" : "removed";
  return {
    ok: true, mode, needsGM: prior.system.level > 0 && !prepares,
    effect: mode === "unprepared" ? `${prior.name} continua na ficha, apenas deixa de estar preparada.`
      : `${prior.name} sai da ficha. Uma cópia completa fica salva no Grimório.`
  };
}

function refreshProgress(state, project) {
  const halfway = Math.ceil(project.terms.goal / 2);
  if (project.creation && project.points >= halfway) project.prototype = true;
  const ready = project.points >= project.terms.goal && (!project.special || project.tested);
  if (!ready) return;
  project.status = project.creation ? "finalReview" : "ready";
  if (state.active === project.id) state.active = null;
}

async function finalize(ctx, project) {
  const { actor, state, tx } = ctx;
  if (project.special) {
    const scroll = actor.items.get(ctx.data.scrollId);
    requireRule(scrollMatches(scroll, project.level) || (ctx.user.isGM && project.level === 0 && ctx.data.alternative && scroll),
      "Selecione o segundo pergaminho do mesmo círculo.");
    tx.consume(scroll);
  }
  let itemId = project.itemId;
  if (!itemId) {
    itemId = uid();
    const ownership = labOwnership(actor);
    if (project.addToLists) ownership.default = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    tx.stage(() => createSpell(project.source, { ownership, id: itemId, addToLists: Boolean(project.addToLists) }),
      () => game.items.get(itemId)?.delete());
  }
  project.itemId = itemId;
  project.status = "completed";
  state.grim[project.id] = { name: project.source.name, itemId, level: project.level, inaccessible: project.special };
  addLog(state, `${project.source.name} registrada no Grimório.`);
}

async function applyComplication(ctx, project, result) {
  const { actor, state, tx } = ctx;
  const [name, rule] = COMPLICATIONS[result];
  addLog(state, `${project.source.name} · ${name}`);
  if (result === 1) {
    const dice = `${Math.max(1, project.level)}d6`;
    const roll = await askRoll(ctx, { title: `${name} · dano de energia`, flavor: name, formula: dice, allowBonus: true,
      details: [rule, state.modules.containment ? "A Câmara de Contenção Rúnica reduz o dano à metade." : ""].filter(Boolean) });
    const damage = Math.max(0, Math.round(roll.total));
    addLog(state, `${name} · ${damage} de dano${noted(roll)}.`);
    const hp = clone(actor.system._source.attributes.hp);
    tx.stage(() => actor.applyDamage([{ value: state.modules.containment ? Math.floor(damage / 2) : damage, type: "force" }]),
      () => actor.update({ "system.attributes.hp": hp }));
  }
  if (result === 2) task(state, "components", rule, project.id, { blocking: true });
  if (result === 3) task(state, "favor", rule, project.id, { blocking: true });
  if (result === 4) {
    if (state.modules.containment) {
      const save = await askRoll(ctx, { kind: "save", ability: "con", target: 15, advantage: true, allowMode: true, allowBonus: true,
        title: "Câmara de Contenção Rúnica · salvaguarda contra o Eco", flavor: "Câmara de Contenção Rúnica",
        details: ["Constituição CD 15 com vantagem. Sucesso anula o Eco Instável."] });
      addLog(state, `Salvaguarda contra o Eco · ${save.total}${noted(save)}.`);
      if (save.total >= 15) return;
    }
    task(state, "echo", rule, project.id);
  }
  if (result === 5) task(state, "escape", rule, project.id);
  if (result === 6) state.insomnia = state.rounds + 1;
}

async function complication(ctx, project) {
  const { state } = ctx;
  const first = await tableRoll(ctx, `Complicação de pesquisa · ${project.source.name}`, "Complicação de pesquisa");
  let result = first.total;
  addLog(state, `Complicação rolada · ${result}${noted(first)}.`);
  if (state.modules.containment && [1, 5].includes(result)) {
    result = (await tableRoll(ctx, "Câmara de Contenção Rúnica · rerrolagem obrigatória", "Câmara de Contenção Rúnica")).total;
  }
  if (state.servant >= 2 && !project.used.acolyte) {
    task(state, "complication", `Resultado ${result} · ${COMPLICATIONS[result][0]}`, project.id, { result, blocking: true });
  } else await applyComplication(ctx, project, result);
}

async function resolveTurn(ctx, project, roll, natural, canRepeat, hadAdvantage = false, notes = "") {
  const { state } = ctx;
  const gained = researchPoints(roll, project.terms.dc);
  if (canRepeat && !gained && state.modules.shelf && !project.used.shelf) {
    task(state, "repeat", "A Estante Sussurrante pode repetir este teste falho.", project.id, { roll, natural, hadAdvantage, blocking: true });
    return;
  }
  if (!gained && state.servant >= 3 && !project.used.vizier) {
    task(state, "vizier", "O Vizir Primordial pode converter a falha em 1 ponto.", project.id, { blocking: true });
  }
  project.points = Math.min(project.terms.goal, project.points + gained);
  if (natural === 1) await complication(ctx, project);
  refreshProgress(state, project);
  addLog(state, `${project.source.name} · teste ${roll} contra CD ${project.terms.dc}, +${gained} ponto(s)${notes}.`);
}

async function arcana(ctx, project, advantage = false, source = "") {
  const { state } = ctx;
  const tier = TIERS[state.tier - 1]?.bonus ?? 0;
  const spark = Number(state.servant > 0);
  const details = [`CD ${project.terms.dc} · sucesso vale 1 ponto, ou 2 ao superar a CD em 5`,
    `Progresso ${project.points}/${project.terms.goal} pontos`];
  if (tier) details.push(`Bônus do laboratório +${tier}`);
  if (spark) details.push("Fagulha +1");
  if (advantage) details.push(`Vantagem: ${source || "laboratório"}`);
  details.push("Um 1 natural causa uma complicação.");
  const result = await ctx.roll({
    actorId: ctx.actor.id, kind: "skill", skill: "arc", ability: "int", bonus: String(tier + spark),
    target: project.terms.dc, advantage, allowMode: true, allowBonus: true, cancellable: true,
    title: `Pesquisa arcana · ${project.source.name}`, details,
    flavor: `Pesquisa arcana · ${project.source.name} (CD ${project.terms.dc})`
  });
  return [result.total, result.natural, noted(result)];
}

async function closeOpportunity(ctx) {
  const { actor, state } = ctx;
  if (!state.rest || state.rest.closed) return;
  state.rest.closed = true;
  if (!state.modules.automaton || state.automatonJammed || state.rest.personal || !state.active || state.destroyed) return;
  let project;
  try { project = getActive(state); } catch { return; }
  const natural = await nativeRoll("1d20", actor, "Autômato Escriba");
  if (natural === 1) {
    state.automatonJammed = true;
    addLog(state, "Autômato Escriba travado.");
    return;
  }
  const gained = Number(natural + state.tier >= project.terms.dc);
  project.points = Math.min(project.terms.goal, project.points + gained);
  refreshProgress(state, project);
  addLog(state, `Autômato · ${natural} + ${state.tier} contra CD ${project.terms.dc}, +${gained} ponto(s).`);
}

function configureModule(state, kind, data) {
  if (kind === "archmage") {
    requireRule(data.first !== data.second && CONFIG.DND5E.spellSchools[data.first] && CONFIG.DND5E.spellSchools[data.second], "Selecione duas escolas diferentes.");
    return { schools: [data.first, data.second] };
  }
  if (kind === "forge") {
    requireRule(Object.hasOwn(ELEMENT_DAMAGE, data.element), "Selecione o elemento do núcleo.");
    return { element: data.element };
  }
  if (kind === "lens") {
    requireRule(typeof data.list === "string" && /^class:[\w-]+$/.test(data.list), "Selecione a lista de outra classe.");
    return { list: data.list };
  }
  if (kind === "mind") return { name: text(data.name, 80), personality: text(data.personality) };
  return {};
}

function gearSource(name, description, flags, quantity = 1) {
  return { name, type: "loot", img: "icons/svg/scroll.svg", system: { quantity, description: { value: `<p>${escape(description)}</p>` } }, flags: { [ID]: flags } };
}

function selectGrim(state, id) {
  const entry = state.grim[id];
  requireRule(entry && game.items.has(entry.itemId), "A magia precisa estar no Grimório e o item precisa existir.");
  return { entry, item: game.items.get(entry.itemId) };
}

function hasScribeProficiency(actor) {
  return Number(actor.system.skills?.arc?.value) >= 1 || Object.entries(actor.system.tools ?? {}).some(([key, tool]) =>
    /caligraf|calligraph/i.test(`${key} ${tool.label ?? ""}`) && Number(tool.value) >= 1
  );
}

function expireGrant({ tx }, carrier, id) {
  const item = carrier?.items.get(id);
  const grant = item?.getFlag(ID, "grant");
  if (!grant?.active) return;
  tx.stage(() => item.setFlag(ID, "grant.active", false), () => item.setFlag(ID, "grant.active", true));
}

function undoUpgrade(ctx, upgrade) {
  const { actor, state, tx } = ctx;
  const { key, kind, level, rule, work } = upgrade;
  const record = work?.record ?? state.upgradeRecords[key];
  if (work) {
    state.works = state.works.filter(entry => entry !== work);
    if (kind === "tier" && level === 1) state.site = "";
  } else if (kind === "tier" || kind === "servant") {
    requireRule(!state.works.some(entry => entry.kind === kind), "Cancele a obra em andamento antes de desfazer o upgrade concluído.");
    const previous = level - 1;
    if (kind === "tier") {
      requireRule(state.servant <= previous && !state.works.some(entry => entry.kind === "servant" && state.servant >= previous)
        && !Object.entries(MODULES).some(([module, config]) => config.tier > previous &&
          (Object.hasOwn(state.modules, module) || state.works.some(entry => entry.kind === module))),
      "Desfaça primeiro os módulos, as obras e as formas do Servo que exigem este tier.");
      const project = hasProject(state, state.active);
      if (project?.level > TIERS[previous - 1].max) {
        project.status = "paused";
        state.active = null;
        addLog(state, `${project.source.name} pausada por exigir um tier superior.`);
      }
    } else if (previous === 0 || record?.previousServantInfo !== undefined) {
      state.servantInfo = record?.previousServantInfo ?? undefined;
    }
    state[kind] = previous;
  } else {
    delete state.modules[kind];
    if (kind === "automaton") delete state.automatonJammed;
    if (kind === "martial" && state.infusion) {
      expireGrant(ctx, game.actors.get(state.infusion.allyId), state.infusion.grantId);
      delete state.infusion;
    }
  }
  delete state.upgradeRecords[key];
  tx.actorUpdate("system.currency.gp", Number(actor.system.currency.gp ?? 0) + rule.cost);
  if (record?.component) tx.restoreItemUnit(record.component);
  addLog(state, `Upgrade desfeito · ${upgrade.label} · ${rule.cost} po devolvidas.`);
}

export const actions = {
  async build({ actor, state, data, user, tx }) {
    requireRule(!state.destroyed, "Remonte o laboratório antes de iniciar outra obra.");
    const key = text(data.kind, 30);
    requireRule(!state.works.some(w => w.kind === key), "Essa obra já está em andamento.");
    let rule, component, config = {};
    if (key === "tier") {
      rule = TIERS[state.tier];
      requireRule(rule, "Todos os tiers já foram concluídos.");
      if (!state.tier) {
        requireRule(data.confirmSite === true && text(data.site), "Confirme o espaço extradimensional e dê um nome a ele.");
        state.site = text(data.site, 100);
      }
      if (state.tier === 2 && state.tier3Item) {
        const item = actor.items.get(data.itemId);
        requireRule(item && itemChoices(item, state.tier3Item), `O mestre exige ${state.tier3Item} para o tier 3.`);
        tx.consume(item);
        component = item.toObject();
      }
    } else if (key === "servant") {
      live(state);
      requireRule(genie(actor) || state.genieApproved, "O Servo exige bruxo com patrono Gênio confirmado.");
      rule = SERVANT[state.servant];
      requireRule(rule && state.tier > state.servant, "A forma exige o tier correspondente e as formas anteriores.");
      config = { name: text(data.name, 80), appearance: text(data.personality) };
    } else {
      live(state);
      rule = MODULES[key];
      requireRule(rule && state.tier >= rule.tier && !Object.hasOwn(state.modules, key), "Este módulo já está instalado ou o tier é insuficiente.");
      if (key === "archmage") gmOnly(user);
      if (key === "lens") requireRule(!actorList(actor).includes(data.list), "Escolha uma lista de outra classe.");
      config = configureModule(state, key, data);
      if (rule.item) {
        const item = actor.items.get(data.itemId);
        requireRule(item && (itemChoices(item, rule.item) || user.isGM), `Selecione o item exigido: ${rule.item}.`);
        tx.consume(item);
        component = item.toObject();
        config.installedItem = item.name;
      }
    }
    tx.charge(rule.cost);
    state.works.push({ kind: key, name: rule.name, remaining: rule.rests, config, record: { component } });
    addLog(state, `Obra iniciada · ${rule.name} · ${rule.cost} po.`);
  },

  async rest(ctx) {
    const { state, data } = ctx;
    if (!state.site && !Object.keys(state.projects).length) return { skip: true };
    if (data.event && state.rest?.event === data.event) return { skip: true };
    await closeOpportunity(ctx);
    state.rounds++;
    state.rest = { event: text(data.event, 100), closed: false, personal: false, dream: false, swap: false };
    if (state.infusion) expireGrant(ctx, game.actors.get(state.infusion.allyId), state.infusion.grantId);
    if (state.prototypeGrant) expireGrant(ctx, ctx.actor, state.prototypeGrant);
    delete state.infusion;
    delete state.prototypeGrant;
    delete state.prototypeProject;
    for (const work of state.works) {
      if (state.destroyed && work.kind !== "restore") continue;
      if (--work.remaining > 0) continue;
      if (work.kind === "tier") {
        state.tier++;
        if (work.record?.component) state.upgradeRecords[gradeUpgradeKey("tier", state.tier)] = work.record;
      } else if (work.kind === "servant") {
        state.servant++;
        state.upgradeRecords[gradeUpgradeKey("servant", state.servant)] = { previousServantInfo: state.servantInfo ?? null };
        state.servantInfo = { ...state.servantInfo, ...Object.fromEntries(Object.entries(work.config).filter(([, value]) => value)) };
      } else if (work.kind === "restore") state.destroyed = false;
      else {
        state.modules[work.kind] = work.config;
        if (work.record?.component) state.upgradeRecords[work.kind] = work.record;
      }
      addLog(state, `Obra concluída · ${work.name}.`);
    }
    state.works = state.works.filter(work => work.remaining > 0);
  },

  async submit({ actor, state, data, user }) {
    const original = data.originalUuid ? await fromUuid(data.originalUuid) : null;
    requireRule(!data.originalUuid || (original?.type === "spell" && original.testUserPermission(user, "LIMITED")), "Magia de origem indisponível.");
    let source;
    if (original) {
      source = spellSource(original);
      source.flags ??= {};
      source.flags[ID] = { ...source.flags[ID], lists: spellLists(original) };
    } else {
      source = validateSpell(data.source);
      if (!user.isGM) {
        const supported = [ID, "dnd5e", "plutonium"];
        source.flags = Object.fromEntries(Object.entries(source.flags ?? {}).filter(([key]) => supported.includes(key)));
      }
    }
    let project = hasProject(state, data.projectId);
    if (project) requireRule(project.status === "changes" && !original, "Esta proposta não está aberta para alterações.");
    else project = { id: uid(), points: 0, used: {}, creation: !original };
    project.source = source;
    project.level = source.system.level;
    project.lists = spellLists(source);
    project.status = "submitted";
    project.note = text(data.note);
    if (!state.projects[project.id]) state.projects[project.id] = project;
    addLog(state, `Proposta enviada · ${source.name}.`);
    return project.id;
  },

  async review({ actor, state, data, user }) {
    gmOnly(user);
    const project = hasProject(state, data.projectId);
    requireRule(project && ["submitted", "finalReview", "finalChanges"].includes(project.status), "A proposta não está em revisão.");
    const final = ["finalReview", "finalChanges"].includes(project.status);
    if (data.source) project.source = validateSpell(data.source);
    project.note = text(data.note);
    if (data.decision === "reject") project.status = "rejected";
    else if (data.decision === "changes") project.status = final ? "finalChanges" : "changes";
    else {
      requireRule(data.decision === "approve", "Decisão inválida.");
      const source = project.source;
      const level = source.system.level;
      const lists = spellLists(source);
      requireRule(lists.length > 0 || ["foreign", "own"].includes(data.tradition), "Confirme a tradição. A magia não tem listas registradas.");
      const foreign = data.tradition === "foreign" || (data.tradition !== "own" && lists.length > 0 && !lists.some(list => actorList(actor).includes(list)));
      const above = !canCast(actor, level);
      const special = project.creation && (above || foreign);
      requireRule(project.creation || !above || data.exception === true, "Pesquisa de magia existente acima do círculo exige exceção explícita.");
      if (final) {
        requireRule(level === project.level && source.system.school === project.approvedSchool && foreign === project.foreign
          && special === project.special,
          "A mudança afeta as condições de pesquisa. Use a opção de reabrir a revisão de custos.");
      }
      project.level = level;
      project.lists = lists;
      project.foreign = foreign;
      project.special = special;
      project.exception = data.exception === true;
      project.approvedSchool = source.system.school;
      project.addToLists = data.addToLists === true;
      project.status = final ? "ready" : "approved";
    }
    addLog(state, `${project.source.name} · revisão ${data.decision}.`);
  },

  async finalEdit({ state, data, user }) {
    const project = hasProject(state, data.projectId);
    requireRule(project && ["finalReview", "finalChanges"].includes(project.status), "O ajuste final ainda não está disponível.");
    project.source = validateSpell(data.source);
    project.status = "finalReview";
    if (!user.isGM) project.revision = (project.revision ?? 0) + 1;
    addLog(state, `${project.source.name} · ajuste final enviado por ${user.name}.`);
  },

  async reprice({ state, data, user }) {
    gmOnly(user);
    const project = hasProject(state, data.projectId);
    requireRule(project && ["finalReview", "finalChanges"].includes(project.status), "Projeto fora do ajuste final.");
    project.credit = (project.terms?.project ?? 0) + (project.terms?.catalysts ?? 0);
    project.status = "submitted";
    project.tested = false;
    project.prototype = false;
    addLog(state, `${project.source.name} voltou para revisão de custos. O valor pago vira crédito.`);
  },

  async forge({ state, data, user }) {
    gmOnly(user);
    const project = hasProject(state, data.projectId);
    requireRule(state.modules.forge && project?.creation && project.status === "submitted" && !project.forged, "A Forja exige uma criação inédita em revisão e disponível para ajuste.");
    const types = ELEMENT_DAMAGE[state.modules.forge.element];
    const props = Object.values(project.source.system.activities ?? {}).flatMap(a => a.damage?.parts ?? []);
    const eligible = props.filter(part => part.types?.length && part.types.every(type => types.includes(type)));
    requireRule(eligible.length, "A criação não tem parcelas do elemento compatível.");
    if (data.effect) {
      project.source.system.description.value += `<p><strong>Forja Primordial</strong> ${escape(text(data.effect))}</p>`;
      project.source.flags ??= {};
      project.source.flags[ID] ??= {};
      project.source.flags[ID].manual = [project.source.flags[ID].manual, text(data.effect)].filter(Boolean).join(" ");
    } else {
      const steps = [4, 6, 8, 10, 12];
      for (const part of eligible) {
        requireRule(!part.custom?.enabled, "Ajuste fórmulas avançadas pelo Criador antes de aprovar.");
        if (part.denomination >= 12) continue;
        const next = steps[steps.indexOf(part.denomination) + 1];
        requireRule((steps.includes(part.denomination) && next) || steps.includes(Number(data.die)), "Indique o tamanho do dado para parcelas fora da sequência.");
        part.denomination = steps.includes(part.denomination) ? next : Number(data.die);
      }
    }
    project.forged = true;
  },

  async start({ actor, state, data, tx }) {
    live(state);
    const project = hasProject(state, data.projectId);
    requireRule(project && ["approved", "paused"].includes(project.status), "O projeto precisa estar aprovado ou pausado.");
    requireRule(!state.active, "Pause o projeto ativo antes de iniciar outro.");
    requireRule(project.level <= TIERS[state.tier - 1].max, "O círculo excede o limite do laboratório.");
    requireRule(canCast(actor, 0), "O personagem precisa ser capaz de conjurar.");
    requireRule(canCast(actor, project.level) || project.special || project.exception, "O personagem ainda não pode conjurar esse círculo.");
    if (project.status === "approved") {
      project.terms = projectTerms({ ...project, school: project.source.system.school, modules: state.modules });
      const cost = Math.max(0, project.terms.project + project.terms.catalysts - (project.credit ?? 0));
      if (data.cost !== undefined) requireRule(cost === Number(data.cost), "O custo mudou. Abra a confirmação novamente.");
      tx.charge(cost);
      delete project.credit;
      addLog(state, `${project.source.name} · ${cost} po pagos para iniciar a pesquisa.`);
    }
    project.status = "active";
    state.active = project.id;
    refreshProgress(state, project);
  },

  async pause({ state }) {
    const project = hasProject(state, state.active);
    requireRule(project?.status === "active", "Nenhum projeto ativo.");
    project.status = "paused";
    state.active = null;
  },

  async turn(ctx) {
    const { actor, state, data } = ctx;
    live(state);
    requireRule(state.rest && !state.rest.closed, "É preciso um descanso longo com oportunidade disponível.");
    requireRule(state.insomnia !== state.rounds, "A Insônia Arcana impede a pesquisa pessoal nesta oportunidade.");
    const dream = data.kind === "dream";
    if (dream) {
      requireRule(state.modules.dream && !state.rest.dream && availableWeek(state, "dream") && data.sleep === true, "O Altar exige descanso no laboratório e intervalo de 7 dias.");
    } else {
      requireRule(!state.rest.personal, "O turno normal deste descanso já foi usado.");
      enforceAccess(state, data);
    }
    if (dream) {
      state.rest.dream = true;
      state.used.dream = game.time.worldTime;
    } else state.rest.personal = true;
    if (data.kind === "repair") {
      requireRule(state.modules.automaton && state.automatonJammed, "O Autômato não está travado.");
      state.automatonJammed = false;
      addLog(state, "Autômato reparado usando um turno.");
      return;
    }
    const project = getActive(state);
    const source = data.advantage;
    if (source === "sanctum") requireRule(state.tier === 3 && !project.used.sanctum, "A vantagem do Sanctum já foi usada ou não está disponível.");
    if (source === "mind") requireRule(state.modules.mind && !project.used.mind, "A Conselheira não está disponível.");
    if (source === "table") {
      const ally = game.actors.get(data.allyId);
      requireRule(state.modules.table && availableWeek(state, "table") && ally && ally.id !== actor.id && canCast(ally, 0) && data.allyPresent === true, "A Mesa exige um aliado conjurador presente e intervalo de 7 dias.");
      state.used.table = game.time.worldTime;
    } else if (["sanctum", "mind"].includes(source)) project.used[source] = true;
    const advantage = ["table", "sanctum", "mind"].includes(source);
    const label = { table: "Mesa do Colaborador", sanctum: "Sanctum Arcano", mind: "Mente Arcana" }[source];
    const [roll, natural, notes] = await arcana(ctx, project, advantage, label);
    await resolveTurn(ctx, project, roll, natural, true, advantage, notes);
  },

  close: closeOpportunity,

  async prototype(ctx) {
    const { actor, state, data, tx, user } = ctx;
    live(state);
    const project = hasProject(state, data.projectId);
    requireRule(project?.creation && project.prototype && ["active", "paused", "finalReview", "finalChanges", "ready"].includes(project.status), "O protótipo ainda não está disponível.");
    requireRule(state.rest && state.lastPrototype !== state.rounds, "O teste está disponível uma vez por descanso longo.");
    if (project.special) {
      gmOnly(user);
      requireRule(!project.tested && data.inside === true, "O primeiro teste especial acontece sob supervisão, dentro do laboratório.");
      const scroll = actor.items.get(data.scrollId);
      requireRule(scrollMatches(scroll, project.level) || (project.level === 0 && data.alternative && scroll), "Selecione o pergaminho do mesmo círculo.");
      tx.consume(scroll);
    } else if (project.level > 0) spendSlot(actor, tx, data.slot, project.level);
    if (data.reviser) {
      requireRule(state.modules.mind && !project.used.reviser, "A Revisora já ajudou neste projeto ou não está instalada.");
      project.used.reviser = true;
    }
    project.tested = true;
    state.lastPrototype = state.rounds;
    if (!(data.inside && state.modules.dummy) && !data.reviser) {
      const check = await askRoll(ctx, { title: `Teste de protótipo · ${project.source.name}`, flavor: "Teste de protótipo",
        formula: "1d6", table: { 1: "Complicação" }, details: ["Com 1 no d6 ocorre uma complicação."] });
      addLog(state, `Teste de protótipo · d6 ${check.total}${noted(check)}.`);
      if (Math.round(check.total) <= 1) await complication(ctx, project);
    }
    refreshProgress(state, project);
    addLog(state, `Protótipo de ${project.source.name} testado.`);
    const level = project.special || project.level === 0 ? project.level : slotLevel(data.slot, nativeSlot(actor, data.slot));
    state.prototypeProject = project.id;
    state.prototypeGrant = tx.addItem(grantedSpell(project.source, {
      kind: "prototype", name: "Protótipo", creatorId: actor.id, level
    }));
  },

  async finish(ctx) {
    const { state, data } = ctx;
    live(state);
    const project = hasProject(state, data.projectId);
    requireRule(project?.status === "ready", "O projeto ainda não está pronto para concluir.");
    requireRule(!Object.values(state.tasks).some(t => t.projectId === project.id && t.blocking), "Resolva as pendências antes de concluir.");
    await finalize(ctx, project);
  },

  async task(ctx) {
    const { state, data, actor, tx, user } = ctx;
    const record = state.tasks[data.taskId];
    requireRule(record, "Pendência já resolvida.");
    const project = hasProject(state, record.projectId);
    delete state.tasks[record.id];
    if (record.type === "components") {
      requireRule(["pay", "lose"].includes(data.choice), "Escolha pagar ou perder pontos.");
      if (data.choice === "pay") tx.charge(project.terms.project * (state.modules.distiller ? 0.10 : 0.25));
      else {
        project.points = Math.max(0, project.points - 2);
        if (["ready", "finalReview", "finalChanges"].includes(project.status)) {
          project.status = state.active ? "paused" : "active";
          if (!state.active) state.active = project.id;
        }
      }
    } else if (record.type === "repeat") {
      requireRule(["keep", "reroll"].includes(data.choice), "Escolha manter ou repetir.");
      requireRule(data.choice !== "reroll" || state.modules.shelf, "A Estante Sussurrante precisa estar instalada.");
      if (data.choice === "reroll") project.used.shelf = true;
      const [total, natural, notes] = data.choice === "reroll"
        ? await arcana(ctx, project, record.hadAdvantage, "teste original") : [record.roll, record.natural, ""];
      await resolveTurn(ctx, project, total, natural, false, false, notes);
    } else if (record.type === "vizier") {
      requireRule(["keep", "point"].includes(data.choice), "Escolha manter ou conceder 1 ponto.");
      if (data.choice === "point") {
        requireRule(state.servant >= 3, "O Vizir Primordial precisa estar formado.");
        project.used.vizier = true;
        project.points = Math.min(project.terms.goal, project.points + 1);
        refreshProgress(state, project);
      }
    } else if (record.type === "complication") {
      if (data.choice === "reroll") {
        requireRule(state.servant >= 2, "O Acólito Elemental precisa estar formado.");
        project.used.acolyte = true;
        const second = (await tableRoll(ctx, "Acólito Elemental · nova complicação", "Acólito Elemental")).total;
        task(state, "chooseComplication", "Escolha o resultado da complicação.", project.id,
          { result: record.result, second, blocking: true });
      } else {
        requireRule(data.choice === "keep", "Escolha manter ou repetir.");
        await applyComplication(ctx, project, record.result);
      }
    } else if (record.type === "chooseComplication") {
      requireRule(["first", "second"].includes(data.choice), "Escolha um dos resultados rolados.");
      await applyComplication(ctx, project, data.choice === "second" ? record.second : record.result);
    } else {
      gmOnly(user);
      requireRule(text(data.note), "Descreva como a pendência foi resolvida.");
    }
    addLog(state, `Pendência resolvida · ${record.type} ${text(data.note)}`.trim());
  },

  async echoTrigger({ actor, state, data }) {
    const pending = Object.values(state.tasks).filter(entry => entry.type === "echo" && !entry.triggered);
    if (!pending.length) return { skip: true };
    for (const entry of pending) {
      entry.triggered = true;
      entry.title = `Eco ativado por ${text(data.spell, 120)}. O mestre define o efeito estranho.`;
    }
    await announce(actor, "Eco Instável ativado. O mestre pode resolvê-lo nas pendências do laboratório.");
  },

  async archive(ctx) {
    const { state, data } = ctx;
    live(state);
    requireRule(state.modules.mind && state.rest && state.used.archive !== state.rounds && text(data.note), "A Arquivista responde a uma pergunta por descanso.");
    const roll = await askRoll(ctx, { title: "Mente Arcana · Arquivista", flavor: "Mente Arcana · Arquivista",
      formula: "1d20 + 10", allowBonus: true, cancellable: true, details: [`Pergunta: ${text(data.note)}`, "Arcanismo +10"] });
    state.used.archive = state.rounds;
    task(state, "archive", `${text(data.note)} · Arcanismo ${roll.total}${noted(roll)}`);
  },

  async order({ actor, state, data, tx, user }) {
    live(state);
    const id = uid();
    if (data.kind === "rehearsal") {
      const project = hasProject(state, data.projectId);
      requireRule(project?.special && project.terms && !["completed", "rejected"].includes(project.status), "Selecione um projeto especial iniciado.");
      const qty = Number(data.quantity);
      requireRule(Number.isInteger(qty) && qty >= 1 && qty <= 2, "Encomende um ou dois pergaminhos.");
      tx.charge(qty * project.terms.scroll);
      state.orders[id] = { kind: "rehearsal", name: `Pergaminho de Ensaio · ${project.level || "Truque"}`, level: project.level, qty, status: "awaiting" };
    } else {
      const { entry } = selectGrim(state, data.projectId);
      if (data.kind === "scribe") {
        requireRule(state.modules.desk && entry.level <= 5 && canCast(actor, entry.level) && !entry.inaccessible, "A Escrivaninha exige uma magia conjurável do Grimório até 5º.");
        requireRule(hasScribeProficiency(actor) || user.isGM && data.exception === true, "A transcrição de 2024 exige proficiência em Arcanismo ou suprimentos de calígrafo.");
        const [days, cost] = SCROLL_2024[entry.level];
        tx.charge(cost * 0.75);
        state.orders[id] = { kind: "scribe", projectId: data.projectId, name: entry.name, status: "inProgress", remaining: days * 4 };
      } else {
        requireRule(["teach", "commission"].includes(data.kind), "Tipo de encomenda inválido.");
        const recipient = data.kind === "teach" ? game.actors.get(data.recipientId) : null;
        if (data.kind === "teach") requireRule(recipient && recipient.id !== actor.id && canCast(recipient, entry.level), "Selecione um aliado apto.");
        state.orders[id] = { kind: data.kind, projectId: data.projectId, name: entry.name, recipientId: recipient?.id, status: "awaiting", requester: user.id };
      }
    }
  },

  async scribeWork({ actor, state, data, user }) {
    live(state);
    const order = state.orders[data.orderId];
    requireRule(state.modules.desk && order?.kind === "scribe" && order.status === "inProgress", "Selecione uma transcrição em andamento.");
    const { entry, item } = selectGrim(state, order.projectId);
    const prepared = actor.itemTypes.spell.some(spell => spell.name === item.name &&
      (entry.level === 0 || spell.system.prepared > 0 || !spell.system.canPrepare));
    requireRule(prepared || user.isGM && data.exception === true, "A magia precisa estar preparada ou conhecida durante o trabalho.");
    requireRule(!item.system.properties.has("material") || data.material === true, "Confirme os componentes materiais.");
    const day = Math.floor(game.time.worldTime / 86400);
    const worked = state.used.scribeDay === day ? state.used.scribeHours : 0;
    requireRule(Number.isFinite(data.hours) && data.hours > 0 && data.hours <= Math.min(8 - worked, order.remaining),
      "Registre até 8 horas de trabalho no dia da campanha, respeitando o saldo da transcrição.");
    state.used.scribeDay = day;
    state.used.scribeHours = worked + data.hours;
    order.remaining = Math.max(0, order.remaining - data.hours);
    if (!order.remaining) order.status = "ready";
    addLog(state, `Transcrição de ${order.name} · ${data.hours} horas registradas.`);
  },

  async deliver({ actor, state, data, tx, user }) {
    gmOnly(user);
    const order = state.orders[data.orderId];
    requireRule(order && ["ready", "awaiting", "scheduled"].includes(order.status), "Encomenda indisponível para entrega.");
    if (order.kind === "rehearsal") tx.addItem(gearSource(order.name, "Só pode ser usado no Laboratório Arcano e não pode ser vendido.", { rehearsal: { level: order.level } }, order.qty));
    else {
      const { item } = selectGrim(state, order.projectId);
      if (order.kind !== "scribe") {
        const cost = Number(data.cost ?? 0);
        requireRule(Number.isFinite(cost) && cost >= 0 && text(data.note), "Informe custo e prazo ou condições acordadas.");
        if (order.status === "awaiting") {
          tx.charge(cost);
          order.note = text(data.note);
          order.status = "scheduled";
          return;
        }
      }
      if (order.kind === "teach") {
        const recipient = game.actors.get(order.recipientId);
        requireRule(recipient && canCast(recipient, item.system.level), "O aliado ainda precisa estar apto.");
        tx.addItem(spellSource(item), recipient);
      } else {
        if (order.kind === "scribe" && item.system.properties.has("material") && item.system.materials.consumed) {
          const component = actor.items.get(data.materialId);
          requireRule(component || data.materialConfirmed === true, "Selecione o componente consumido ou confirme o gasto na mesa.");
          if (component) tx.consume(component);
        }
        const ownedSource = new Item.implementation(spellSource(item), { parent: actor });
        const scroll = await Item.implementation.createScrollFromSpell(ownedSource, {}, { dialog: false });
        requireRule(scroll, "O dnd5e não gerou um pergaminho para esta magia.");
        tx.addItem(typeof scroll.toObject === "function" ? spellSource(scroll) : scroll);
      }
    }
    order.status = "delivered";
  },

  async swap({ actor, state, data, tx, user }) {
    live(state);
    const { entry, item } = selectGrim(state, data.projectId);
    const availability = swapWindow(actor, state, entry, item.name);
    requireRule(availability.ok, availability.reason);
    const prior = actor.items.get(data.priorId);
    const plan = swapPlan(entry, prior, user.isGM);
    requireRule(plan.ok, plan.reason);
    if (plan.needsGM) gmOnly(user);
    const handledAsPrepared = plan.mode === "unprepared";
    const dataToAdd = spellSource(item);
    dataToAdd.system.method = prior.system.method;
    dataToAdd.system.prepared = prior.system.prepared;
    dataToAdd.system.sourceItem = prior.system.sourceItem;
    const previous = prior.toObject();
    const kept = handledAsPrepared;
    if (kept) {
      tx.stage(() => prior.update({ "system.prepared": 0 }), () => prior.update({ "system.prepared": previous.system.prepared }));
    } else {
      tx.stage(() => prior.delete(), () => actor.createEmbeddedDocuments("Item", [previous], { keepId: true }));
    }
    const itemId = tx.addItem(dataToAdd);
    state.rest.swap = true;
    const id = uid();
    state.swaps[id] = { id, date: Date.now(), round: state.rounds, projectId: data.projectId, name: item.name, level: entry.level,
      itemId, mode: kept ? "unprepared" : "removed", prior: previous, user: user.name };
    addLog(state, `Troca · ${item.name} entrou no lugar de ${prior.name}. A magia anterior ficou registrada no Grimório.`);
  },

  async undoSwap({ actor, state, data, tx }) {
    const record = state.swaps[data.swapId];
    requireRule(record, "Essa troca já foi desfeita ou removida do registro.");
    const later = Object.values(state.swaps).find(other => other.prior._id === record.itemId);
    requireRule(!later, `Desfaça primeiro a troca mais recente, em que ${later?.prior.name} saiu para ${later?.name} entrar.`);
    const added = actor.items.get(record.itemId);
    const prior = actor.items.get(record.prior._id);
    if (prior) {
      const prepared = prior.system.prepared;
      if (prepared !== record.prior.system.prepared) {
        tx.stage(() => prior.update({ "system.prepared": record.prior.system.prepared }), () => prior.update({ "system.prepared": prepared }));
      }
    } else {
      requireRule(!actor.items.some(other => other.type === "spell" && other.name === record.prior.name && other.id !== record.itemId),
        `${record.prior.name} já está na ficha. Remova a cópia antes de desfazer a troca.`);
      tx.stage(async () => {
        const [created] = await actor.createEmbeddedDocuments("Item", [clone(record.prior)], { keepId: true });
        requireRule(created, `${record.prior.name} não pôde ser devolvida à ficha.`);
      }, () => actor.items.get(record.prior._id)?.delete());
    }
    if (added) {
      const snapshot = added.toObject();
      tx.stage(async () => {
        await added.delete();
        requireRule(!actor.items.has(added.id), `${record.name} não pôde ser removida da ficha.`);
      }, () => actor.items.has(snapshot._id) || actor.createEmbeddedDocuments("Item", [snapshot], { keepId: true }));
    }
    delete state.swaps[record.id];
    if (state.rest && record.round === state.rounds) state.rest.swap = false;
    addLog(state, `Troca desfeita · ${record.prior.name} voltou no lugar de ${record.name}.`);
  },

  async forgetSwap({ state, data }) {
    const record = state.swaps[data.swapId];
    requireRule(record, "Esse registro já foi removido.");
    requireRule(!Object.values(state.swaps).some(other => other.prior._id === record.itemId),
      "Remova primeiro o registro da troca mais recente que depende desta.");
    delete state.swaps[record.id];
    addLog(state, `Registro de troca removido · ${record.prior.name} substituída por ${record.name}.`);
  },

  async infusion({ actor, state, data, tx }) {
    live(state);
    const { entry, item } = selectGrim(state, data.projectId);
    requireRule(state.modules.martial && state.rest && !state.rest.closed && !state.infusion && entry.level <= 3
      && canCast(actor, entry.level) && !entry.inaccessible, "A Forja exige magia elegível e uma oportunidade de descanso aberta.");
    const ally = game.actors.get(data.allyId);
    const gear = ally?.items.get(data.gearId);
    requireRule(ally && ally.id !== actor.id && (gear?.type === "weapon" || gear?.type === "equipment" && gear.system.type.value in CONFIG.DND5E.armorTypes), "Selecione arma ou armadura do aliado.");
    spendSlot(actor, tx, data.slot, Math.max(1, entry.level));
    const cls = actor.spellcastingClasses?.[item.system.classIdentifier];
    const values = actor.system.attributes.spell;
    const dc = cls?.spellcasting?.save ?? values?.dc;
    const attack = cls?.spellcasting?.attack ?? values?.attack;
    const grantId = tx.addItem(grantedSpell(spellSource(item), {
      kind: "infusion", name: `Infusão de ${gear.name}`, creatorId: actor.id, dc, attack,
      level: slotLevel(data.slot, nativeSlot(actor, data.slot))
    }), ally);
    state.infusion = {
      allyId: ally.id, gearId: gear.id, itemId: item.id, name: item.name, gear: gear.name,
      dc, attack, grantId, used: false, round: state.rounds
    };
    addLog(state, `${gear.name} recebeu a infusão ${item.name}.`);
  },

  async release({ state, user, actor, tx }) {
    const infusion = state.infusion;
    requireRule(infusion && !infusion.used && infusion.round === state.rounds, "A infusão não está disponível.");
    const ally = game.actors.get(infusion.allyId);
    requireRule(user.isGM || ally?.testUserPermission(user, "OWNER"), "O aliado ou o mestre deve liberar a infusão.");
    const grant = ally?.items.get(infusion.grantId);
    requireRule(!grant || grant.system.uses.value > 0, "A infusão já foi usada pela ficha do aliado.");
    expireGrant({ tx }, ally, infusion.grantId);
    infusion.used = true;
    await announce(actor, `${infusion.name} liberada por ${infusion.gear}. Use CD ${infusion.dc ?? "da ficha"} e ataque ${infusion.attack ?? "da ficha"} do criador. O aliado mantém a concentração, quando aplicável.`);
  },

  async admin(ctx) {
    const { actor, state, data, user } = ctx;
    gmOnly(user);
    if (data.kind === "undoUpgrade" || data.kind === "deleteLab") {
      const journal = labJournal(actor);
      requireRule(journal && journal.id === data.journalId, "O registro do laboratório mudou. Abra a ação novamente.");
      if (data.kind === "deleteLab") {
        requireRule(data.confirm === true, "Confirme a exclusão definitiva do laboratório.");
        expireGrant(ctx, actor, state.prototypeGrant);
        if (state.infusion) expireGrant(ctx, game.actors.get(state.infusion.allyId), state.infusion.grantId);
        return { deleteJournal: journal };
      }
      const upgrade = reversibleUpgrades(state).find(entry => entry.id === data.upgrade);
      requireRule(upgrade, "Esse upgrade já foi desfeito ou mudou de estado. Abra a ação novamente.");
      undoUpgrade(ctx, upgrade);
      return;
    }
    if (data.kind === "destroy") {
      live(state);
      state.destroyed = true;
      if (!state.modules.vault) {
        state.grim = {};
        for (const project of Object.values(state.projects)) {
          if (["active", "paused", "ready", "finalReview", "finalChanges"].includes(project.status)) {
            project.points = 0;
            project.prototype = false;
            project.tested = false;
            project.used = {};
            project.status = state.active === project.id ? "active" : "paused";
          }
        }
        state.tasks = Object.fromEntries(Object.entries(state.tasks).filter(([, entry]) => !entry.projectId));
      }
    } else if (data.kind === "restore") {
      requireRule(state.destroyed && !state.works.some(w => w.kind === "restore") && text(data.site), "Informe o novo recipiente de um laboratório destruído.");
      state.site = text(data.site, 100);
      state.works.push({ kind: "restore", name: "Remontagem", remaining: 1 });
    } else if (data.kind === "prerequisites") {
      state.genieApproved = data.genie === true;
      state.tier3Item = text(data.item, 120);
    } else if (data.kind === "correction") {
      requireRule(text(data.note), "Registre um motivo para a correção.");
      const project = hasProject(state, data.projectId);
      if (data.tier !== null && data.tier !== undefined) {
        requireRule(Number.isInteger(data.tier) && data.tier >= 0 && data.tier <= 3, "O tier deve estar entre 0 e 3.");
        state.tier = data.tier;
        if (state.tier) state.site ||= text(data.site, 100) || `Laboratório de ${actor.name}`;
      }
      if (project && data.points !== null && data.points !== undefined) {
        requireRule(project.terms && Number.isInteger(data.points) && data.points >= 0 && data.points <= project.terms.goal, "Pontos fora da meta.");
        project.points = data.points;
        if (["active", "paused"].includes(project.status)) refreshProgress(state, project);
        else if (["ready", "finalReview", "finalChanges"].includes(project.status) && project.points < project.terms.goal) project.status = "paused";
      }
      if (["dream", "table"].includes(data.reset)) delete state.used[data.reset];
      if (data.reset === "turn" && state.rest) { state.rest.personal = false; state.rest.dream = false; state.rest.closed = false; }
      if (project && state.grim[project.id] && data.unlock === true) {
        requireRule(canCast(actor, project.level), "O personagem ainda não pode aprender este círculo.");
        state.grim[project.id].inaccessible = false;
      }
    } else throw new Error("Correção desconhecida.");
    addLog(state, `Ação do mestre · ${data.kind} ${text(data.note)}`.trim());
  }
};
