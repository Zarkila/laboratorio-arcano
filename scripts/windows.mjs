import { ArcaneWindow, ID, ask, button, choices, escape, input, readControl, tabs } from "./ui.mjs";
import { readLab, command, labJournal } from "./storage.mjs";
import { SpellCreator, chooseModel } from "./spells.mjs";
import { availableSlots, canCast, eligibleScrolls, swapPlan, swapWindow } from "./lab.mjs";
import { COMPLICATIONS, MODULES, RESEARCH, RULES, SERVANT, TIERS, projectTerms, reversibleUpgrades } from "./rules.mjs";
import { approvals } from "./notices.mjs";
import { orderGuide, projectGuide, taskGuide } from "./guide.mjs";

const sections = { site: "Laboratório", projects: "Pesquisa", grim: "Grimório", orders: "Pergaminhos", tasks: "Pendências", log: "Histórico" };
const statuses = {
  submitted: "Aguardando o mestre", changes: "Alterações solicitadas", rejected: "Rejeitada", approved: "Aprovada",
  active: "Em pesquisa", paused: "Pausada", finalReview: "Ajuste final", finalChanges: "Alterações finais solicitadas",
  ready: "Pronta para concluir", completed: "Concluída", awaiting: "Aguardando o mestre", scheduled: "Entrega programada",
  inProgress: "Em transcrição", delivered: "Entregue"
};
const po = n => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " po";
const rule = value => `<p class="la-rule">${escape(value)}</p>`;
const card = (title, body) => `<article class="la-card"><h3>${escape(title)}</h3>${body}</article>`;
const row = (...items) => `<div class="la-actions">${items.join("")}</div>`;
const menu = (label, key, values, selected = "") => input(label, key, selected, { choices: values });
const opt = (label, key) => input(label, key, false, { type: "checkbox" });
const note = (label = "Observação") => input(label, "note", "", { type: "textarea" });
const first = source => Object.keys(source)[0] ?? "";
const select = (label, key, values) => menu(label, key, values, first(values));

async function form(title, ...fields) {
  return ask(title, fields.join(""), element => Object.fromEntries(
    Array.from(element.querySelectorAll("[data-field]"), field => [field.dataset.field, readControl(field)])
  ));
}

function classChoices() {
  return Object.fromEntries(dnd5e.registry.spellLists.options.filter(o => o.type === "class").map(o => [o.value, o.label]));
}

function allocations(items) {
  return Object.fromEntries(items.map(item => [item.id, item.name]));
}

function stateLabel(status) { return statuses[status] ?? status; }

// Caixa "O que vai acontecer" usada nas confirmações.
function explain(title, lines, extra = "") {
  const items = lines.filter(Boolean);
  return `<section class="la-explain"><h4><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${escape(title)}</h4>
    <ol>${items.map(line => `<li>${escape(line)}</li>`).join("")}</ol>${extra}</section>`;
}

const STATUS_ICON = { ok: "fa-circle-check", used: "fa-circle-minus", blocked: "fa-circle-xmark", wait: "fa-hourglass-half" };
const WAITING = { player: ["fa-user", "Sua vez"], gm: ["fa-crown", "Aguardando o mestre"], rest: ["fa-bed", "Aguardando descanso longo"], none: ["fa-check", "Nada pendente"] };
function guideBox({ now, next, waiting, blockers = [], steps }, isGM) {
  const [icon, label] = WAITING[waiting] ?? WAITING.none;
  const who = waiting === "player" && isGM ? "Vez do jogador" : waiting === "gm" && isGM ? "Sua vez (mestre)" : label;
  const stepper = steps ? `<ol class="la-steps">${steps.filter(step => step.state !== "skipped").map(step =>
    `<li class="la-step-${step.state}"${step.state === "current" ? ' aria-current="step"' : ""}>${escape(step.label)}</li>`).join("")}</ol>` : "";
  return `${stepper}<div class="la-guide la-waiting-${escape(waiting)}">
    <p class="la-who"><i class="fa-solid ${icon}" aria-hidden="true"></i> ${escape(who)}</p>
    <p><strong>Agora:</strong> ${escape(now)}</p><p><strong>Próximo passo:</strong> ${escape(next)}</p>
    ${blockers.length ? `<ul class="la-blockers">${blockers.map(blocker => `<li>${escape(blocker)}</li>`).join("")}</ul>` : ""}</div>`;
}

function checklistItem(label, kind, text) {
  return `<li class="la-check-${kind}"><i class="fa-solid ${STATUS_ICON[kind]}" aria-hidden="true"></i>
    <strong>${escape(label)}</strong> <span>${escape(text)}</span></li>`;
}

export class LabWindow extends ArcaneWindow {
  static DEFAULT_OPTIONS = { window: { title: "Laboratório Arcano", icon: "fa-solid fa-flask" } };
  constructor({ actor, ...options }) {
    super({ actor, ...options });
    this.tab = "site";
  }

  get title() { return `Laboratório Arcano · ${this.actor.name}`; }

  async run(action, data) {
    if (data === null) return;
    await command(this.actor, action, data);
    if (this.rendered) await this.render();
  }

  async perform(action, id) {
    const actor = this.actor;
    const state = readLab(actor);
    const project = state.projects[id];
    if (action === "tab") { this.tab = id; return this.render(); }
    if (action === "creator" || action === "revise" || action === "finalEdit" || action === "adjust") {
      const onSubmit = async source => {
        if (action === "finalEdit" || action === "adjust" && ["finalReview", "finalChanges"].includes(project.status)) {
          await this.run("finalEdit", { projectId: id, source });
        } else if (action === "adjust") {
          await this.review(project, source);
        } else {
          await this.run("submit", { source, projectId: id });
          this.tab = "projects";
          await this.render();
        }
      };
      return new SpellCreator({ actor, onSubmit, source: project?.source, submitLabel: action === "adjust" ? "Revisar ajuste" : "Enviar ao mestre" }).render({ force: true });
    }
    if (action === "standalone") return new SpellCreator({ actor }).render({ force: true });
    if (action === "gm") return new GMWindow().render({ force: true });
    if (action === "existing") {
      const spell = await chooseModel(actor);
      if (spell) await this.run("submit", { originalUuid: spell.uuid });
      return;
    }
    if (action === "review") return this.review(project);
    if (action === "reprice") return this.run("reprice", { projectId: id });
    if (action === "build") return this.build(state, id);
    if (action === "start") {
      const terms = projectTerms({ ...project, school: project.source.system.school, modules: state.modules });
      const cost = Math.max(0, terms.project + terms.catalysts - (project.credit ?? 0));
      const when = state.rest && !state.rest.closed && !state.rest.personal
        ? "O turno deste descanso ainda está aberto: você já pode usar Realizar turno."
        : "O primeiro turno acontece depois do próximo descanso longo, com o botão Realizar turno.";
      const resume = project.status === "paused";
      const confirmed = await ask(resume ? "Retomar pesquisa" : "Iniciar pesquisa", explain("O que vai acontecer", [
        resume ? `Retomar não cobra nada. Os ${project.points} ponto(s) já feitos continuam valendo.` : `Saem ${po(cost)} das moedas da ficha agora.`,
        `${project.source.name} vira o projeto ativo. Só um projeto fica ativo por vez.`,
        `Cada turno rola Arcanismo contra CD ${terms.dc}: sucesso vale 1 ponto, ou 2 ao superar a CD em 5. A meta é ${terms.goal} pontos.`,
        terms.catalysts ? `Inclui ${po(terms.catalysts)} de catalisadores. Este projeto especial também precisa de dois Pergaminhos de Ensaio, encomendados à parte.` : "",
        when
      ]));
      if (confirmed) {
        await this.run("start", { projectId: id, cost });
      }
      return;
    }
    if (action === "pause") {
      const confirmed = await ask("Pausar pesquisa", explain("O que vai acontecer", [
        `${project?.source.name ?? "O projeto"} deixa de ser o projeto ativo. Os pontos e o valor pago ficam guardados.`,
        "Você pode iniciar outro projeto ou retomar este depois, sem pagar de novo."
      ]));
      return confirmed && this.run("pause", {});
    }
    if (action === "close") {
      const confirmed = await ask("Encerrar oportunidade", explain("O que vai acontecer", [
        "Fecha o turno de pesquisa deste descanso. O Altar e a infusão também ficam indisponíveis até o próximo descanso longo.",
        state.modules.automaton && !state.automatonJammed && !state.rest?.personal && state.active
          ? "Como você não pesquisou neste descanso, o Autômato Escriba rola d20 + tier pelo projeto ativo." : "",
        "O teste de protótipo e a troca de magia continuam disponíveis até o próximo descanso longo."
      ]));
      return confirmed && this.run("close", {});
    }
    if (action === "turn") {
      const advantage = { "": "Sem vantagem do laboratório" };
      const active = state.projects[state.active];
      if (state.tier === 3 && !active?.used.sanctum) advantage.sanctum = "Sanctum Arcano";
      if (state.modules.mind && !active?.used.mind) advantage.mind = "Mente Arcana";
      if (state.modules.table) advantage.table = "Mesa do Colaborador";
      const fields = id === "dream" ? [opt("Dormi ou meditei neste descanso longo dentro do laboratório", "sleep")]
        : [opt("Confirme o acesso contínuo ao laboratório", "access"), input("Horas de acesso, se houver limite", "hours", null, { type: "number", min: 0, step: "0.5" })];
      if (id !== "repair") fields.push(menu("Fonte de vantagem", "advantage", advantage));
      if (id !== "repair" && state.modules.table) fields.push(menu("Aliado conjurador, se usar a Mesa", "allyId",
        { "": "—", ...allocations(game.actors.filter(a => a.id !== actor.id && a.type === "character" && canCast(a, 0))) }),
        opt("O aliado está presente", "allyPresent"));
      const hours = state.modules.hourglass ? 2 : 4;
      const explanation = id === "repair" ? explain("O que vai acontecer", [
        "Você gasta o turno de pesquisa deste descanso consertando o Autômato Escriba. Nenhum ponto é rolado.",
        "O Autômato volta a trabalhar nos descansos em que você não pesquisar."
      ]) : explain("O que vai acontecer", [
        id === "dream" ? "Turno extra do Altar, feito enquanto você dormia ou meditava no laboratório. Ele não gasta o turno normal." : `Você passa ${hours} horas no laboratório, fora do tempo do descanso. Este é o turno normal deste descanso.`,
        `Abre uma janela de rolagem: Arcanismo contra CD ${active?.terms?.dc ?? "do projeto"}. Lá você pode marcar vantagem, somar bônus e rerrolar antes de confirmar.`,
        "Sucesso vale 1 ponto, ou 2 ao superar a CD em 5. Um 1 natural causa uma complicação, rolada em seguida.",
        "Cancelar antes de rolar não gasta o turno. Depois que os dados aparecem, fechar a janela confirma o resultado."
      ]);
      fields.unshift(explanation);
      const data = await form(id === "repair" ? "Reparar o Autômato" : "Realizar turno de pesquisa", ...fields);
      return data && this.run("turn", { ...data, kind: id });
    }
    if (action === "prototype") {
      const fields = [opt("Teste dentro do laboratório", "inside")];
      if (project.special) fields.push(select("Primeiro pergaminho", "scrollId", allocations(project.level === 0 && game.user.isGM ? actor.items : eligibleScrolls(actor, project.level))),
        ...(project.level === 0 ? [opt("Autorizar substituto de truque", "alternative")] : []));
      else if (project.level) fields.push(select("Espaço para gastar", "slot", availableSlots(actor, project.level)));
      if (state.modules.mind && !project.used.reviser) fields.push(opt("Pedir ajuda à Revisora", "reviser"));
      fields.unshift(explain("O que vai acontecer", [
        project.special ? "Teste supervisionado pelo mestre, dentro do laboratório. Consome o primeiro Pergaminho de Ensaio."
          : project.level ? `Gasta o espaço de magia escolhido abaixo (${project.level}º círculo ou maior).` : "Truques não gastam espaço de magia.",
        `Rola 1d6: com 1 ocorre uma complicação.${state.modules.dummy ? " O Boneco de Provas dispensa o d6 se o teste for dentro do laboratório." : ""}${state.modules.mind && !project.used.reviser ? " A Revisora também dispensa o d6, uma vez por projeto." : ""}`,
        `Você recebe o item temporário Protótipo · ${project.source.name}, com um uso, que vale até o próximo descanso longo.`,
        "Só um teste de protótipo por descanso longo."
      ]));
      const data = await form("Testar protótipo", ...fields);
      return data && this.run("prototype", { ...data, projectId: id });
    }
    if (action === "finish") {
      const fields = project.special ? [
        select("Segundo pergaminho", "scrollId", allocations(project.level === 0 && game.user.isGM ? actor.items : eligibleScrolls(actor, project.level))),
        ...(project.level === 0 && game.user.isGM ? [opt("Autorizar substituto de truque", "alternative")] : [])
      ] : [];
      fields.unshift(explain("O que vai acontecer", [
        project.special ? "Consome o segundo Pergaminho de Ensaio, escolhido abaixo." : "",
        `${project.source.name} vira uma magia do mundo e entra no Grimório.`,
        "Ela não entra sozinha na sua ficha. Para usá-la, vá ao Grimório e use Trocar magia depois de um descanso longo.",
        project.special ? "Se o personagem ainda não puder aprendê-la, a fórmula fica marcada para ensino a aliados ou encomenda de pergaminhos." : ""
      ]));
      const data = await form("Concluir pesquisa", ...fields);
      return data && this.run("finish", { ...data, projectId: id });
    }
    if (action === "order") {
      const data = await form("Encomendar Pergaminhos de Ensaio", explain("O que vai acontecer", [
        `Cada pergaminho custa ${po(project.terms.scroll)} e é pago agora.`,
        "O pedido vai para o mestre, que recebe um aviso e confirma a entrega na aba Pergaminhos.",
        "O primeiro pergaminho é gasto no teste supervisionado do protótipo, e o segundo na conclusão. Eles só funcionam no laboratório e não podem ser vendidos."
      ]), input("Quantidade", "quantity", 2, { type: "number", min: 1, max: 2 }));
      return data && this.run("order", { ...data, kind: "rehearsal", projectId: id });
    }
    if (action === "scribeWork") {
      const order = state.orders[id];
      const data = await form("Registrar horas de transcrição",
        input("Horas de trabalho", "hours", Math.min(8, order.remaining), { type: "number", min: 0.5, max: Math.min(8, order.remaining), step: 0.5 }),
        opt("Material exigido disponível", "material"),
        ...(game.user.isGM ? [opt("Confirmar preparo ou conhecimento pela mesa", "exception")] : []));
      return data && this.run("scribeWork", { ...data, orderId: id });
    }
    if (action === "deliver") {
      const order = state.orders[id];
      const data = await form(order.kind === "rehearsal" || order.kind === "scribe" || order.status === "scheduled" ? "Confirmar entrega" : "Definir encomenda",
        `<p>${escape(order.name)}</p>`,
        ...(order.kind === "scribe" ? [menu("Componente consumido, se aplicável", "materialId", { "": "—", ...allocations(actor.items) }),
          opt("Confirmar consumo gerenciado pela mesa", "materialConfirmed")] : []),
        ...(["teach", "commission"].includes(order.kind) && order.status === "awaiting" ? [input("Custo em po", "cost", 0, { type: "number", min: 0 }), note("Prazo e condições")] : []));
      return data && this.run("deliver", { ...data, orderId: id });
    }
    if (action === "archive") {
      const data = await form("Consultar a Arquivista", note("Pergunta"));
      return data && this.run(action, data);
    }
    if (action === "task") {
      const record = state.tasks[id];
      const options = {
        components: { pay: "Pagar", lose: "Perder dois pontos" },
        repeat: state.modules.shelf ? { keep: "Manter", reroll: "Repetir teste" } : { keep: "Manter" },
        vizier: state.servant >= 3 ? { keep: "Manter a falha", point: "Receber 1 ponto" } : { keep: "Manter a falha" },
        complication: state.servant >= 2 ? { keep: "Manter", reroll: "Usar o Acólito" } : { keep: "Manter" },
        chooseComplication: {
          first: COMPLICATIONS[record.result]?.[0] ?? "Primeiro resultado",
          second: COMPLICATIONS[record.second]?.[0] ?? "Segundo resultado"
        }
      }[record.type];
      const guide = taskGuide(record, state, { isGM: game.user.isGM });
      const consequences = options ? explain("O que cada escolha faz", Object.keys(options).map(key =>
        guide.choices[key] ? `${options[key]}: ${guide.choices[key]}` : "")) : "";
      const data = await form("Resolver pendência", rule(record.title), consequences, options ? select("Escolha", "choice", options) : note("Resolução do mestre"));
      return data && this.run("task", { ...data, taskId: id });
    }
    if (action === "openPrototype") return actor.items.get(state.prototypeGrant)?.sheet.render({ force: true });
    if (action === "openSpell") {
      const item = game.items.get(state.grim[id]?.itemId);
      return item?.sheet.render({ force: true });
    }
    if (action === "swap") {
      const entry = state.grim[id];
      const availability = swapWindow(actor, state, entry);
      if (!availability.ok) return ui.notifications.warn(availability.reason);
      const plans = actor.itemTypes.spell.map(item => ({ item, plan: swapPlan(entry, item, game.user.isGM) })).filter(({ plan }) => plan.ok);
      if (!plans.length) {
        return ui.notifications.warn(entry.level === 0 ? "Você não tem um truque para trocar."
          : entry.level >= 6 ? `Você não tem uma magia preparada de ${entry.level}º círculo para trocar.` : "Você não tem uma magia preparada para trocar.");
      }
      const label = ({ item, plan }) => `${item.name} (${item.system.level ? `${item.system.level}º` : "truque"})${plan.needsGM && !game.user.isGM ? " · exige o mestre" : ""}`;
      const table = `<table class="la-swap-table"><thead><tr><th>Se sair</th><th>O que acontece com ela</th></tr></thead><tbody>${plans.map(entryPlan =>
        `<tr><td>${escape(label(entryPlan))}</td><td>${escape(entryPlan.plan.effect)}${entryPlan.plan.needsGM ? " A troca de magias conhecidas ou de pacto é feita pelo mestre." : ""}</td></tr>`).join("")}</tbody></table>`;
      const data = await form(`Trocar uma magia por ${entry.name}`,
        explain("O que vai acontecer", [
          `${entry.name} entra na sua ficha agora, no lugar da magia escolhida abaixo, com o mesmo modo de preparo.`,
          `Isso usa a troca do descanso longo nº ${state.rounds}. A próxima troca abre no próximo descanso longo.`,
          "A magia que sai fica salva no Grimório, em Magias substituídas, com o botão Desfazer troca."
        ]),
        select("Magia que sai", "priorId", Object.fromEntries(plans.map(entryPlan => [entryPlan.item.id, label(entryPlan)]))), table);
      return data && this.run("swap", { ...data, projectId: id });
    }
    if (action === "undoSwap") {
      const record = state.swaps[id];
      if (!record) return;
      const confirmed = await ask("Desfazer troca", explain("O que vai acontecer", [
        `${record.name} sai da sua ficha. A fórmula continua no Grimório.`,
        record.mode === "unprepared" ? `${record.prior.name} volta a ficar preparada.` : `${record.prior.name} volta para a ficha como estava antes da troca.`,
        record.round === state.rounds ? "A troca foi feita neste descanso, então você pode trocar de novo agora."
          : "A troca foi feita num descanso anterior. Desfazer não abre uma troca nova neste descanso."
      ]));
      return confirmed && this.run("undoSwap", { swapId: id });
    }
    if (action === "forgetSwap") {
      const record = state.swaps[id];
      if (!record) return;
      const confirmed = await ask("Remover registro", `<p>Remover do Grimório o registro de ${escape(record.prior.name)}? A troca não poderá mais ser desfeita por aqui.</p>`);
      return confirmed && this.run("forgetSwap", { swapId: id });
    }
    if (action === "openPrior") {
      const record = state.swaps[id];
      return actor.items.get(record?.prior._id)?.sheet.render({ force: true });
    }
    if (action === "scribe" || action === "commission") {
      const data = await form(action === "scribe" ? "Iniciar transcrição" : "Encomendar pergaminho", rule(state.grim[id].name),
        explain("O que vai acontecer", action === "scribe" ? [
          "Você paga agora 75% do custo de inscrição de 2024.",
          "Registre as horas trabalhadas na aba Pergaminhos, até 8 por dia da campanha. A magia precisa estar preparada ou ser conhecida enquanto você trabalha.",
          "Quando as horas acabarem, o mestre recebe um aviso e confirma a entrega do pergaminho."
        ] : [
          "O pedido vai para o mestre, que recebe um aviso.",
          "O mestre define custo, prazo e condições. O custo é cobrado nesse momento.",
          "Depois o mestre confirma a entrega e o pergaminho aparece no seu inventário."
        ]),
        ...(action === "scribe" && game.user.isGM ? [opt("Confirmar proficiência pela mesa", "exception")] : []));
      return data && this.run("order", { ...data, kind: action, projectId: id });
    }
    if (action === "teach" || action === "infusion") {
      const allies = game.actors.filter(a => a.type === "character" && a.id !== actor.id);
      const selected = await form(action === "teach" ? "Ensinar a um aliado" : "Infundir equipamento",
        explain("O que vai acontecer", action === "teach" ? [
          "O pedido vai para o mestre, que recebe um aviso e define custo, prazo e condições.",
          "O aliado precisa conseguir conjurar o círculo da magia quando o mestre confirmar a entrega.",
          "Na entrega, a magia aparece na ficha do aliado."
        ] : [
          "Você gasta um espaço de magia agora e escolhe a arma ou armadura do aliado no próximo passo.",
          "O aliado recebe a magia com um uso, usando a sua CD e o seu bônus de ataque. A concentração, se houver, é dele.",
          "A infusão vale até o seu próximo descanso longo. Só uma infusão por vez."
        ]),
        select("Aliado", action === "teach" ? "recipientId" : "allyId", allocations(allies)));
      if (!selected) return;
      if (action === "teach") return this.run("order", { ...selected, kind: "teach", projectId: id });
      const ally = game.actors.get(selected.allyId);
      if (!ally) return;
      const data = await form("Infundir equipamento", select("Arma ou armadura", "gearId",
        allocations(ally.items.filter(item => item.type === "weapon" || item.type === "equipment"))),
        select("Espaço de magia", "slot", availableSlots(actor, Math.max(1, state.grim[id].level))));
      return data && this.run("infusion", { ...data, ...selected, projectId: id });
    }
    if (action === "release") return this.run("release", {});
    if (action === "forge") {
      const data = await form("Aplicar Forja Primordial", input("Efeito menor alternativo", "effect", "", { type: "textarea" }),
        input("Novo tamanho para dados fora da sequência, se houver", "die", null, { type: "number" }));
      return data && this.run("forge", { ...data, projectId: id });
    }
    if (action === "admin") return this.admin(state, id);
  }

  async review(project, source) {
    const data = await form("Revisar proposta", rule((source ?? project.source).name),
      select("Decisão", "decision", { approve: "Aprovar", changes: "Pedir alterações", reject: "Rejeitar" }),
      menu("Relação com a tradição do personagem", "tradition", project.foreign === undefined ? "auto" : project.foreign ? "foreign" : "own",
        { auto: "Pelas listas da ficha e da magia", own: "Tradição do personagem", foreign: "Outra tradição" }),
      opt("Autorizar exceção de círculo para pesquisa de magia existente", "exception"),
      opt("Adicionar às listas nativas indicadas", "addToLists"), note("Mensagem para o jogador"));
    return data && this.run("review", { ...data, projectId: project.id, source });
  }

  async build(state, kind) {
    const itemOptions = { "": "—", ...allocations(this.actor.items) };
    const stats = kind === "tier" ? TIERS[state.tier] : kind === "servant" ? SERVANT[state.servant] : MODULES[kind];
    if (!stats) return;
    const fields = [explain("O que vai acontecer", [
      `Saem ${po(stats.cost)} das moedas da ficha agora.`,
      stats.item || (kind === "tier" && state.tier === 2 && state.tier3Item) ? `O item exigido, escolhido abaixo, é consumido agora.` : "",
      `A obra termina sozinha depois de ${stats.rests} descanso(s) longo(s) feito(s) pela ficha. Você pode seguir aventurando enquanto isso.`,
      "O mestre pode cancelar a obra e devolver o ouro, se for preciso."
    ])];
    if (kind === "tier" && state.tier === 0) fields.push(input("Nome do espaço", "site", ""), opt("É extradimensional, acessível, respirável e permite manter equipamentos", "confirmSite"));
    if (stats.item || kind === "tier" && state.tier === 2 && state.tier3Item) {
      fields.push(menu(`Item exigido · ${stats.item ?? state.tier3Item}`, "itemId", itemOptions));
    }
    if (kind === "archmage") {
      const schools = choices(CONFIG.DND5E.spellSchools);
      fields.push(select("Primeira escola", "first", schools), select("Segunda escola", "second", schools));
    }
    if (kind === "lens") fields.push(select("Outra lista de classe", "list", classChoices()));
    if (kind === "forge") fields.push(select("Elemento do núcleo", "element", { terra: "Terra", ar: "Ar", fogo: "Fogo", água: "Água" }));
    if (kind === "mind" || kind === "servant") fields.push(input("Nome", "name", ""), input("Personalidade e aparência", "personality", ""));
    const data = await form(stats.name, ...fields);
    return data && this.run("build", { ...data, kind });
  }

  async admin(state, kind) {
    if (kind === "undoUpgrade" || kind === "deleteLab") {
      if (!game.user.isGM) return;
      const journalId = labJournal(this.actor)?.id;
      if (!journalId) return;
      if (kind === "deleteLab") {
        const data = await form("Excluir laboratório",
          rule(`Excluir definitivamente o laboratório de ${this.actor.name}? O registro, o Grimório do laboratório, os projetos, as encomendas e o histórico serão apagados. O recipiente e os itens e magias permanentes continuam na mesa.`),
          opt("Confirmo a exclusão definitiva do laboratório", "confirm"));
        if (data?.confirm) return this.run("admin", { ...data, kind, journalId });
        return;
      }
      const upgrades = reversibleUpgrades(state);
      if (!upgrades.length) return;
      const options = Object.fromEntries(upgrades.map(upgrade => [upgrade.id, `${upgrade.label} · devolver ${po(upgrade.rule.cost)}`]));
      const data = await form("Desfazer upgrade",
        rule("O ouro da obra volta à ficha. Componentes voltam quando o consumo foi registrado. Para baixar um tier, desfaça primeiro as obras e os upgrades que dependem dele."),
        select("Upgrade", "upgrade", options));
      if (data) return this.run("admin", { ...data, kind, journalId });
      return;
    }
    const fields = {
      destroy: [rule("Registra a destruição do recipiente e aplica a proteção do Cofre, quando instalado."), note("Motivo")],
      restore: [input("Novo recipiente", "site", "")],
      prerequisites: [input("Item adicional para o tier 3", "item", state.tier3Item), input("Confirmar Bruxo do Gênio", "genie", state.genieApproved, { type: "checkbox" })],
      correction: [
        input("Tier corrigido, se necessário", "tier", null, { type: "number", min: 0, max: 3 }),
        menu("Projeto ou fórmula", "projectId", { "": "—", ...Object.fromEntries(Object.values(state.projects).map(p => [p.id, p.source.name])) }),
        input("Pontos corrigidos, se necessário", "points", null, { type: "number", min: 0 }),
        menu("Reabrir controle, se necessário", "reset", { "": "—", dream: "Altar", table: "Mesa", turn: "Turno atual" }),
        opt("Liberar fórmula que o personagem agora pode aprender", "unlock"), note("Motivo")
      ],
      rest: [rule("Registre um descanso longo que aconteceu fora da ficha. Ações de pesquisa continuam separadas.")]
    }[kind];
    const data = await form("Controle do mestre", ...fields);
    if (data) return kind === "rest" ? this.run("rest", {}) : this.run("admin", { ...data, kind });
  }

  restPanel(state) {
    const rest = state.rest;
    if (!state.tier && !Object.keys(state.projects).length) {
      return `<section class="la-now">${rule("Comece pela aba Laboratório: registre o espaço e inicie o primeiro tier. A obra termina depois de um descanso longo feito pela ficha.")}</section>`;
    }
    if (!rest) {
      return `<section class="la-now"><h3>Aguardando o primeiro descanso longo</h3>
        ${rule("Pesquisa, protótipos e a troca de magias abrem depois de um descanso longo feito pela ficha do personagem. Quando ele terminar, esta área mostra o que você pode fazer.")}</section>`;
    }
    const active = state.projects[state.active];
    const blocked = active && Object.values(state.tasks).some(task => task.projectId === active.id && task.blocking);
    const items = [];
    let turn;
    if (rest.closed) turn = ["used", "Encerrado neste descanso."];
    else if (rest.personal) turn = ["used", "Já usado neste descanso."];
    else if (state.destroyed) turn = ["blocked", "O laboratório está destruído."];
    else if (state.insomnia === state.rounds) turn = ["blocked", "A Insônia Arcana impede a pesquisa neste descanso."];
    else if (!active) turn = ["blocked", "Nenhum projeto ativo. Inicie ou retome um projeto na aba Pesquisa."];
    else if (blocked) turn = ["blocked", "Resolva a pendência do projeto na aba Pendências."];
    else turn = ["ok", `Disponível: ${active.source.name}. Use Realizar turno na aba Pesquisa.`];
    items.push(checklistItem("Turno de pesquisa", ...turn));
    if (state.modules.dream) {
      items.push(checklistItem("Altar do Sonho Lúcido", rest.dream || rest.closed ? "used" : "ok",
        rest.dream ? "Já usado neste descanso." : rest.closed ? "Encerrado neste descanso." : "Turno extra se você dormiu no laboratório (intervalo de 7 dias)."));
    }
    const prototypes = Object.values(state.projects).filter(project => project.prototype && !["completed", "rejected"].includes(project.status)
      && (!project.special || !project.tested));
    if (prototypes.length) {
      items.push(checklistItem("Teste de protótipo", state.lastPrototype === state.rounds ? "used" : "ok",
        state.lastPrototype === state.rounds ? "Já usado neste descanso." : `Disponível: ${prototypes.map(project => project.source.name).join(", ")}.`));
    }
    if (Object.values(state.grim).some(entry => !entry.inaccessible)) {
      items.push(checklistItem("Troca de magia", rest.swap ? "used" : "ok",
        rest.swap ? "Já usada neste descanso." : "Disponível: uma troca na aba Grimório."));
    }
    if (state.modules.mind) {
      items.push(checklistItem("Consulta à Arquivista", state.used.archive === state.rounds ? "used" : "ok",
        state.used.archive === state.rounds ? "Já usada neste descanso." : "Disponível na aba Pendências."));
    }
    if (state.modules.martial) {
      items.push(checklistItem("Infusão de equipamento", state.infusion ? "used" : rest.closed ? "used" : "ok",
        state.infusion ? "Já existe uma infusão até o próximo descanso." : rest.closed ? "Encerrada neste descanso." : "Disponível na aba Grimório."));
    }
    return `<section class="la-now"><h3>Neste descanso longo (nº ${state.rounds})</h3><ul class="la-checklist">${items.join("")}</ul>
      <p class="la-muted">O que já foi usado reabre no próximo descanso longo feito pela ficha.${rest.closed ? "" : " Encerrar oportunidade fecha só o turno de pesquisa, o Altar e a infusão deste descanso. Protótipo e troca continuam disponíveis."}</p></section>`;
  }

  swapBox(state, entry) {
    const availability = swapWindow(this.actor, state, entry);
    const steps = [
      "Escolha uma magia da sua ficha para sair." + (entry.level === 0 ? " Precisa ser um truque." : entry.level >= 6 ? ` Precisa ser preparada e de ${entry.level}º círculo.` : " Precisa estar preparada."),
      `${entry.name} entra na ficha no lugar dela, com o mesmo modo de preparo e a mesma classe.`,
      "A magia que sai fica em Magias substituídas, no fim desta aba. Você pode desfazer a troca a qualquer momento.",
      "Vale uma troca por descanso longo. Desfazer no mesmo descanso devolve a troca."
    ];
    return `<div class="la-swap-box la-check-${availability.ok ? "ok" : "blocked"}">
      <p><i class="fa-solid ${availability.ok ? "fa-circle-check" : "fa-circle-xmark"}" aria-hidden="true"></i> <strong>Troca:</strong> ${escape(availability.reason)}</p>
      <details><summary>Como a troca funciona</summary><ol>${steps.map(step => `<li>${escape(step)}</li>`).join("")}</ol></details></div>`;
  }

  site(state) {
    const constructions = state.works.map(w => card(`Em construção · ${w.name}`, rule(w.remaining === 1
      ? "Termina no próximo descanso longo feito pela ficha."
      : `Faltam ${w.remaining} descansos longos feitos pela ficha. Ela termina sozinha.`))).join("");
    const tiers = card("Construção e tiers", rule(RULES.build) + TIERS.map((tier, i) =>
      `<p><strong>${escape(tier.name)}</strong> · até ${tier.max}º · ${po(tier.cost)} · ${tier.rests} descanso(s) · ${tier.bonus ? `+${tier.bonus} em Arcanismo` : "habilita pesquisa"}${i === 2 ? " e uma vantagem por projeto" : ""}</p>`).join("")
      + (state.tier < 3 && !state.destroyed && !state.works.some(w => w.kind === "tier")
        ? button(`Iniciar ${TIERS[state.tier].name}`, "build", { id: "tier" }) : ""));
    const moduleDetails = key => {
      const config = state.modules[key];
      if (!config) return "";
      const details = [config.installedItem, config.element, config.name, config.personality,
        classChoices()[config.list] ?? config.list, ...((config.schools ?? []).map(school => CONFIG.DND5E.spellSchools[school]?.label ?? school))];
      return details.filter(Boolean).map(escape).join(" · ");
    };
    const modules = Object.entries(MODULES).map(([key, module]) => card(module.name,
      `<p>Tier ${module.tier} · ${po(module.cost)} · ${module.rests} descanso(s)${module.item ? ` · ${escape(module.item)}` : ""}</p>${rule(module.rule)}`
      + (state.modules[key] ? `<p><strong>Instalado</strong>${moduleDetails(key) ? ` · ${moduleDetails(key)}` : ""}</p>` : button("Instalar", "build", {
        id: key, disabled: (key === "archmage" && !game.user.isGM) || state.destroyed || state.tier < module.tier || state.works.some(w => w.kind === key)
      })))).join("");
    const servant = card("Servo Elemental", rule(RULES.servant) + SERVANT.map((s, i) => `<p><strong>${s.name}</strong> · Tier ${i + 1} · ${po(s.cost)} · ${s.rests} descanso(s). ${escape(s.rule)}</p>`).join("")
      + (state.servantInfo?.name ? `<p>${escape(state.servantInfo.name)} · ${escape(state.servantInfo.appearance)}</p>` : "")
      + (state.servant < 3 ? button(`Formar ${SERVANT[state.servant].name}`, "build", { id: "servant", disabled: state.destroyed || state.servant >= state.tier || state.works.some(w => w.kind === "servant") }) : ""));
    return `<p><strong>${escape(state.site || "Espaço extradimensional ainda não registrado")}</strong> · Tier ${state.tier}${state.destroyed ? " · Recipiente destruído" : ""}</p>
      ${game.user.isGM ? row(button("Pré-requisitos", "admin", { id: "prerequisites" }), button("Corrigir estado", "admin", { id: "correction" }),
        button("Registrar descanso", "admin", { id: "rest" }), state.destroyed ? button("Remontar", "admin", { id: "restore" }) : state.tier ? button("Registrar destruição", "admin", { id: "destroy" }) : "",
        reversibleUpgrades(state).length ? button("Desfazer upgrade", "admin", { id: "undoUpgrade" }) : "",
        labJournal(this.actor) ? button("Excluir laboratório", "admin", { id: "deleteLab" }) : "") : ""}
      ${constructions}${tiers}<details><summary>Módulos opcionais</summary>${modules}</details>${servant}`;
  }

  projects(state) {
    const rest = state.rest;
    const projects = Object.values(state.projects).reverse().map(project => {
      const key = project.id;
      const actions = [];
      if (project.status === "changes") actions.push(button("Revisar rascunho", "revise", { id: key }));
      if (["approved", "paused"].includes(project.status)) actions.push(button(project.status === "paused" ? "Retomar" : "Iniciar e pagar", "start", { id: key, disabled: Boolean(state.active) }));
      if (project.status === "active") actions.push(button("Pausar", "pause", { id: key }));
      if (project.status === "ready") actions.push(button("Concluir", "finish", { id: key }));
      if (state.prototypeProject === key && this.actor.items.get(state.prototypeGrant)) actions.push(button("Abrir protótipo na ficha", "openPrototype"));
      if (["finalReview", "finalChanges"].includes(project.status)) actions.push(button("Ajuste final", "finalEdit", { id: key }));
      if (project.prototype && rest && !["completed", "rejected"].includes(project.status) && (!project.special || game.user.isGM && !project.tested)) {
        actions.push(button("Testar protótipo", "prototype", { id: key, disabled: state.lastPrototype === state.rounds }));
      }
      if (project.special && project.terms && !["completed", "rejected"].includes(project.status)) actions.push(button("Encomendar pergaminhos", "order", { id: key }));
      if (game.user.isGM && ["submitted", "finalReview", "finalChanges"].includes(project.status)) {
        actions.push(button("Revisar", "review", { id: key }), button("Editar no Criador", "adjust", { id: key }));
        if (project.creation && project.status === "submitted" && state.modules.forge && !project.forged) actions.push(button("Aplicar Forja", "forge", { id: key }));
        if (project.status !== "submitted") actions.push(button("Reabrir custos", "reprice", { id: key }));
      }
      const info = project.terms ? `<p>CD ${project.terms.dc} · ${project.points}/${project.terms.goal} pontos</p><progress max="${project.terms.goal}" value="${project.points}"></progress>` : "";
      const guide = projectGuide(project, state, { isGM: game.user.isGM, canCast: canCast(this.actor, project.level) });
      return card(project.source.name, `<p>${escape(stateLabel(project.status))} · ${project.level ? `${project.level}º círculo` : "Truque"} · ${project.creation ? "Criação" : "Pesquisa"}${project.special ? " especial" : ""}</p>`
        + info + guideBox(guide, game.user.isGM) + (project.note ? rule(`Mensagem do mestre: ${project.note}`) : "") + row(...actions));
    }).join("");
    return `<div class="la-section-heading"><h2>Pesquisa de magias</h2>
        ${row(button("Criar proposta", "creator"), button("Pesquisar magia existente", "existing"), game.user.isGM ? button("Criador avulso", "standalone") : "")}
      </div>`
      + this.restPanel(state)
      + (rest && !rest.closed ? row(button("Realizar turno", "turn", { id: "normal", disabled: Boolean(!state.active || rest.personal || state.destroyed) }),
        state.modules.dream ? button("Usar o Altar", "turn", { id: "dream", disabled: Boolean(!state.active || rest.dream) }) : "",
        state.automatonJammed ? button("Reparar Autômato", "turn", { id: "repair", disabled: rest.personal }) : "",
        button("Encerrar oportunidade", "close")) : "")
      + (projects || "<p>Nenhum projeto de pesquisa registrado.</p>")
      + `<details><summary>Regras e custos de pesquisa</summary>${rule(RULES.research)}${rule(RULES.create)}${rule(RULES.special)}
        <p>Fora da lista, pesquisa de magia existente exige aprovação do mestre e custa o dobro. Regime especial usa o custo de criação mais catalisadores de 30% e pergaminhos de 10% cada, calculados sobre a base da tabela.</p>
        <table><thead><tr><th>Círculo</th><th>Pontos base</th><th>Custo base</th></tr></thead><tbody>${RESEARCH.map(([points, cost], i) => `<tr><th>${i || "Truque"}</th><td>${points}</td><td>${po(cost)}</td></tr>`).join("")}</tbody></table>
        <h4>Complicações de Pesquisa</h4><ol>${COMPLICATIONS.slice(1).map(([name, effect]) => `<li><strong>${name}</strong> ${escape(effect)}</li>`).join("")}</ol></details>`;
  }

  async swaps(state) {
    const records = Object.values(state.swaps ?? {}).sort((a, b) => b.date - a.date);
    if (!records.length) return "";
    const cards = await Promise.all(records.map(async record => {
      const prior = record.prior;
      const onSheet = this.actor.items.get(prior._id);
      const level = prior.system?.level ? `${prior.system.level}º círculo` : "Truque";
      const where = onSheet ? "Continua na ficha, sem preparo." : "Removida da ficha. A cópia está salva aqui.";
      const description = onSheet ? "" : `<details class="la-isolated"><summary>Descrição salva</summary>${
        await foundry.applications.ux.TextEditor.implementation.enrichHTML(prior.system?.description?.value ?? "", { relativeTo: this.actor })}</details>`;
      return `<article class="la-card la-swap"><h3>${escape(prior.name)}</h3>
        <p>${escape(level)} · substituída por <strong>${escape(record.name)}</strong> · descanso ${record.round} · ${escape(new Date(record.date).toLocaleString("pt-BR"))}${record.user ? ` · ${escape(record.user)}` : ""}</p>
        <p class="la-muted">${escape(where)}</p>${description}
        ${row(button("Desfazer troca", "undoSwap", { id: record.id, icon: "fa-solid fa-rotate-left" }),
          onSheet ? button("Abrir magia", "openPrior", { id: record.id }) : "",
          button("Remover registro", "forgetSwap", { id: record.id }))}</article>`;
    }));
    return `<section class="la-swaps"><h2>Magias substituídas</h2>
      ${rule("Cada troca guarda a magia anterior. Desfazer devolve a magia à ficha e remove a fórmula que entrou no lugar.")}${cards.join("")}</section>`;
  }

  async grim(state) {
    const infusion = state.infusion;
    const grant = infusion && game.actors.get(infusion.allyId)?.items.get(infusion.grantId);
    const released = Boolean(infusion?.used || grant && !grant.system.uses.value);
    return this.restPanel(state) + rule("Uma fórmula concluída fica aqui, no Grimório. Ela não entra sozinha na sua ficha: use Trocar magia depois de um descanso longo para colocá-la no lugar de outra.")
      + `<details><summary>Regras do Grimório</summary>${rule(RULES.grim)}</details>` + (Object.entries(state.grim).map(([id, entry]) => card(entry.name,
      `<p>${entry.level ? `${entry.level}º círculo` : "Truque"}${entry.inaccessible ? " · Fórmula para ensino ou encomenda" : ""}</p>`
      + (entry.inaccessible ? rule("Seu personagem ainda não pode aprender esta fórmula. Ela pode ser ensinada a um aliado apto ou usada para encomendar pergaminhos. O mestre libera o aprendizado quando a ficha ficar elegível.")
        : game.items.has(entry.itemId) ? this.swapBox(state, entry) : "")
      + row(button("Abrir magia nativa", "openSpell", { id }),
        !entry.inaccessible ? button("Trocar magia", "swap", { id, disabled: !swapWindow(this.actor, state, entry).ok }) : button("Ensinar a um aliado", "teach", { id }),
        state.modules.desk && entry.level <= 5 && !entry.inaccessible ? button("Transcrever", "scribe", { id }) : "",
        entry.inaccessible ? button("Encomendar pergaminho", "commission", { id }) : "",
        state.modules.martial && entry.level <= 3 && !entry.inaccessible ? button("Infundir equipamento", "infusion", { id }) : ""))).join("") || "<p>O Grimório está vazio.</p>")
      + (state.infusion ? card(`Infusão · ${state.infusion.gear}`, rule(`${state.infusion.name} · CD ${state.infusion.dc ?? "da ficha"} · ataque ${state.infusion.attack ?? "da ficha"}`)
        + button(released ? "Uso registrado" : "Registrar liberação", "release", { disabled: released || !game.user.isGM })) : "")
      + await this.swaps(state);
  }

  renderTasks(state) {
    const narrative = ["favor", "echo", "escape", "archive"];
    return (state.modules.mind ? row(button("Consultar a Arquivista", "archive", {
      disabled: !state.rest || state.used.archive === state.rounds
    })) : "") + (Object.values(state.tasks).map(t => card(escape(t.type === "chooseComplication" ? "Complicação" : ({
      components: "Componentes Arruinados", repeat: "Estante Sussurrante", vizier: "Vizir Primordial", complication: "Acólito Elemental",
      favor: "Atenção Indesejada", echo: "Eco Instável", escape: "Fuga Experimental", archive: "Consulta à Arquivista"
    })[t.type] ?? "Pendência"), rule(t.title) + (() => {
      const guide = taskGuide(t, state, { isGM: game.user.isGM });
      const who = guide.who === "gm" ? (game.user.isGM ? "Sua vez (mestre)" : "Aguardando o mestre") : (game.user.isGM ? "Vez do jogador" : "Sua vez");
      return `<div class="la-guide la-waiting-${guide.who}"><p class="la-who"><i class="fa-solid ${guide.who === "gm" ? "fa-crown" : "fa-user"}" aria-hidden="true"></i> ${escape(who)}</p>
        <p>${escape(guide.what)}</p>${Object.keys(guide.choices).length ? `<ul>${Object.values(guide.choices).map(choice => `<li>${escape(choice)}</li>`).join("")}</ul>` : ""}</div>`;
    })() + button("Resolver", "task", {
      id: t.id, disabled: narrative.includes(t.type) && !game.user.isGM
    }))).join("") || "<p>Nenhuma pendência.</p>");
  }

  async content() {
    const state = readLab(this.actor);
    const render = {
      site: () => this.site(state), projects: () => this.projects(state), grim: () => this.grim(state),
      tasks: () => this.renderTasks(state),
      orders: () => Object.entries(state.orders).map(([id, order]) => card(order.name,
        `<p>${escape(stateLabel(order.status))}${order.remaining ? ` · ${order.remaining} hora(s) de trabalho` : ""}</p>`
        + guideBox(orderGuide(order, { isGM: game.user.isGM }), game.user.isGM)
        + (order.note ? rule(`Condições combinadas: ${order.note}`) : "")
        + (order.status === "inProgress" ? button("Registrar horas", "scribeWork", { id }) : "")
        + (game.user.isGM && ["ready", "awaiting", "scheduled"].includes(order.status)
          ? button(order.status === "awaiting" && ["teach", "commission"].includes(order.kind) ? "Definir custo e prazo" : "Confirmar entrega", "deliver", { id }) : "")
      )).join("") || rule("Encomende ensaios na pesquisa especial. Solicite transcrições e encomendas no Grimório."),
      log: () => state.history.map(record => `<p>${escape(new Date(record.date).toLocaleString("pt-BR"))} · ${escape(record.description)}</p>`).join("") || "<p>Nenhum evento registrado.</p>"
    };
    return `${tabs(sections, this.tab)}<main class="la-content" aria-label="${sections[this.tab]}">${await render[this.tab]()}</main>
      ${game.user.isGM ? row(button("Painel do mestre", "gm")) : ""}`;
  }
}

export class GMWindow extends ArcaneWindow {
  static DEFAULT_OPTIONS = { window: { title: "Painel do mestre · Laboratório Arcano", icon: "fa-solid fa-list-check" } };

  async perform(action, id, control) {
    const actor = game.actors.get(id);
    if (!actor) return;
    const tab = action === "pending" ? control?.dataset.tab : action === "proposals" ? "projects" : action === "tasks" ? "tasks" : "site";
    return game.modules.get(ID).api.open(actor, tab);
  }

  async content() {
    if (!game.user.isGM) return "<p>Área do mestre.</p>";
    const entries = game.actors.filter(actor => actor.type === "character").map(actor => {
      const state = readLab(actor);
      return { actor, state, pending: [...approvals(state).values()] };
    }).sort((a, b) => b.pending.length - a.pending.length);
    const total = entries.reduce((sum, entry) => sum + entry.pending.length, 0);
    const summary = total ? `<p class="la-alert" role="status"><i class="fa-solid fa-bell" aria-hidden="true"></i> ${total} ${total === 1 ? "ação aguarda" : "ações aguardam"} a sua aprovação.</p>`
      : `<p class="la-muted">Nenhuma ação aguardando aprovação.</p>`;
    return `<main class="la-content">${summary}${entries.map(({ actor, state, pending }) => {
      const review = Object.values(state.projects).filter(p => ["submitted", "finalReview"].includes(p.status)).length;
      const tasks = Object.keys(state.tasks).length;
      const list = pending.length ? `<ul class="la-pending">${pending.map(item =>
        `<li><button type="button" data-do="pending" data-id="${escape(actor.id)}" data-tab="${escape(item.tab)}">${escape(item.label)}</button></li>`).join("")}</ul>` : "";
      return `<article class="la-card${pending.length ? " la-attention" : ""}"><h3>${escape(actor.name)}${pending.length ? ` <span class="la-badge">${pending.length}</span>` : ""}</h3>`
        + `<p>${labJournal(actor) ? `Tier ${state.tier}${state.destroyed ? " · Destruído" : ""}` : "Sem laboratório registrado"}</p>${list}`
        + row(button("Consultar", "lab", { id: actor.id }), button(`Revisões (${review})`, "proposals", { id: actor.id }),
          button(`Pendências (${tasks})`, "tasks", { id: actor.id })) + "</article>";
    }).join("") || "<p>Nenhum personagem disponível.</p>"}</main>`;
  }
}
