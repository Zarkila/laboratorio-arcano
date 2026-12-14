import { ID, escape } from "./ui.mjs";

const GM_TASKS = {
  favor: "Atenção Indesejada", echo: "Eco Instável", escape: "Fuga Experimental", archive: "Consulta à Arquivista"
};
const OPEN = ["completed", "rejected"];

// Tudo o que hoje espera uma decisão do mestre, com chave estável para detectar o que surgiu numa ação.
export function approvals(state) {
  const items = new Map();
  for (const project of Object.values(state.projects ?? {})) {
    const name = project.source?.name ?? "Projeto";
    if (project.status === "submitted") items.set(`project:${project.id}:submitted`, { tab: "projects", label: `Proposta aguardando revisão · ${name}` });
    if (project.status === "finalReview") items.set(`project:${project.id}:final:${project.revision ?? 0}`, { tab: "projects", label: `Ajuste final aguardando revisão · ${name}` });
    if (project.special && project.prototype && !project.tested && !OPEN.includes(project.status)) {
      items.set(`project:${project.id}:supervised`, { tab: "projects", label: `Teste supervisionado do protótipo · ${name}` });
    }
  }
  for (const task of Object.values(state.tasks ?? {})) {
    if (!GM_TASKS[task.type]) continue;
    const key = task.type === "echo" && task.triggered ? `task:${task.id}:triggered` : `task:${task.id}`;
    items.set(key, { tab: "tasks", label: `${GM_TASKS[task.type]} · ${task.title}` });
  }
  for (const [id, order] of Object.entries(state.orders ?? {})) {
    if (order.status === "awaiting") {
      const kind = { rehearsal: "Pergaminhos de ensaio", teach: "Ensino a aliado", commission: "Encomenda de pergaminho" }[order.kind] ?? "Encomenda";
      items.set(`order:${id}:awaiting`, { tab: "orders", label: `${kind} aguardando o mestre · ${order.name}` });
    }
    if (order.status === "ready") items.set(`order:${id}:ready`, { tab: "orders", label: `Transcrição pronta para entrega · ${order.name}` });
  }
  return items;
}

export function pendingCount(state) {
  return approvals(state).size;
}

export async function notifyGM(actor, user, items) {
  const gms = game.users.filter(entry => entry.isGM).map(entry => entry.id);
  const tab = items[0]?.tab ?? "site";
  const list = items.map(item => `<li>${escape(item.label)}</li>`).join("");
  await ChatMessage.implementation.create({
    speaker: { alias: "Laboratório Arcano" },
    whisper: gms,
    content: `<section class="la-notice">
      <h3><i class="fa-solid fa-bell" aria-hidden="true"></i> Aprovação do mestre</h3>
      <p><strong>${escape(actor.name)}</strong> · enviado por ${escape(user.name)}</p>
      <ul>${list}</ul>
      <button type="button" data-la-open="${escape(actor.id)}" data-la-tab="${escape(tab)}"><i class="fa-solid fa-flask" aria-hidden="true"></i> Abrir no laboratório</button>
    </section>`,
    flags: { [ID]: { notice: { actorId: actor.id, tab, labels: items.map(item => item.label) } } }
  });
}

export function registerNotices(open) {
  Hooks.on("createChatMessage", message => {
    const notice = message.getFlag(ID, "notice");
    if (!notice || !game.user.isGM || !message.author?.isGM || !Array.isArray(notice.labels)) return;
    const actor = game.actors.get(notice.actorId);
    ui.notifications.warn(`Laboratório Arcano · ${actor?.name ?? "Personagem"} precisa do mestre: ${notice.labels.join("; ")}`, { permanent: true });
    foundry.audio.AudioHelper.play({ src: CONFIG.sounds.notification, volume: 0.8, autoplay: true, loop: false }, false);
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!message.getFlag(ID, "notice") || !message.author?.isGM) return;
    html.classList.add("la-notice-message");
    html.querySelector("[data-la-open]")?.addEventListener("click", event => {
      const { laOpen, laTab } = event.currentTarget.dataset;
      const actor = game.actors.get(laOpen);
      if (actor) open(actor, laTab);
    });
  });
}
