export const ID = "laboratorio-arcano";
export const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
export const clone = value => foundry.utils.deepClone(value);
export const uid = () => foundry.utils.randomID();
export const errorText = error => error instanceof Error ? error.message : String(error);

export function button(label, action, { id, icon, disabled = false } = {}) {
  return `<button type="button" data-do="${escape(action)}" ${id ? `data-id="${escape(id)}"` : ""} ${disabled ? "disabled" : ""}>${icon ? `<i class="${escape(icon)}" aria-hidden="true"></i>` : ""}${escape(label)}</button>`;
}

export function input(label, path, value, { type = "text", min, max, step, choices, placeholder } = {}) {
  const attr = `data-field="${escape(path)}"`;
  let control;
  if (choices) {
    control = `<select ${attr}>${Object.entries(choices).map(([key, name]) =>
      `<option value="${escape(key)}" ${String(value ?? "") === key ? "selected" : ""}>${escape(name)}</option>`).join("")}</select>`;
  } else if (type === "textarea") {
    control = `<textarea ${attr} rows="4">${escape(value)}</textarea>`;
  } else {
    control = `<input ${attr} type="${escape(type)}" value="${escape(value)}" ${type === "checkbox" && value ? "checked" : ""} ${min === undefined ? "" : `min="${min}"`} ${max === undefined ? "" : `max="${max}"`} ${step === undefined ? "" : `step="${step}"`} placeholder="${escape(placeholder)}">`;
  }
  return `<label class="la-field ${type === "checkbox" ? "la-check" : ""}"><span>${escape(label)}</span>${control}</label>`;
}

export function choices(config, extra = {}) {
  return { ...extra, ...Object.fromEntries(Object.entries(config ?? {}).map(([key, entry]) =>
    [key, game.i18n.localize(typeof entry === "string" ? entry : entry.label ?? key)])) };
}

export function readControl(control) {
  if (control.type === "checkbox") return control.checked;
  if (control.type === "number") return control.value === "" ? null : control.valueAsNumber;
  if (control.multiple) return Array.from(control.selectedOptions, option => option.value);
  return control.value;
}

export function tabs(items, current) {
  return `<nav class="la-tabs" aria-label="Seções">${Object.entries(items).map(([key, label]) =>
    `<button type="button" data-do="tab" data-id="${escape(key)}" aria-pressed="${key === current}">${escape(label)}</button>`).join("")}</nav>`;
}

export async function ask(title, content, read) {
  return foundry.applications.api.DialogV2.wait({
    window: { title }, content, rejectClose: false,
    buttons: [
      { action: "ok", label: "Confirmar", default: true, callback: (_event, button) => read?.(button.form) ?? true },
      { action: "cancel", label: "Cancelar", callback: () => null }
    ]
  });
}

export class ArcaneWindow extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["laboratorio-arcano"], window: { resizable: true, icon: "fa-solid fa-flask" },
    position: { width: 800, height: 730 }
  };

  static PARTS = { body: { template: `modules/${ID}/templates/window.hbs`, scrollable: [".la-content"] } };

  constructor(options = {}) {
    super(options);
    this.actor = options.actor;
    this.busy = false;
  }

  async _prepareContext() {
    return { content: await this.content() };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const element = this.element.querySelector(".la-body");
    element.inert = this.busy;
    element.addEventListener("mousedown", event => {
      if (event.target.closest("[data-do=format]")) event.preventDefault();
    });
    element.addEventListener("click", async event => {
      const control = event.target.closest("[data-do]");
      if (!control || this.busy || control.closest(".la-isolated")) return;
      event.preventDefault();
      if (control.dataset.do === "format") {
        await this.perform("format", control.dataset.id, control);
        return;
      }
      this.busy = true;
      element.inert = true;
      try {
        await this.perform(control.dataset.do, control.dataset.id, control);
      } catch (error) {
        ui.notifications.error(errorText(error));
        console.error(ID, error);
      } finally {
        this.busy = false;
        const current = this.element?.querySelector(".la-body");
        if (current) current.inert = false;
      }
    });
    element.addEventListener("change", async event => {
      try {
        await this.changed?.(event.target);
      } catch (error) {
        ui.notifications.warn(errorText(error));
      }
    });
  }
}
