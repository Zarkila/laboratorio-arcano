import assert from "node:assert/strict";
import { test } from "node:test";
import { orderGuide, projectGuide, taskGuide } from "../scripts/guide.mjs";
import { emptyLab, projectTerms } from "../scripts/rules.mjs";

const player = { isGM: false, canCast: true };
const gm = { ...player, isGM: true };

function projectFixture(overrides = {}, lab = {}) {
  const state = { ...emptyLab(), tier: 2, rounds: 3, ...lab };
  const project = {
    id: "p", status: "active", level: 3, points: 2, creation: true, used: {},
    source: { name: "Luz arcana", system: { school: "evo" } },
    ...overrides
  };
  project.terms ??= projectTerms({ ...project, school: "evo", modules: state.modules });
  state.projects[project.id] = project;
  if (project.status === "active" && !Object.hasOwn(lab, "active")) state.active = project.id;
  if (project.status === "completed") state.grim[project.id] = { level: project.level, inaccessible: project.special };
  return { project, state };
}

test("cada fase tem textos e uma etapa atual, exceto depois de concluir", () => {
  const statuses = {
    submitted: "review", changes: "review", rejected: "review", approved: "payment",
    active: "research", paused: "research", finalReview: "final", finalChanges: "final", ready: "finish",
    completed: null
  };
  for (const [status, current] of Object.entries(statuses)) {
    const { project, state } = projectFixture({ status });
    const guide = projectGuide(project, state, player);
    assert.ok(guide.now && guide.next, status);
    assert.ok(["player", "gm", "rest", "none"].includes(guide.waiting), status);
    assert.deepEqual(guide.steps.filter(step => step.state === "current").map(step => step.key),
      current ? [current] : [], status);
    if (!current) assert.ok(guide.steps.every(step => step.state === "done"));
    if (status === "rejected") assert.match(guide.next, /Criar proposta/);
  }
});

test("o passo a passo inclui os pontos e pula protótipo e ajuste final para pesquisa de magia existente", () => {
  const creation = projectFixture();
  const guide = projectGuide(creation.project, creation.state, player);
  assert.deepEqual(guide.steps.map(({ key, label }) => [key, label]), [
    ["proposal", "Proposta"], ["review", "Revisão do mestre"], ["payment", "Pagamento"],
    ["research", "Pesquisa 2/5"], ["prototype", "Protótipo"], ["final", "Ajuste final"],
    ["finish", "Conclusão"], ["grimoire", "Grimório"]
  ]);
  assert.ok(guide.steps.every(step => step.state !== "skipped"));
  const research = projectFixture({ creation: false, status: "completed", points: 3 });
  const completed = projectGuide(research.project, research.state, player);
  assert.deepEqual(completed.steps.filter(step => step.state === "skipped").map(step => step.key), ["prototype", "final"]);
  assert.ok(completed.steps.filter(step => step.state !== "skipped").every(step => step.state === "done"));
});

test("o mestre revisa a proposta e o texto sinaliza uma mensagem dele", () => {
  const { project, state } = projectFixture({ status: "submitted", note: "Confira a duração." });
  const asPlayer = projectGuide(project, state, player);
  assert.equal(asPlayer.waiting, "gm");
  assert.match(asPlayer.now, /Veja a mensagem do mestre abaixo\./);
  assert.match(asPlayer.next, /O mestre.*Revisar/);
  assert.match(projectGuide(project, state, gm).next, /Você.*Revisar/);
});

test("o turno pessoal depende da oportunidade de descanso longo e pode exigir 2 ou 4 horas", () => {
  const { project, state } = projectFixture();
  const beforeRest = projectGuide(project, state, player);
  assert.equal(beforeRest.waiting, "rest");
  assert.match(beforeRest.next, /próximo descanso longo.*Realizar turno.*4 horas/);
  assert.match(beforeRest.blockers.join(" "), /oportunidade/);
  state.rest = { closed: false, personal: false };
  state.modules.hourglass = {};
  assert.match(projectGuide(project, state, player).next, /Realizar turno.*2 horas/);
  state.rest.personal = true;
  assert.match(projectGuide(project, state, player).blockers.join(" "), /turno normal.*já foi usado/);
  state.insomnia = state.rounds;
  assert.match(projectGuide(project, state, player).blockers.join(" "), /Insônia Arcana/);
});

test("pendências bloqueiam o próprio projeto e indicam quem resolve", () => {
  const { project, state } = projectFixture({}, { rest: { closed: false } });
  state.tasks = {
    other: { type: "components", title: "Outro projeto", projectId: "outro", blocking: true },
    echo: { type: "echo", title: "Eco Instável", projectId: "p" },
    favor: { type: "favor", title: "Uma entidade exige um favor.", projectId: "p", blocking: true }
  };
  for (const status of ["active", "ready"]) {
    project.status = status;
    const guide = projectGuide(project, state, player);
    assert.equal(guide.blockers.length, 1);
    assert.match(guide.blockers[0], /Uma entidade exige um favor/);
    assert.equal(guide.waiting, "gm");
    assert.match(guide.next, /O mestre.*Resolver/);
  }
});

test("o teste especial bloqueia na metade arredondada para cima e consome o primeiro pergaminho", () => {
  const { project, state } = projectFixture({ special: true }, { rest: { closed: true, personal: true } });
  assert.doesNotMatch(projectGuide(project, state, player).blockers.join(" "), /testar o protótipo/);
  project.points = 3;
  project.prototype = true;
  const guide = projectGuide(project, state, player);
  assert.equal(guide.waiting, "gm");
  assert.ok(guide.steps.some(step => step.key === "prototype" && step.state === "current"));
  assert.match(guide.blockers.join(" "), /testar o protótipo antes de a pesquisa continuar/);
  assert.match(guide.next, /O mestre|o mestre/);
  assert.match(guide.next, /Testar protótipo.*dentro do laboratório.*primeiro pergaminho/);
  assert.match(guide.next, /Encomendar pergaminhos.*20 po/);
  state.lastPrototype = state.rounds;
  const afterTest = projectGuide(project, state, gm);
  assert.equal(afterTest.waiting, "rest");
  assert.match(afterTest.next, /próximo descanso longo.*Testar protótipo/);
  project.tested = true;
  project.status = "ready";
  assert.match(projectGuide(project, state, player).next, /Concluir.*segundo pergaminho/);
});

test("o teste comum explica o espaço de magia, a complicação e as formas disponíveis de dispensar o d6", () => {
  const { project, state } = projectFixture({ points: 3, prototype: true }, {
    rest: { closed: true }, modules: { dummy: {}, mind: {} }
  });
  const guide = projectGuide(project, state, player);
  assert.match(guide.next, /este descanso longo.*Testar protótipo.*espaço de magia/);
  assert.match(guide.next, /1 no d6 causa uma complicação/);
  assert.match(guide.next, /Boneco de Provas dispensa o d6 dentro do laboratório/);
  assert.match(guide.next, /Revisora.*uma vez por projeto/);
  project.used.reviser = true;
  assert.doesNotMatch(projectGuide(project, state, player).next, /Revisora/);
  project.level = 0;
  assert.doesNotMatch(projectGuide(project, state, player).next, /espaço de magia/);
});

test("a ativação indica outro projeto, tier, círculo e estado do laboratório", () => {
  const { project, state } = projectFixture({ status: "approved", level: 5 }, { tier: 1, active: "outro" });
  state.projects.outro = { id: "outro", source: { name: "Outra pesquisa" } };
  const guide = projectGuide(project, state, { ...player, canCast: false });
  assert.match(guide.blockers.join(" "), /Outra pesquisa.*tier 1.*ainda não consegue conjurar/);
  assert.match(guide.next, /Pausar/);
  state.active = null;
  state.destroyed = true;
  assert.match(projectGuide(project, state, player).next, /O mestre.*Remontar/);
  state.destroyed = false;
  state.tier = 0;
  assert.match(projectGuide(project, state, player).blockers.join(" "), /ainda não foi montado/);
  state.tier = 2;
  assert.match(projectGuide(project, state, player).next, /Iniciar e pagar.*1\.500 po/);
  project.status = "paused";
  assert.match(projectGuide(project, state, player).next, /Retomar.*já foram pagos/);
});

test("trocar uma fórmula concluída usa a troca do descanso longo e preserva o registro da anterior", () => {
  const { project, state } = projectFixture({ level: 6, status: "completed" }, {
    tier: 3, rest: { closed: true, swap: false }
  });
  const available = projectGuide(project, state, player);
  assert.equal(available.waiting, "player");
  assert.match(available.next, /este descanso longo.*Trocar magia.*mesmo círculo/);
  assert.match(available.next, /sem preparo.*mestre faz a troca.*Magias substituídas.*Desfazer troca/);
  state.rest.swap = true;
  assert.equal(projectGuide(project, state, player).waiting, "rest");
  assert.match(projectGuide(project, state, player).next, /próximo descanso longo/);
  state.grim.p.inaccessible = true;
  assert.match(projectGuide(project, state, player).next, /O mestre.*Corrigir estado.*Ensinar a um aliado.*Encomendar pergaminho/);
  assert.doesNotMatch(projectGuide(project, state, { ...player, canCast: false }).next, /Corrigir estado/);
  state.grim.p.inaccessible = false;
  assert.match(projectGuide(project, state, player).next, /Trocar magia/);
});

test("o pagamento de componentes usa a parcela do projeto e a taxa do Destilador", () => {
  const { state } = projectFixture();
  const task = { type: "components", projectId: "p" };
  assert.match(taskGuide(task, state, player).choices.pay, /25%.*75 po/);
  state.modules.distiller = {};
  assert.match(taskGuide(task, state, player).choices.pay, /10%.*30 po/);
  assert.match(taskGuide(task, state, player).choices.lose, /perde 2 pontos/);
  delete state.projects.p.terms;
  assert.match(taskGuide(task, state, player).choices.pay, /10%/);
  assert.doesNotMatch(taskGuide(task, state, player).choices.pay, /NaN|undefined/);
});

test("cada pendência usa as escolhas e permissões da ação Resolver", () => {
  const state = { ...emptyLab(), modules: { shelf: {} }, servant: 3 };
  const tasks = {
    repeat: ["keep", "reroll"], vizier: ["keep", "point"],
    complication: ["keep", "reroll"], chooseComplication: ["first", "second"]
  };
  for (const [type, keys] of Object.entries(tasks)) {
    const guide = taskGuide({ type, result: 2, second: 6 }, state, player);
    assert.deepEqual(Object.keys(guide.choices), keys);
    assert.equal(guide.who, "player");
    assert.match(guide.what, /Você.*Resolver/);
  }
  const choice = taskGuide({ type: "chooseComplication", result: 2, second: 6 }, state, player);
  assert.match(choice.choices.first, /Componentes Arruinados/);
  assert.match(choice.choices.second, /Insônia Arcana.*próximo descanso longo/);
  assert.deepEqual(Object.keys(taskGuide({ type: "vizier" }, emptyLab(), player).choices), ["keep"]);
  for (const type of ["favor", "echo", "escape", "archive"]) {
    const asPlayer = taskGuide({ type }, state, player);
    assert.equal(asPlayer.who, "gm");
    assert.deepEqual(asPlayer.choices, {});
    assert.match(asPlayer.what, /O mestre.*Resolver/);
    assert.match(taskGuide({ type }, state, gm).what, /Você.*Resolver/);
  }
});

test("encomendas mostram a ação certa para pagamento, transcrição, entrega e ensino", () => {
  const orders = [
    [{ kind: "rehearsal", status: "awaiting" }, "gm", /já foram pagos/, /O mestre.*Confirmar entrega/],
    [{ kind: "commission", status: "awaiting" }, "gm", /custo e prazo/, /O mestre.*Definir custo e prazo/],
    [{ kind: "teach", status: "awaiting" }, "gm", /pedido de ensino/, /Definir custo e prazo/],
    [{ kind: "scribe", status: "inProgress", remaining: 1 }, "player", /Falta 1 hora/, /Registrar horas.*8 horas por dia/],
    [{ kind: "scribe", status: "ready" }, "gm", /horas.*registradas/, /Confirmar entrega.*componente/],
    [{ kind: "teach", status: "scheduled" }, "gm", /prazo/, /Confirmar entrega.*aliado ainda estiver apto/],
    [{ kind: "commission", status: "scheduled" }, "gm", /prazo/, /Confirmar entrega.*prazo combinado/],
    [{ kind: "rehearsal", status: "delivered" }, "none", /entrega foi confirmada/, /dentro do laboratório/],
    [{ kind: "teach", status: "delivered" }, "none", /ficha do aliado/, /Nenhuma ação/]
  ];
  for (const [order, waiting, now, next] of orders) {
    const guide = orderGuide(order, player);
    assert.equal(guide.waiting, waiting);
    assert.match(guide.now, now);
    assert.match(guide.next, next);
  }
  assert.match(orderGuide({ kind: "scribe", status: "ready" }, gm).next, /Você.*Confirmar entrega/);
});

test("os guias recebem dados JSON e não alteram os dados de entrada", () => {
  const { project, state } = projectFixture();
  const order = { kind: "rehearsal", status: "awaiting" };
  const task = { type: "components", projectId: "p", blocking: true };
  state.tasks.t = task;
  const before = JSON.stringify({ project, state, order, task, player });
  projectGuide(project, state, player);
  taskGuide(task, state, player);
  orderGuide(order, player);
  assert.equal(JSON.stringify({ project, state, order, task, player }), before);
});
