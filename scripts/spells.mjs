import { ArcaneWindow, ID, ask, button, choices, clone, escape, input, readControl, tabs, uid } from "./ui.mjs";
import { BALANCE } from "./rules.mjs";

const COMPONENTS = { vocal: "Verbal", somatic: "Somático", material: "Material", ritual: "Ritual", concentration: "Concentração" };
const SECTIONS = { identity: "Identidade", casting: "Conjuração e alvos", activity: "Atividades e efeitos", preview: "Prévia", drafts: "Rascunhos" };
const SPELL_TEMPLATES = { attack: "Ataque", save: "Salvaguarda", area: "Dano em área", heal: "Cura", condition: "Condição", utility: "Utilidade" };

const CUSTOM = "__custom";

function preset(label, path, value, options, { number = false } = {}) {
  const current = String(value ?? "");
  const custom = !Object.hasOwn(options, current);
  return '<div class="la-preset" data-preset="' + escape(path) + '">'
    + input(label, "", custom ? CUSTOM : current, { choices: { ...options, [CUSTOM]: "Personalizar…" } })
    + '<div data-custom ' + (custom ? "" : "hidden") + '>'
    + input(label + " personalizado", path, custom ? current : "", number ? { type: "number", min: 0 } : {})
    + '</div></div>';
}

const counts = { "": "Sem quantidade definida", 1: "1", 2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 10: "10" };
const distances = Object.fromEntries([5, 10, 15, 20, 30, 60, 90, 120, 150, 300].map(value => [value, String(value)]));

function knownChoice(label, path, value, options) {
  return input(label, path, value, {
    choices: Object.hasOwn(options, value) ? options : { ...options, [value]: value || "—" }
  });
}

function listKey(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");
}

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
    const listSearch = this.element.querySelector("[data-list-search]");
    listSearch?.addEventListener("input", () => {
      const query = listKey(listSearch.value.trim());
      let matches = 0;
      for (const group of this.element.querySelectorAll("[data-list-group]")) {
        let groupMatches = 0;
        for (const option of group.querySelectorAll(".la-list-option")) {
          option.hidden = !listKey(option.textContent.trim()).includes(query);
          if (!option.hidden) groupMatches++;
        }
        group.hidden = groupMatches === 0;
        matches += groupMatches;
      }
      this.element.querySelector("[data-list-empty]").hidden = matches > 0;
    });
    const editor = this.element.querySelector(".la-editor");
    editor?.addEventListener("paste", event => {
      event.preventDefault();
      const html = event.clipboardData.getData("text/html");
      document.execCommand(html ? "insertHTML" : "insertText", false, html ? cleanText(html) : event.clipboardData.getData("text/plain"));
    });
    editor?.addEventListener("drop", event => event.preventDefault());
  }

  async changed(control) {
    const presetGroup = control.closest("[data-preset]");
    if (presetGroup && control.tagName === "SELECT") {
      const custom = presetGroup.querySelector("[data-custom]");
      const field = custom.querySelector("input");
      const isCustom = control.value === CUSTOM;
      custom.hidden = !isCustom;
      if (isCustom) field.focus();
      const value = isCustom ? readControl(field) : field.type === "number"
        ? (control.value === "" ? null : Number(control.value)) : control.value;
      this.item.updateSource({ [presetGroup.dataset.preset]: value });
      return;
    }

    if (control.matches("[data-list-option], [data-list-extra]")) {
      const options = Array.from(this.element.querySelectorAll("[data-list-option]"));
      const extra = this.element.querySelector("[data-list-extra]");
      const additional = [...new Set(extra.value.split(",").map(value => value.trim()).filter(Boolean))];
      const known = new Set(options.map(option => option.value));
      for (const option of options) {
        if (additional.includes(option.value)) option.checked = true;
      }
      const unknown = additional.filter(value => !known.has(value));
      const selected = options.filter(option => option.checked);
      this.item.updateSource({ [`flags.${ID}.lists`]: [...selected.map(option => option.value), ...unknown] });
      extra.value = unknown.join(", ");
      this.element.querySelector("[data-list-count]").textContent = `${selected.length + unknown.length} selecionada(s)`;
      return;
    }
    const path = control.dataset.field;
    if (!path) return;
    const value = readControl(control);
    if (path === "system.target.template.type") {
      this.item.updateSource({
        [path]: value === CUSTOM ? "" : value,
        [`flags.${ID}.customArea`]: value === CUSTOM ? this.flags.customArea ?? "" : null
      });
      await this.render();
      if (value === CUSTOM) this.element.querySelector("[data-area-description] input").focus();
      return;
    }
    if (path.startsWith("property.")) {
      const props = new Set(this.item.system.properties);
      const key = path.slice(9);
      if (value) props.add(key);
      else props.delete(key);
      this.item.updateSource({ "system.properties": Array.from(props) });
    } else {
      this.item.updateSource({ [path]: value });
    }
    if (["property.material", "system.activation.type", "system.duration.units", "system.range.units"].includes(path)) {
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
        source.flags[ID] = { ...source.flags[ID], lists: spellLists(original), manual: source.flags[ID]?.manual ?? "" };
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
    const selected = new Set(this.flags.lists ?? []);
    const known = new Set(listNames.map(option => option.value));
    const extra = [...selected].filter(value => !known.has(value));
    const groups = [["class", "Classes"], ["subclass", "Subclasses"]].map(([type, label]) => {
      const options = listNames.filter(option => option.type === type)
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
      if (!options.length) return "";
      return `<div data-list-group><h4>${label}</h4><div class="la-list-grid">
        ${options.map(option => `<label class="la-list-option">
          <input type="checkbox" data-list-option value="${escape(option.value)}" ${selected.has(option.value) ? "checked" : ""}>
          <span>${escape(option.label)}</span>
        </label>`).join("")}</div></div>`;
    }).join("");
    return `<div class="la-grid">
      ${input("Nome", "name", this.item.name)}
      ${input("Ícone", "img", this.item.img)}${button("Escolher imagem", "icon")}
      ${input("Círculo", "system.level", system.level, { type: "number", min: 0, max: 9 })}
      ${input("Escola", "system.school", system.school, { choices: choices(CONFIG.DND5E.spellSchools) })}
      ${input("Método de conjuração", "system.method", system.method, { choices: choices(CONFIG.DND5E.spellcasting, { "": "Padrão da ficha" }) })}
      ${input("Atributo de conjuração", "system.ability", system.ability, { choices: choices(CONFIG.DND5E.abilities, { "": "Padrão da ficha" }) })}
      </div>
      <fieldset class="la-spell-lists"><legend>Listas de magias</legend>
        <div class="la-list-tools">
          <label class="la-field"><span>Buscar classe ou subclasse</span><input type="search" data-list-search></label>
          <output data-list-count aria-live="polite">${selected.size} selecionada(s)</output>
        </div>
        ${groups}
        <p data-list-empty ${listNames.length ? "hidden" : ""}>Nenhuma lista encontrada.</p>
        <details ${extra.length ? "open" : ""}><summary>Adicionar identificadores de outras listas</summary>
          <label class="la-field"><span>Identificadores separados por vírgula</span>
            <input type="text" data-list-extra value="${escape(extra.join(", "))}" placeholder="class:nome-da-classe">
          </label>
        </details>
      </fieldset>
      <label id="la-description-${this.id}">Descrição da magia</label>
      <div class="la-actions">${button("Negrito", "format", { id: "bold" })}${button("Itálico", "format", { id: "italic" })}${button("Lista", "format", { id: "list" })}</div>
      <div class="la-editor" role="textbox" aria-labelledby="la-description-${this.id}" aria-multiline="true" contenteditable="true">${cleanText(system.description.value)}</div>
      ${input("Resolução manual, se necessária", `flags.${ID}.manual`, this.flags.manual, { type: "textarea", placeholder: "Descreva o gatilho ou a decisão que depende da mesa." })}`;
  }

  casting() {
    // The prepared item resolves formulas and clears inactive fields. Edit the stored values.
    const { activation, duration, range, target } = this.item.toObject().system;
    const properties = this.item.system.properties;
    const cfg = CONFIG.DND5E;
    const { affects, template } = target;
    const number = { type: "number", min: 0 };
    const distance = { "": "Sem medida definida", ...distances };
    const condition = (label, path, value, empty, examples) => preset(label, path, value, {
      "": empty, ...Object.fromEntries(examples.map(example => [example, example]))
    });
    const customArea = this.flags.customArea;
    const activationType = { ...choices(cfg.activityActivationTypes), special: "Tempo personalizado" };
    const durationUnits = { ...choices(cfg.timePeriods), spec: "Duração personalizada" };
    const rangeUnits = { ...choices(cfg.distanceUnits), spec: "Alcance personalizado" };
    return `<fieldset><legend>Conjuração</legend><div class="la-grid">
      ${knownChoice("Tempo de conjuração", "system.activation.type", activation.type, activationType)}
      ${cfg.activityActivationTypes[activation.type]?.scalar ? preset("Quantidade de tempo", "system.activation.value", activation.value,
        { "": "Padrão do sistema", 1: "1", 5: "5", 10: "10", 30: "30", 60: "60" }, { number: true }) : ""}
      ${condition(activation.type === "special" ? "Tempo ou condição personalizada" : "Gatilho ou condição",
        "system.activation.condition", activation.condition, "Sem gatilho", [
          "Quando você sofre dano", "Quando uma criatura que você vê conjura uma magia",
          "Quando uma criatura entra no alcance", "Quando uma criatura que você vê faz um ataque"
        ])}
      </div></fieldset>
      <fieldset><legend>Duração</legend><div class="la-grid">
      ${knownChoice("Duração", "system.duration.units", duration.units, durationUnits)}
      ${Object.hasOwn(cfg.scalarTimePeriods, duration.units) ? preset("Quantidade da duração", "system.duration.value", duration.value,
        { "": "Sem quantidade definida", 1: "1", 8: "8", 10: "10", 24: "24", 30: "30", 60: "60" }) : ""}
      ${duration.units === "spec" || duration.special ? condition("Condição de duração", "system.duration.special", duration.special,
        "Sem condição", ["Até o fim do seu próximo turno", "Até o início do seu próximo turno", "Até ser dissipada ou acionada"]) : ""}
      </div></fieldset>
      <fieldset><legend>Alcance e alvos</legend><div class="la-grid">
      ${knownChoice("Alcance", "system.range.units", range.units, rangeUnits)}
      ${Object.hasOwn(cfg.movementUnits, range.units) ? preset("Distância", "system.range.value", range.value, distance) : ""}
      ${range.units === "spec" || range.special ? condition("Detalhes do alcance", "system.range.special", range.special, "Sem detalhes",
        ["Até onde você puder ver", "No mesmo plano de existência", "A partir de um ponto que você escolher"]) : ""}
      ${knownChoice("Tipo de alvo", "system.target.affects.type", affects.type,
        { "": "Sem alvo definido", ...choices(cfg.individualTargetTypes), any: "Qualquer tipo ou alvo personalizado" })}
      ${preset("Quantidade de alvos", "system.target.affects.count", affects.count, counts)}
      ${condition("Detalhes dos alvos", "system.target.affects.special", affects.special, "Sem restrição adicional",
        ["Uma criatura que você possa ver", "Criaturas à sua escolha", "Somente criaturas voluntárias", "Um objeto que não esteja sendo vestido nem carregado"])}
      </div></fieldset>
      <fieldset><legend>Área de efeito</legend><div class="la-grid">
      ${knownChoice("Formato de área", "system.target.template.type", customArea == null ? template.type : CUSTOM,
        { "": "Sem área", ...choices(cfg.areaTargetTypes), [CUSTOM]: "Área personalizada" })}
      ${customArea != null ? `<div data-area-description>${input("Descrição da área personalizada", `flags.${ID}.customArea`, customArea)}
        <p class="la-muted">A mesa aplica essa área manualmente.</p></div>` : ""}
      ${template.type ? [
        preset("Tamanho", "system.target.template.size", template.size, distance),
        preset("Largura", "system.target.template.width", template.width, distance),
        preset("Altura", "system.target.template.height", template.height, distance),
        preset("Quantidade de áreas", "system.target.template.count", template.count, counts),
        knownChoice("Unidade da área", "system.target.template.units", template.units, choices(cfg.movementUnits)),
        input("Escolher alvos na área", "system.target.affects.choice", affects.choice, { type: "checkbox" }),
        input("Áreas contíguas", "system.target.template.contiguous", template.contiguous, { type: "checkbox" }),
        input("Área estacionária", "system.target.template.stationary", template.stationary, { type: "checkbox" })
      ].join("") : ""}
      </div></fieldset>
      <fieldset><legend>Componentes e propriedades</legend><div class="la-grid">
      ${Object.entries(COMPONENTS).map(([key, label]) => input(label, `property.${key}`, properties.has(key), { type: "checkbox" })).join("")}
      ${properties.has("material") ? [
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
      const { activation, duration, range, target } = system;
      const details = [
        ["Gatilho ou condição", activation.condition], ["Condição de duração", duration.special],
        ["Detalhes do alcance", range.special], ["Detalhes dos alvos", target.affects.special],
        ["Área personalizada · resolução manual", this.flags.customArea]
      ].filter(([, value]) => value);
      section = `<article class="la-card la-preview"><img src="${escape(this.item.img)}" alt=""><h2>${escape(this.item.name || "Magia sem nome")}</h2>
        <p><em>${escape([labels.school, labels.level, ...(this.flags.lists ?? []).map(value =>
          dnd5e.registry.spellLists.options.find(o => o.value === value)?.label ?? value)].filter(Boolean).join(" · "))}</em></p>
        ${[["Tempo de conjuração", labels.activation], ["Alcance", labels.range], ["Componentes", labels.components?.full], ["Duração", labels.concentrationDuration ?? labels.duration]].map(([label, value]) => `<p><strong>${label}</strong> ${escape(value?.label ?? value?.simple ?? value ?? "—")}</p>`).join("")}
        ${details.map(([label, value]) => `<p><strong>${escape(label)}</strong> ${escape(value)}</p>`).join("")}
        ${cleanText(system.description.value)}${this.flags.manual ? `<p><strong>Resolução manual</strong> ${escape(this.flags.manual)}</p>` : ""}</article>
        <details open><summary>Referência de dano do PDF</summary><p>Magias com condições ou controle devem causar menos dano. A tabela é uma referência para o mestre.</p>
        <table><thead><tr><th>Círculo</th><th>Um alvo</th><th>Vários alvos</th></tr></thead><tbody>${BALANCE.map(([one, many], i) => `<tr ${i === system.level ? 'aria-current="true"' : ""}><th>${i || "Truque"}</th><td>${one}</td><td>${many}</td></tr>`).join("")}</tbody></table></details>`;
    }
    const templates = `<details><summary>Iniciar por um modelo</summary><div class="la-actions">${Object.entries(SPELL_TEMPLATES)
      .map(([key, label]) => button(label, "template", { id: key })).join("")}</div></details>`;
    return `${tabs(SECTIONS, this.tab)}<main class="la-content" aria-label="${SECTIONS[this.tab]}">
      ${this.tab === "identity" || this.tab === "drafts" ? templates : ""}${section ?? ""}</main>
      <footer class="la-actions la-footer">${button("Novo", "new")}${button("Copiar magia", "model")}${button("Salvar rascunho", "save")}
      ${this.onSubmit ? button(this.submitLabel, "submit") : game.user.isGM ? button("Gerar magia nativa", "create") : ""}</footer>`;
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
  const { manual, customArea } = data.flags?.[ID] ?? {};
  if (customArea) data.system.description.value += `<p><strong>Área personalizada · resolução manual</strong> ${escape(customArea)}</p>`;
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
