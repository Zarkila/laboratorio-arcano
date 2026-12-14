import { ID, button, errorText, escape, input, uid } from "./ui.mjs";

export const ROLL_QUERY = "laboratorio-arcano.roll";
export const AUTO_SETTING = "interactiveRolls";

export function registerRoller() {
  game.settings.register(ID, AUTO_SETTING, {
    name: "Janela de rolagem interativa",
    hint: "Abre uma janela para ajustar bônus, vantagem e rerrolagens antes de confirmar as rolagens do laboratório.",
    scope: "client", config: true, type: Boolean, default: true
  });
  CONFIG.queries[ROLL_QUERY] = async (spec, context = {}) => {
    try {
      if (!context?.user?.isGM) return { error: "forbidden" };
      return await promptRoll(spec);
    } catch (error) {
      return { error: errorText(error) };
    }
  };
}

function getActor(spec) {
  const actor = game.actors.get(spec.actorId);
  if (!actor) throw new Error("Ator da rolagem não encontrado.");
  return actor;
}

function formulaRoll(spec, actor) {
  const bonus = spec.bonus?.trim();
  return new Roll(spec.formula + (bonus ? ` + ${bonus}` : ""), actor.getRollData());
}

function modeDie(roll) {
  return roll.terms.find(term =>
    term instanceof foundry.dice.terms.Die && term.faces === 20 && term.number === 1 && !term.modifiers.length
  );
}

async function rollBase(spec, actor, { advantage, disadvantage }) {
  const { kind, skill, ability, bonus, target } = spec;
  let roll;
  let mode;
  if (kind === "formula") {
    roll = formulaRoll(spec, actor);
    const die = modeDie(roll);
    if (die && !!advantage !== !!disadvantage) {
      die.number = 2;
      die.modifiers.push(advantage ? "kh" : "kl");
      roll.resetFormula();
      mode = advantage ? "Vantagem" : "Desvantagem";
    } else if (die && advantage && disadvantage) {
      mode = "Vantagem e desvantagem se anulam";
    }
    await roll.evaluate();
  } else {
    const config = { ability, target };
    if (advantage) config.advantage = true;
    if (disadvantage) config.disadvantage = true;
    const dialog = { configure: false };
    const message = { create: false };
    if (kind === "skill") {
      [roll] = (await actor.rollSkill({ ...config, skill, bonus }, dialog, message)) ?? [];
    } else {
      // Saving throws in dnd5e 6.1.2 read additional formula parts, not config.bonus.
      if (bonus?.trim()) config.rolls = [{ parts: [bonus.trim()] }];
      [roll] = (await actor.rollSavingThrow(config, dialog, message)) ?? [];
    }
    if (roll?.hasAdvantage) mode = "Vantagem";
    else if (roll?.hasDisadvantage) mode = "Desvantagem";
    else if (advantage && disadvantage) mode = "Vantagem e desvantagem se anulam";
  }
  if (!Number.isFinite(roll?.total)) throw new Error("Não foi possível concluir a rolagem.");
  return { roll, mode };
}

function baseDie(spec, roll) {
  if (spec.kind !== "formula") return roll.d20;
  return roll.dice.find(die => die instanceof foundry.dice.terms.Die);
}

const isKept = result => result.active && !result.discarded;
const signed = value => value >= 0 ? `+${value}` : String(value);
const extraLabel = ({ label, roll }) => label || (roll?.total < 0 ? "Ônus" : "Bônus");

function keptResult(spec, roll, extras) {
  return {
    total: roll.total + extras.reduce((sum, extra) => sum + extra.roll.total, 0),
    natural: baseDie(spec, roll)?.results.find(isKept)?.result ?? null
  };
}

async function confirm(spec, actor, attempts, active, extras) {
  const { roll, mode } = attempts[active];
  const notes = mode ? [mode] : [];
  for (const extra of extras) {
    notes.push(`${extra.roll.total < 0 ? "Ônus" : "Bônus"}: ${extra.label ? `${extra.label} ` : ""}(${extra.roll.formula} = ${extra.roll.total})`);
  }
  const rerolls = attempts.length - 1;
  if (rerolls) {
    attempts.forEach(({ roll }, index) => {
      if (index === active) return;
      const label = index ? `Rerrolagem ${index}` : "Tentativa 1";
      notes.push(`${label}: ${roll.total} descartado`);
    });
    notes.push(`Escolhida a tentativa ${active + 1}`);
  }
  const data = {
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: [escape(spec.flavor), notes.map(escape).join(" · ")].filter(Boolean).join("<br>"),
    rolls: [roll, ...extras.map(extra => extra.roll)]
  };
  ChatMessage.applyRollMode?.(data, game.settings.get("core", "rollMode"));
  await ChatMessage.create(data);
  return {
    ...keptResult(spec, roll, extras),
    formula: roll.formula + extras.map(extra => ` + (${extra.roll.formula})`).join(""),
    notes, rerolls
  };
}

export async function autoRoll(spec) {
  const actor = getActor(spec);
  const attempt = await rollBase(spec, actor, spec);
  return confirm(spec, actor, [attempt], 0, []);
}

export async function promptRoll(spec) {
  if (game.settings.get(ID, AUTO_SETTING) === false) return autoRoll(spec);
  const actor = getActor(spec);
  return new Promise((resolve, reject) => {
    const application = new RollWindow(spec, actor, resolve, reject);
    application.render({ force: true }).catch(reject);
  });
}

class RollWindow extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ["laboratorio-arcano", "la-roller"],
    window: { icon: "fa-solid fa-dice-d20", resizable: false },
    position: { width: 420, height: "auto" }
  };

  #attempts = [];
  #active = 0;
  #extras = [];
  #draft = { formula: "", label: "" };
  #pending;
  #closing;

  constructor(spec, actor, resolve, reject) {
    super({ id: `la-roller-${uid()}`, window: { title: spec.title } });
    this.spec = spec;
    this.actor = actor;
    this.resolve = resolve;
    this.reject = reject;
    this.mode = { advantage: !!spec.advantage, disadvantage: !!spec.disadvantage };
    this.allowMode = spec.allowMode && (spec.kind !== "formula" || !!modeDie(formulaRoll(spec, actor)));
  }

  async _renderHTML() {
    const { details, cancellable, allowBonus } = this.spec;
    const rolled = this.#attempts.length > 0;
    const body = document.createElement("div");
    body.className = "la-body";
    body.innerHTML = `
      <div class="la-content">
        ${details?.length ? `<ul class="la-roll-list">${details.map(line => `<li>${escape(line)}</li>`).join("")}</ul>` : ""}
        ${!rolled && this.spec.kind === "formula" ? `<p>Fórmula: ${escape(formulaRoll(this.spec, this.actor).formula)}</p>` : ""}
        ${this.allowMode ? this.#renderMode(rolled) : ""}
        ${rolled ? `<ol class="la-roll-list la-attempts">${this.#attempts.map((attempt, index) => this.#renderAttempt(attempt, index)).join("")}</ol>` : ""}
        ${allowBonus ? this.#renderExtras() : ""}
      </div>
      <div class="la-roll-result" aria-live="polite">${rolled ? this.#renderTotal() : ""}</div>
      <footer class="la-actions la-footer">
        ${rolled
          ? button("Rerrolar", "reroll") + button("Confirmar resultado", "confirm")
          : (cancellable ? button("Cancelar", "cancel") : "") + button("Rolar", "roll")}
      </footer>`;
    return body;
  }

  _replaceHTML(body, content) {
    const current = content.querySelector(".la-body");
    if (!current) {
      content.replaceChildren(body);
      return;
    }
    for (const selector of [".la-content", ".la-roll-result", ".la-footer"]) {
      current.querySelector(selector).innerHTML = body.querySelector(selector).innerHTML;
    }
  }

  #renderMode(rolled) {
    const { advantage, disadvantage } = this.mode;
    return `<fieldset class="la-roll-mode">
      <legend>Modo da rolagem</legend>
      <div class="la-inline">
        ${input("Vantagem", "advantage", advantage, { type: "checkbox" })}
        ${input("Desvantagem", "disadvantage", disadvantage, { type: "checkbox" })}
      </div>
      <small data-mode-hint ${advantage && disadvantage ? "" : "hidden"}>Vantagem e desvantagem se anulam</small>
      ${rolled ? '<small class="la-muted">Alterações valem para a próxima rerrolagem.</small>' : ""}
    </fieldset>`;
  }

  #renderAttempt({ roll, mode }, index) {
    const active = index === this.#active;
    const die = baseDie(this.spec, roll);
    const results = this.spec.kind === "formula" ? roll.dice.flatMap(term => term.results) : die?.results ?? [];
    const dice = results.map(result =>
      `<span class="la-die ${isKept(result) ? "la-kept" : ""}" aria-label="${escape(`${result.result}, ${isKept(result) ? "mantido" : "descartado"}`)}">${escape(result.result)}</span>`
    ).join("");
    const breakdown = die?.faces === 20
      ? `Modificador ${signed(roll.total - die.total)}`
      : roll.formula;
    return `<li class="la-roll-row ${active ? "la-active" : ""}">
      <div>
        <strong>Tentativa ${index + 1}${active ? " · Ativa" : ""}</strong>
        ${mode ? `<small class="la-muted">${escape(mode)}</small>` : ""}
        <div class="la-inline">${dice}<span>${escape(breakdown)}</span><strong>Total ${escape(roll.total)}</strong></div>
      </div>
      ${active ? "" : button("Usar esta", "keep", { id: String(index) })}
    </li>`;
  }

  #renderExtras() {
    const rows = this.#extras.map((extra, index) => `<li class="la-roll-row">
      <span>${escape(extraLabel(extra))} · ${escape(extra.roll?.formula ?? extra.formula)}${extra.roll ? ` = ${escape(extra.roll.total)}` : ""}</span>
      <button type="button" data-do="remove" data-id="${index}" aria-label="${escape(`Remover modificador ${index + 1}`)}">✕</button>
    </li>`);
    return `<div class="la-roll-add">
      ${input("Fórmula", "formula", this.#draft.formula, { placeholder: "1d4, -2, +1d6" })}
      ${input("Rótulo (opcional)", "label", this.#draft.label)}
      ${button("Adicionar", "add")}
    </div>
    ${rows.length ? `<ul class="la-roll-list">${rows.join("")}</ul>` : ""}`;
  }

  #renderTotal() {
    const { target, table, kind } = this.spec;
    const { total, natural } = keptResult(this.spec, this.#attempts[this.#active].roll, this.#extras);
    const margin = total - target;
    const label = table?.[total];
    return `<strong>Total ${escape(total)}</strong>
      ${target == null ? "" : `<span>CD ${escape(target)} · ${margin >= 0 ? "Sucesso" : "Falha"} (margem ${escape(signed(margin))})</span>`}
      ${label == null ? "" : `<span>${escape(label)}</span>`}
      ${kind !== "formula" && (natural === 1 || natural === 20) ? `<span class="la-natural">${escape(natural)} natural</span>` : ""}`;
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.element.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    });
    const body = this.element.querySelector(".la-body");
    body.addEventListener("input", ({ target }) => {
      const field = target.dataset.field;
      if (field === "formula" || field === "label") this.#draft[field] = target.value;
      if (field === "advantage" || field === "disadvantage") {
        this.mode[field] = target.checked;
        body.querySelector("[data-mode-hint]").hidden = !(this.mode.advantage && this.mode.disadvantage);
      }
    });
    body.addEventListener("click", event => {
      const control = event.target.closest("[data-do]");
      if (!control || this.#pending || this.#closing) return;
      const { do: action, id } = control.dataset;
      if (action === "confirm" || action === "cancel") {
        void this.close();
        return;
      }
      const controls = body.querySelectorAll(".la-content, .la-footer");
      controls.forEach(section => { section.inert = true; });
      this.#pending = this.#perform(action, Number(id))
        .catch(error => {
          ui.notifications.warn(errorText(error));
          return false;
        })
        .then(changed => { if (changed && !this.#closing) return this.render(); })
        .catch(this.reject)
        .finally(() => {
          controls.forEach(section => { section.inert = false; });
          this.#pending = null;
          if (this.#closing) return;
          const focus = action === "add" ? body.querySelector('[data-field="formula"]') : control;
          (focus?.isConnected ? focus : body.querySelector('[data-do="confirm"], [data-do="roll"]'))?.focus();
        });
    });
  }

  async #evaluateExtra(extra) {
    const roll = await new Roll(extra.formula, this.actor.getRollData()).evaluate();
    if (!Number.isFinite(roll.total)) throw new Error("Fórmula de modificador inválida.");
    return { ...extra, roll };
  }

  async #perform(action, index) {
    switch (action) {
      case "add": {
        const formula = this.#draft.formula.trim();
        if (!formula || !Roll.validate(formula)) {
          ui.notifications.warn("Fórmula de modificador inválida.");
          return false;
        }
        const extra = { formula, label: this.#draft.label.trim() };
        this.#extras.push(this.#attempts.length ? await this.#evaluateExtra(extra) : extra);
        this.#draft = { formula: "", label: "" };
        break;
      }
      case "remove":
        this.#extras.splice(index, 1);
        break;
      case "keep":
        this.#active = index;
        break;
      case "roll":
      case "reroll": {
        const extras = [];
        for (const extra of this.#extras) extras.push(extra.roll ? extra : await this.#evaluateExtra(extra));
        const attempt = await rollBase(this.spec, this.actor, this.mode);
        this.#extras = extras;
        this.#attempts.push(attempt);
        this.#active = this.#attempts.length - 1;
        break;
      }
    }
    return true;
  }

  close(options) {
    this.#closing ??= this.#finish(options);
    return this.#closing;
  }

  async #finish(options) {
    try {
      await this.#pending;
      await super.close(options);
      if (this.#attempts.length) {
        this.resolve(await confirm(this.spec, this.actor, this.#attempts, this.#active, this.#extras));
      } else {
        this.resolve(this.spec.cancellable ? { cancelled: true } : await autoRoll(this.spec));
      }
    } catch (error) {
      this.reject(error);
    }
    return this;
  }
}
