import { ArcaneWindow, ID, ask, button, choices, clone, escape, input, readControl, tabs, uid } from "./ui.mjs";
import { BALANCE } from "./rules.mjs";

const COMPONENTS = { vocal: "Verbal", somatic: "Somático", material: "Material", ritual: "Ritual", concentration: "Concentração" };
const SECTIONS = { identity: "Identidade", casting: "Conjuração e alvos", activity: "Atividades e efeitos", preview: "Prévia", drafts: "Rascunhos" };
const SPELL_TEMPLATES = { attack: "Ataque", save: "Salvaguarda", area: "Dano em área", heal: "Cura", condition: "Condição", utility: "Utilidade" };

export function spellLists(item) {
  const flags = item.flags?.[ID] ?? {};
  return [...new Set([
    ...Array.from(item.system?.spellLists ?? []), ...(flags.lists ?? []),
    ...(item.flags?.plutonium?.spellClassNames ?? []).map(name => `class:${name.toLowerCase().replaceAll(" ", "-")}`)
  ])];
}

export function spellSource(item) {
  const data = item.toObject();
  delete data._id;
  delete data.folder;
  delete data.ownership;
  delete data._stats;
  if (data.flags?.[ID]) delete data.flags[ID].grant;
  return data;
}

function cleanText(value) {
  return foundry.utils.cleanHTML(String(value ?? ""));
}

export function validateSpell(source) {
  const doc = new Item.implementation(clone(source));
  if (source?.type !== "spell" || !source.name?.trim()) throw new Error("Informe o nome da magia.");
  if (!Number.isInteger(source.system?.level) || source.system.level < 0 || source.system.level > 9) throw new Error("O círculo precisa estar entre 0 e 9.");
  if (!CONFIG.DND5E.spellSchools[source.system.school]) throw new Error("Selecione uma escola.");
  const description = new DOMParser().parseFromString(source.system.description?.value ?? "", "text/html").body;
  if (!description.textContent.trim() && !description.querySelector("img")) throw new Error("Descreva o efeito da magia.");
  if (!doc.system.activities.size) throw new Error("Inclua ao menos uma atividade.");
  for (const activity of doc.system.activities) {
    if (activity.type === "save" && !activity.save.ability.size) throw new Error(`Escolha o atributo da salvaguarda em ${activity.name}.`);
    const parts = activity.damage?.parts ?? (activity.healing ? [activity.healing] : []);
    for (const part of parts) {
      if (part.custom.enabled && (!part.custom.formula || !Roll.validate(part.custom.formula))) {
        throw new Error(`Confira a fórmula de ${activity.name}.`);
      }
    }
  }
  doc.validate({ strict: true, joint: true, embedded: true });
  const data = spellSource(doc);
  data.system.description.value = cleanText(data.system.description.value);
  return data;
}

export function draftsFor(actor) {
  return game.user.getFlag(ID, "drafts")?.[actor?.id ?? "avulsos"] ?? {};
}

async function saveDraft(actor, id, source) {
  const key = actor?.id ?? "avulsos";
  if (source) await game.user.setFlag(ID, `drafts.${key}.${id}`, { source, updated: Date.now() });
  else await game.user.unsetFlag(ID, `drafts.${key}.${id}`);
}

function models(actor) {
  return [...game.items, ...(actor?.items ?? [])].filter(item => item.type === "spell");
}

async function chooseModel(actor) {
  const groups = Object.fromEntries([
    ["local", "Itens do mundo e da ficha"],
    ...game.packs.filter(p => p.documentName === "Item" && p.visible).map(pack => [pack.collection, pack.title])
  ]);
  const group = await ask("Origem da magia", input("Local", "group", "local", { choices: groups }),
    form => form.querySelector("select").value);
  if (!group) return;
  let entries = models(actor);
  if (group !== "local") entries = Array.from(await game.packs.get(group).getIndex({ fields: ["type"] })).filter(e => e.type === "spell");
  if (!entries.length) throw new Error("Nenhuma magia encontrada neste local.");
  const list = Object.fromEntries(entries.toSorted((a, b) => a.name.localeCompare(b.name)).map(e => [group === "local" ? e.uuid : e._id, e.name]));
  const selected = await ask("Usar uma cópia da magia", input("Magia", "spell", Object.keys(list)[0], { choices: list }),
    form => form.querySelector("select").value);
  if (selected) return group === "local" ? fromUuid(selected) : game.packs.get(group).getDocument(selected);
}
export { chooseModel };

function baseSource() {
  return {
    name: "Nova magia", img: "icons/svg/book.svg", type: "spell",
    system: { level: 1, school: "evo", source: { rules: "2024" }, activation: { type: "action" }, description: { value: "" } },
    flags: { [ID]: { lists: [], manual: "" } }
  };
}

export class SpellCreator extends ArcaneWindow {
  static DEFAULT_OPTIONS = { window: { title: "Criador de Magias", icon: "fa-solid fa-wand-sparkles" } };

  constructor({ actor, source, draftId, onSubmit, submitLabel, ...options } = {}) {
    super({ actor, ...options });
    this.tab = "identity";
    this.draftId = draftId ?? uid();
    this.onSubmit = onSubmit;
    this.submitLabel = submitLabel ?? "Enviar ao mestre";
    this.setSource(source ?? baseSource());
  }

  setSource(source) {
    const draftId = this.draftId;
    const item = new Item.implementation({ ...clone(source), _id: uid() }, { parent: this.actor });
    this.item = item;
    if (item.isOwned) {
      const updateSource = item.updateSource.bind(item);
      item.updateSource = (changes, options) => {
        const diff = updateSource(changes, options);
        if (!options?.dryRun) item.prepareFinalAttributes();
        return diff;
      };
      item.prepareFinalAttributes();
    }
    item.update = async changes => {
      item.updateSource(changes);
      await saveDraft(this.actor, draftId, spellSource(item));
      if (this.item === item && this.rendered && this.tab === "activity") await this.render();
      return item;
    };
    item.updateEmbeddedDocuments = async (type, updates) => {
      if (type !== "ActiveEffect") throw new Error("Documento incorporado incompatível com o rascunho.");
      const effects = item.toObject().effects;
      for (const change of updates) {
        const target = effects.find(effect => effect._id === change._id);
        if (target) foundry.utils.mergeObject(target, change);
      }
      await item.update({ effects });
      return updates.map(update => item.effects.get(update._id)).filter(Boolean);
    };
  }

  get flags() { return this.item.flags[ID] ?? {}; }

  _onRender(context, options) {
    super._onRender(context, options);
    const editor = this.element.querySelector(".la-editor");
    editor?.addEventListener("paste", event => {
      event.preventDefault();
      const html = event.clipboardData.getData("text/html");
      document.execCommand(html ? "insertHTML" : "insertText", false, html ? cleanText(html) : event.clipboardData.getData("text/plain"));
    });
    editor?.addEventListener("drop", event => event.preventDefault());
  }

  async changed(control) {
    if (control.hasAttribute("data-list")) {
      const selected = readControl(control);
      const known = new Set(Array.from(control.options, option => option.value));
      const manual = (this.flags.lists ?? []).filter(value => !known.has(value));
      const lists = [...selected, ...manual];
      this.item.updateSource({ [`flags.${ID}.lists`]: lists });
      this.element.querySelector(`[data-field="flags.${ID}.lists"]`).value = lists.join(", ");
      return;
    }
    const path = control.dataset.field;
    if (!path) return;
    let value = readControl(control);
    if (path.startsWith("property.")) {
      const props = new Set(this.item.system.properties);
      const key = path.slice(9);
      if (value) props.add(key);
      else props.delete(key);
      this.item.updateSource({ "system.properties": Array.from(props) });
    } else {
      if (path.endsWith(".lists")) value = [...new Set(value.split(",").map(x => x.trim()).filter(Boolean))];
      this.item.updateSource({ [path]: value });
    }
    if (["property.material", "system.target.template.type", "system.range.units"].includes(path)) {
      this.captureDescription();
      await this.render();
    }
  }

  captureDescription() {
    const editor = this.element.querySelector(".la-editor");
    if (editor) this.item.updateSource({ "system.description.value": cleanText(editor.innerHTML) });
  }

  async perform(action, id) {
    if (action === "format") {
      this.element.querySelector(".la-editor")?.focus();
      const commands = { bold: "bold", italic: "italic", list: "insertUnorderedList" };
      document.execCommand(commands[id], false);
      return;
    }
    this.captureDescription();
    if (action === "tab") this.tab = id;
    if (action === "save") {
      await saveDraft(this.actor, this.draftId, spellSource(this.item));
      ui.notifications.info("Rascunho salvo.");
    }
    if (action === "load") {
      this.draftId = id;
      this.setSource(draftsFor(this.actor)[id].source);
      this.tab = "identity";
    }
    if (action === "deleteDraft") {
      if (!await ask("Excluir rascunho", "<p>Excluir este rascunho salvo?</p>")) return;
      await saveDraft(this.actor, id, null);
      if (this.draftId === id) {
        this.draftId = uid();
        this.setSource(spellSource(this.item));
      }
    }
    if (action === "new" || action === "model" || action === "template") {
      await saveDraft(this.actor, this.draftId, spellSource(this.item));
      let source = baseSource();
      if (action === "model") {
        const original = await chooseModel(this.actor);
        if (!original) return;
        source = spellSource(original);
        source.flags ??= {};
        source.flags[ID] = { lists: spellLists(original), manual: source.flags[ID]?.manual ?? "" };
      }
      this.draftId = uid();
      this.setSource(source);
      this.tab = "identity";
      if (action === "template") await this.applyTemplate(id);
    }
    if (action === "icon") {
      new foundry.applications.apps.FilePicker.implementation({
        type: "image", current: this.item.img,
        callback: async path => { this.item.updateSource({ img: path }); await this.render(); }
      }).browse();
      return;
    }
    if (action === "addActivity") {
      const type = await ask("Adicionar atividade", input("Tipo", "type", "attack", { choices: activityChoices() }),
        form => form.querySelector("select").value);
      if (type) await this.item.createActivity(type);
    }
    if (action === "editActivity") return this.item.system.activities.get(id).sheet.render({ force: true });
    if (action === "cloneActivity") {
      const source = this.item.system.activities.get(id).toObject();
      delete source._id;
      await this.item.createActivity(source.type, { ...source, name: `${source.name || activityChoices()[source.type]} (cópia)` }, { renderSheet: false });
    }
    if (action === "removeActivity") await this.item.deleteActivity(id);
    if (action === "addEffect") {
      const effects = this.item.toObject().effects;
      const effectId = uid();
      effects.push({ _id: effectId, name: "Novo efeito", img: this.item.img, transfer: false });
      await this.item.update({ effects });
      return this.editEffect(effectId);
    }
    if (action === "editEffect") return this.editEffect(id);
    if (action === "removeEffect") {
      const effects = this.item.toObject().effects.filter(effect => effect._id !== id);
      const updates = { effects };
      for (const activity of this.item.system.activities) {
        if (activity.effects.some(effect => effect._id === id)) {
          updates[`system.activities.${activity.id}.effects`] = activity.toObject().effects.filter(effect => effect._id !== id);
        }
      }
      await this.item.update(updates);
    }
    if (action === "submit" || action === "create") {
      const source = validateSpell(spellSource(this.item));
      await saveDraft(this.actor, this.draftId, source);
      if (action === "submit") {
        await this.onSubmit(source);
        await this.close();
      } else if (game.user.isGM) {
        const item = await createSpell(source);
        item.sheet.render({ force: true });
      }
    }
    await this.render();
  }

  editEffect(id) {
    const item = this.item;
    const effect = item.effects.get(id);
    if (!effect) return;
    effect.update = async changes => {
      effect.updateSource(changes);
      const effects = item.toObject().effects.map(entry => entry._id === id ? effect.toObject() : entry);
      await item.update({ effects });
      return effect;
    };
    return effect.sheet.render({ force: true });
  }

  async applyTemplate(template) {
    const type = ({ area: "save", condition: "save" })[template] ?? template;
    const data = {};
    const part = (number, denomination, types) => ({ number, denomination, types });
    if (type === "attack") {
      data.attack = { type: { value: "ranged", classification: "spell" } };
      data.damage = { parts: [part(2, 10, ["force"])] };
    }
    if (type === "save") {
      data.save = { ability: [template === "condition" ? "wis" : "dex"], dc: { calculation: "spellcasting" } };
      if (template !== "condition") data.damage = { onSave: "half", parts: [part(2, 6, ["fire"])] };
    }
    if (template === "condition") {
      const status = CONFIG.statusEffects.find(effect => effect.id === "poisoned");
      if (status) {
        const id = uid();
        const effects = this.item.toObject().effects;
        effects.push({ _id: id, name: game.i18n.localize(status.name), img: status.img, statuses: [status.id], transfer: false });
        this.item.updateSource({ effects });
        data.effects = [{ _id: id }];
      }
    }
    if (type === "heal") data.healing = part(2, 8, ["healing"]);
    if (template === "area") this.item.updateSource({ "system.target.template": { type: "sphere", size: "10" } });
    await this.item.createActivity(type, data, { renderSheet: false });
  }

  identity() {
    const system = this.item.system;
    const listNames = (dnd5e.registry.spellLists.options ?? []).filter(o => ["class", "subclass"].includes(o.type));
    return `<div class="la-grid">
      ${input("Nome", "name", this.item.name)}
      ${input("Ícone", "img", this.item.img)}${button("Escolher imagem", "icon")}
      ${input("Círculo", "system.level", system.level, { type: "number", min: 0, max: 9 })}
      ${input("Escola", "system.school", system.school, { choices: choices(CONFIG.DND5E.spellSchools) })}
      ${input("Método de conjuração", "system.method", system.method, { choices: choices(CONFIG.DND5E.spellcasting, { "": "Padrão da ficha" }) })}
      ${input("Atributo de conjuração", "system.ability", system.ability, { choices: choices(CONFIG.DND5E.abilities, { "": "Padrão da ficha" }) })}
      </div>
      <fieldset><legend>Listas de classe ou subclasse</legend>
      <label class="la-field"><span>Listas da magia</span><select multiple size="5" data-list>
        ${listNames.map(o => `<option value="${escape(o.value)}" ${this.flags.lists?.includes(o.value) ? "selected" : ""}>${escape(o.label)}</option>`).join("")}
      </select></label>
      ${input("Identificadores selecionados ou adicionais, separados por vírgula", `flags.${ID}.lists`, this.flags.lists?.join(", "))}
      </fieldset>
      <label id="la-description-${this.id}">Descrição da magia</label>
      <div class="la-actions">${button("Negrito", "format", { id: "bold" })}${button("Itálico", "format", { id: "italic" })}${button("Lista", "format", { id: "list" })}</div>
      <div class="la-editor" role="textbox" aria-labelledby="la-description-${this.id}" aria-multiline="true" contenteditable="true">${cleanText(system.description.value)}</div>
      ${input("Resolução manual, se necessária", `flags.${ID}.manual`, this.flags.manual, { type: "textarea", placeholder: "Descreva o gatilho ou a decisão que depende da mesa." })}`;
  }

  casting() {
    const system = this.item.system;
    const cfg = CONFIG.DND5E;
    const number = { type: "number", min: 0 };
    return `<div class="la-grid">
      ${input("Tempo de conjuração", "system.activation.type", system.activation.type, { choices: choices(cfg.activityActivationTypes) })}
      ${input("Quantidade de tempo", "system.activation.value", system.activation.value, number)}
      ${input("Gatilho ou condição", "system.activation.condition", system.activation.condition)}
      ${input("Duração", "system.duration.units", system.duration.units, { choices: choices(cfg.timePeriods) })}
      ${input("Quantidade da duração", "system.duration.value", system.duration.value)}
      ${input("Condição de duração especial", "system.duration.special", system.duration.special)}
      ${input("Alcance", "system.range.units", system.range.units, { choices: choices({ ...cfg.rangeTypes, ...cfg.distanceUnits }) })}
      ${system.range.units in cfg.movementUnits ? input("Distância", "system.range.value", system.range.value) : ""}
      ${input("Alcance especial", "system.range.special", system.range.special)}
      ${input("Tipo de alvo", "system.target.affects.type", system.target.affects.type, { choices: choices(cfg.individualTargetTypes, {"": "—"}) })}
      ${input("Quantidade de alvos", "system.target.affects.count", system.target.affects.count)}
      ${input("Alvos especiais", "system.target.affects.special", system.target.affects.special)}
      ${input("Escolher alvos na área", "system.target.affects.choice", system.target.affects.choice, { type: "checkbox" })}
      ${input("Formato de área", "system.target.template.type", system.target.template.type, { choices: choices(cfg.areaTargetTypes, {"": "Sem área"}) })}
      ${system.target.template.type ? [
        input("Tamanho", "system.target.template.size", system.target.template.size),
        input("Largura", "system.target.template.width", system.target.template.width),
        input("Altura", "system.target.template.height", system.target.template.height),
        input("Quantidade de áreas", "system.target.template.count", system.target.template.count),
        input("Unidade", "system.target.template.units", system.target.template.units, { choices: choices(cfg.distanceUnits) }),
        input("Áreas contíguas", "system.target.template.contiguous", system.target.template.contiguous, { type: "checkbox" }),
        input("Área estacionária", "system.target.template.stationary", system.target.template.stationary, { type: "checkbox" })
      ].join("") : ""}
      </div><fieldset><legend>Componentes e propriedades</legend><div class="la-grid">${Object.entries(COMPONENTS).map(([key, label]) => input(label, `property.${key}`, system.properties.has(key), { type: "checkbox" })).join("")}
      ${system.properties.has("material") ? [
        input("Descrição dos materiais", "system.materials.value", system.materials.value),
        input("Custo em po", "system.materials.cost", system.materials.cost, { ...number, step: ".01" }),
        input("Material consumido", "system.materials.consumed", system.materials.consumed, { type: "checkbox" }),
        input("Quantidade disponível", "system.materials.supply", system.materials.supply)
      ].join("") : ""}</div></fieldset>`;
  }

  activities() {
    return `<div class="la-actions">${button("Adicionar atividade", "addActivity")}${button("Adicionar efeito", "addEffect")}</div>
      <p class="la-muted">Configure cada atividade no editor nativo. Para cura e PV temporários em parcelas separadas, adicione uma atividade de cura por parcela. Vincule efeitos na atividade que os aplica.</p>
      ${this.item.system.activities.map(a => `<article class="la-card"><h3>${escape(a.name || activityChoices()[a.type])}</h3>
        <div class="la-actions">${button("Editar", "editActivity", { id: a.id })}${button("Duplicar", "cloneActivity", { id: a.id })}${button("Remover", "removeActivity", { id: a.id })}</div></article>`).join("")}
      ${this.item.effects.map(effect => `<article class="la-card"><h3>${escape(effect.name)}</h3>
        <div class="la-actions">${button("Editar efeito", "editEffect", { id: effect.id })}${button("Remover efeito", "removeEffect", { id: effect.id })}</div></article>`).join("")}`;
  }

  async content() {
    const system = this.item.system;
    let section;
    if (this.tab === "identity") section = this.identity();
    if (this.tab === "casting") section = this.casting();
    if (this.tab === "activity") section = this.activities();
    if (this.tab === "drafts") section = Object.entries(draftsFor(this.actor)).sort(([,a],[,b]) => b.updated - a.updated)
      .map(([id, draft]) => `<article class="la-card"><h3>${escape(draft.source.name || "Rascunho sem nome")}</h3><div class="la-actions">${button("Abrir", "load", { id })}${button("Excluir", "deleteDraft", { id })}</div></article>`).join("") || "<p>Nenhum rascunho salvo.</p>";
    if (this.tab === "preview") {
      const labels = this.item.labels;
      section = `<article class="la-card la-preview"><img src="${escape(this.item.img)}" alt=""><h2>${escape(this.item.name || "Magia sem nome")}</h2>
        <p><em>${escape([labels.school, labels.level, ...(this.flags.lists ?? []).map(value =>
          dnd5e.registry.spellLists.options.find(o => o.value === value)?.label ?? value)].filter(Boolean).join(" · "))}</em></p>
        ${[["Tempo de conjuração", labels.activation], ["Alcance", labels.range], ["Componentes", labels.components?.full], ["Duração", labels.concentrationDuration ?? labels.duration]].map(([label, value]) => `<p><strong>${label}</strong> ${escape(value?.label ?? value?.simple ?? value ?? "—")}</p>`).join("")}
        ${cleanText(system.description.value)}${this.flags.manual ? `<p><strong>Resolução manual</strong> ${escape(this.flags.manual)}</p>` : ""}</article>
        <details open><summary>Referência de dano do PDF</summary><p>Magias com condições ou controle devem causar menos dano. A tabela é uma referência para o mestre.</p>
        <table><thead><tr><th>Círculo</th><th>Um alvo</th><th>Vários alvos</th></tr></thead><tbody>${BALANCE.map(([one, many], i) => `<tr ${i === system.level ? 'aria-current="true"' : ""}><th>${i || "Truque"}</th><td>${one}</td><td>${many}</td></tr>`).join("")}</tbody></table></details>`;
    }
    return `${tabs(SECTIONS, this.tab)}<main class="la-content">${section ?? ""}</main>
      <footer class="la-actions">${button("Novo", "new")}${button("Copiar magia", "model")}${button("Salvar rascunho", "save")}
      ${this.onSubmit ? button(this.submitLabel, "submit") : game.user.isGM ? button("Gerar magia nativa", "create") : ""}</footer>
      ${this.tab === "drafts" || this.tab === "identity" ? `<details><summary>Iniciar por um modelo</summary><div class="la-actions">${Object.entries(SPELL_TEMPLATES).map(([key, label]) => button(label, "template", { id: key })).join("")}</div></details>` : ""}`;
  }
}

function activityChoices() {
  return Object.fromEntries(Object.entries(CONFIG.DND5E.activityTypes).filter(([, cfg]) => cfg.configurable !== false)
    .map(([type, cfg]) => [type, game.i18n.localize(cfg.documentClass.metadata.title ?? type)]));
}

export async function createSpell(source, { ownership, id, addToLists = false } = {}) {
  const data = validateSpell(source);
  if (id && game.items.has(id)) return game.items.get(id);
  if (id) data._id = id;
  if (ownership) data.ownership = ownership;
  const manual = data.flags?.[ID]?.manual;
  if (manual) data.system.description.value += `<p><strong>Resolução manual</strong> ${escape(manual)}</p>`;
  const item = await Item.implementation.create(data, { keepId: Boolean(id) });
  if (addToLists) await addSpellToLists(item);
  return item;
}

export async function addSpellToLists(item) {
  let journal = game.journal.find(j => j.getFlag(ID, "campaignLists"));
  journal ??= await JournalEntry.implementation.create({
    name: "Listas de Magias do Laboratório Arcano", ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    flags: { [ID]: { campaignLists: true } }
  });
  for (const selected of item.getFlag(ID, "lists") ?? []) {
    const opt = dnd5e.registry.spellLists.options.find(o => o.value === selected);
    if (!opt || !["class", "subclass"].includes(opt.type)) continue;
    const [, identifier] = selected.split(":");
    let page = journal.pages.find(p => p.type === "spells" && p.system.type === opt.type && p.system.identifier === identifier);
    if (!page) [page] = await journal.createEmbeddedDocuments("JournalEntryPage", [
      { name: opt.label, type: "spells", system: { type: opt.type, identifier, spells: [item.uuid] } }
    ]);
    else await page.update({ "system.spells": [...new Set([...page.system.spells, item.uuid])] });
    await dnd5e.registry.spellLists.register(page.uuid);
  }
}
