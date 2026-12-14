import { COMPLICATIONS, TIERS, projectTerms } from "./rules.mjs";

const phases = [
  ["proposal", "Proposta"], ["review", "Revisão do mestre"], ["payment", "Pagamento"],
  ["research", "Pesquisa"], ["prototype", "Protótipo"], ["final", "Ajuste final"],
  ["finish", "Conclusão"], ["grimoire", "Grimório"]
];
const phaseByStatus = {
  submitted: "review", changes: "review", rejected: "review", approved: "payment",
  active: "research", paused: "research", finalReview: "final", finalChanges: "final",
  ready: "finish"
};
const prototypeStatuses = ["active", "paused", "finalReview", "finalChanges", "ready"];
const po = amount => `${amount.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} po`;
const gmAction = (isGM, button, action) => isGM
  ? `Você deve clicar em “${button}” ${action}`
  : `O mestre deve clicar em “${button}” ${action}`;

function timeline(project, terms, needsPrototype) {
  const current = project.status === "active" && needsPrototype ? "prototype" : phaseByStatus[project.status];
  const currentIndex = phases.findIndex(([key]) => key === current);
  return phases.map(([key, label], index) => {
    if (key === "research" && terms) label += ` ${project.points ?? 0}/${terms.goal}`;
    let state = "todo";
    if (!project.creation && ["prototype", "final"].includes(key)) state = "skipped";
    else if (key === current) state = "current";
    else if (project.status === "completed" || index < currentIndex || (key === "prototype" && project.tested)) state = "done";
    if (key === "research" && current === "prototype" && project.points < terms.goal) state = "todo";
    return { key, label, state };
  });
}

function labAccess(state, isGM) {
  if (state.destroyed) {
    const rebuilding = state.works?.some(work => work.kind === "restore");
    return {
      blocker: "O laboratório foi destruído.",
      next: rebuilding ? "A remontagem termina após o próximo descanso longo."
        : gmAction(isGM, "Remontar", "e indicar um novo recipiente. A remontagem leva um descanso longo."),
      waiting: rebuilding ? "rest" : "gm"
    };
  }
  if (!state.tier) {
    const building = state.works?.some(work => work.kind === "tier");
    return {
      blocker: "O laboratório ainda não foi montado.",
      next: building ? "A montagem termina após o próximo descanso longo."
        : `Você pode clicar em “Iniciar ${TIERS[0].name}” para montar o laboratório. A montagem leva um descanso longo.`,
      waiting: building ? "rest" : "player"
    };
  }
}

function scrollOrder(terms) {
  const cost = terms?.scroll === undefined ? "" : ` Cada pergaminho custa ${po(terms.scroll)}.`;
  return `Se precisar, clique em “Encomendar pergaminhos” e aguarde a entrega pelo mestre.${cost}`;
}

function prototypeTest(project, state, isGM) {
  const timing = !state.rest || state.lastPrototype === state.rounds
    ? "Após o próximo descanso longo" : "Após este descanso longo";
  const test = project.special
    ? `${isGM ? "você" : "o mestre"} deve clicar em “Testar protótipo” dentro do laboratório e gastar o primeiro pergaminho do mesmo círculo.`
    : `você pode clicar em “Testar protótipo”${project.level > 0
      ? " e gastar um espaço de magia disponível do mesmo círculo ou maior" : ""}.`;
  const exceptions = [];
  if (state.modules?.dummy) exceptions.push("O Boneco de Provas dispensa o d6 dentro do laboratório.");
  if (state.modules?.mind && !project.used?.reviser) exceptions.push("Você pode pedir à Revisora para dispensar o d6 uma vez por projeto.");
  return [`${timing}, ${test}`, "O teste pode ser feito uma vez por descanso longo.",
    "Um 1 no d6 causa uma complicação.", ...exceptions].join(" ");
}

function taskBlockers(project, state, facts, blockers) {
  const tasks = Object.values(state.tasks ?? {}).filter(task => task.projectId === project.id && task.blocking);
  for (const task of tasks) blockers.push(`Pendência que bloqueia o projeto — ${task.title ?? "resolva a pendência na aba Pendências."}`);
  return tasks.map(task => taskGuide(task, state, facts));
}

function startGuide(project, state, facts, terms, site, blockers) {
  const paused = project.status === "paused";
  const now = paused ? "A pesquisa está pausada. Os pontos foram preservados." : "O mestre aprovou a proposta.";
  const tier = TIERS[state.tier - 1];
  const neededTier = TIERS.findIndex(entry => project.level <= entry.max);
  const other = state.projects?.[state.active];
  const canStart = facts.canCast !== false || project.special || project.exception;
  if (state.active) blockers.push(other && other.id !== project.id
    ? `Outro projeto está ativo (${other.source?.name ?? "sem nome"}).`
    : "Já há um projeto ativo.");
  const tierBlocked = tier && project.level > tier.max;
  if (tierBlocked) blockers.push(`O laboratório de tier ${state.tier} só permite magias até o ${tier.max}º círculo.`);
  if (!canStart) blockers.push("Você ainda não consegue conjurar magias desse círculo.");

  if (site) return { now, next: site.next, waiting: site.waiting };
  if (state.active) return { now, next: "Você deve clicar em “Pausar” no projeto ativo para liberar a pesquisa.", waiting: "player" };
  if (tierBlocked) {
    const upgrade = TIERS[neededTier];
    const building = state.works?.some(work => work.kind === "tier");
    return {
      now, next: upgrade && building ? `A obra avança a cada descanso longo. A pesquisa exige o tier ${neededTier + 1}.`
        : upgrade ? `Você precisa ampliar o laboratório ao tier ${neededTier + 1}. Comece em “Iniciar ${TIERS[state.tier].name}”.`
          : "Aguarde até ter um laboratório compatível com o círculo da magia.",
      waiting: building ? "rest" : "player"
    };
  }
  if (!canStart) return { now, next: "Você poderá iniciar ou retomar quando puder conjurar magias desse círculo.", waiting: "player" };
  if (paused) return { now, next: "Você pode clicar em “Retomar” assim que o laboratório estiver disponível. Os custos iniciais já foram pagos.", waiting: "player" };

  const cost = terms && Math.max(0, terms.project + terms.catalysts - (project.credit ?? 0));
  const payment = cost === undefined ? "confirmar o custo da pesquisa" : `confirmar o pagamento de ${po(cost)}`;
  const special = project.special ? " O pagamento inclui os catalisadores. Você ainda vai precisar de dois pergaminhos do mesmo círculo, um para o teste supervisionado e outro para a conclusão." : "";
  return { now, next: `Você pode clicar em “Iniciar e pagar” para ${payment}.${special}`, waiting: "player" };
}

function activeGuide(project, state, facts, terms, needsPrototype, site, blockers) {
  const now = needsPrototype ? "A pesquisa chegou à metade e precisa do teste supervisionado do protótipo."
    : terms ? `Você tem ${project.points ?? 0} de ${terms.goal} pontos de pesquisa.` : "A pesquisa está em andamento.";
  const tasks = taskBlockers(project, state, facts, blockers);
  const nextRest = !state.rest || state.lastPrototype === state.rounds;
  if (needsPrototype) {
    blockers.push("O mestre precisa testar o protótipo antes de a pesquisa continuar.");
    if (nextRest) blockers.push("O teste de protótipo só estará disponível após o próximo descanso longo.");
  }

  const insomnia = state.rest && state.insomnia === state.rounds;
  if (!needsPrototype) {
    if (!state.rest || state.rest.closed) blockers.push("Não há uma oportunidade de pesquisa aberta após um descanso longo.");
    else if (state.rest.personal) blockers.push("O turno normal após este descanso longo já foi usado.");
    if (insomnia) blockers.push("A Insônia Arcana impede a pesquisa pessoal após este descanso longo.");
  }

  if (site) return { now, next: site.next, waiting: site.waiting };
  if (tasks.length) return { now, next: tasks[0].what, waiting: tasks[0].who };
  if (needsPrototype) {
    return {
      now, next: `${prototypeTest(project, state, facts.isGM)} ${scrollOrder(terms)}`,
      waiting: nextRest ? "rest" : "gm"
    };
  }
  const hours = state.modules?.hourglass ? 2 : 4;
  const normal = `clique em “Realizar turno” quando tiver ${hours} horas de acesso ao laboratório.`;
  if (!state.rest || state.rest.closed || insomnia || state.rest.personal) {
    let next = `Após o próximo descanso longo, ${normal}`;
    if (!state.rest?.closed && state.rest?.personal && !insomnia && state.modules?.dream && !state.rest.dream) {
      next = "Você pode clicar em “Usar o Altar” após este descanso longo se dormiu ou meditou no laboratório e respeitou o intervalo de 7 dias. " + next;
    }
    if (insomnia && !state.rest.closed && !state.rest.personal && state.modules?.automaton && !state.automatonJammed) {
      next += " Você também pode clicar em “Encerrar oportunidade” após este descanso longo para o Autômato tentar pesquisar.";
    }
    return { now, next, waiting: "rest" };
  }
  return { now, next: `A oportunidade após este descanso longo está aberta. Você pode clicar em “Realizar turno” quando tiver ${hours} horas de acesso ao laboratório.`, waiting: "player" };
}

function completedGuide(project, state, facts, site, blockers) {
  const entry = state.grim?.[project.id];
  const now = "A pesquisa foi concluída. A fórmula foi registrada no Grimório.";
  if (state.grim && !entry) {
    return { now: "A pesquisa foi concluída, mas a fórmula está ausente do Grimório.",
      next: "A troca exige uma fórmula registrada no Grimório.", waiting: "none" };
  }
  if (site) return { now, next: site.next, waiting: site.waiting };
  if (entry?.inaccessible ?? project.special) {
    const use = "Você pode usar “Ensinar a um aliado” para escolher um aliado apto ou “Encomendar pergaminho” no Grimório.";
    if (facts.canCast) {
      return { now, next: gmAction(facts.isGM, "Corrigir estado", `para liberar a fórmula para troca após um descanso longo. ${use}`), waiting: "gm" };
    }
    return { now, next: use, waiting: "player" };
  }
  if (facts.canCast === false) {
    blockers.push("Você ainda não pode conjurar o círculo da fórmula.");
    return { now, next: "Quando puder conjurar esse círculo, você poderá usar “Trocar magia” após um descanso longo.", waiting: "player" };
  }
  const mustWait = !state.rest || state.rest.swap;
  if (mustWait) blockers.push(state.rest?.swap ? "A troca após este descanso longo já foi usada." : "A primeira troca exige um descanso longo.");
  const when = mustWait ? "Após o próximo descanso longo" : "Após este descanso longo";
  const requirement = project.level === 0 ? "Escolha outro truque."
    : project.level >= 6 ? "Escolha uma magia preparada ou um Arcano Místico do mesmo círculo."
      : "Escolha uma magia preparada para substituir.";
  const prior = project.level === 0 ? "O truque anterior sai da ficha." :
    "Uma magia de preparo fica na ficha sem preparo. Para magias de pacto ou de outras formas sem preparo, o mestre faz a troca e a magia sai da ficha.";
  return {
    now, next: `${when}, clique em “Trocar magia” no Grimório. ${requirement} ${prior} A cópia fica em Magias substituídas e você pode usar “Desfazer troca”.`,
    waiting: mustWait ? "rest" : "player"
  };
}

export function projectGuide(project, state, facts = {}) {
  const { status } = project;
  const terms = status === "approved" && Number.isInteger(project.level)
    ? projectTerms({ ...project, school: project.source?.system?.school ?? project.approvedSchool, modules: state.modules ?? {} })
    : project.terms;
  const needsPrototype = Boolean(project.special && terms && !project.tested && project.points >= Math.ceil(terms.goal / 2));
  const steps = timeline(project, terms, needsPrototype);
  const blockers = [];
  const site = ["approved", "paused", "active", "ready", "completed"].includes(status) ? labAccess(state, facts.isGM) : null;
  if (site) blockers.push(site.blocker);
  let guide;

  switch (status) {
    case "submitted":
      guide = {
        now: project.credit === undefined ? "A proposta foi enviada para revisão." : "O projeto voltou para revisão de custos. O valor já pago virou crédito.",
        next: gmAction(facts.isGM, "Revisar", "para aprovar, pedir alterações ou rejeitar a proposta."), waiting: "gm"
      };
      break;
    case "changes":
      guide = {
        now: "O mestre pediu alterações na proposta.",
        next: "Você pode clicar em “Revisar rascunho”, fazer as alterações e clicar em “Enviar ao mestre”.", waiting: "player"
      };
      break;
    case "rejected":
      guide = {
        now: "O mestre rejeitou a proposta.",
        next: "Você pode clicar em “Criar proposta” para enviar outra criação ou em “Pesquisar magia existente” para começar outra pesquisa.", waiting: "player"
      };
      break;
    case "approved":
    case "paused":
      guide = startGuide(project, state, facts, terms, site, blockers);
      break;
    case "active":
      guide = activeGuide(project, state, facts, terms, needsPrototype, site, blockers);
      break;
    case "finalReview":
      guide = {
        now: "Você atingiu a meta de pesquisa. A criação aguarda aprovação final.",
        next: gmAction(facts.isGM, "Revisar", "para decidir sobre a versão final.") + (facts.isGM
          ? " Se o círculo, a escola ou o regime de pesquisa mudou, use “Reabrir custos”."
          : " Você pode sugerir alterações em “Ajuste final”."),
        waiting: "gm"
      };
      break;
    case "finalChanges":
      guide = {
        now: "O mestre pediu alterações finais na criação.",
        next: "Você deve clicar em “Ajuste final”, fazer as alterações e clicar em “Enviar ao mestre”. O mestre volta a revisar a criação.",
        waiting: "player"
      };
      break;
    case "ready": {
      const tasks = taskBlockers(project, state, facts, blockers);
      const now = "A pesquisa está pronta para concluir.";
      if (site) guide = { now, next: site.next, waiting: site.waiting };
      else if (tasks.length) guide = { now, next: tasks[0].what, waiting: tasks[0].who };
      else guide = {
        now, next: project.special
          ? `Você pode clicar em “Concluir” e gastar o segundo pergaminho do mesmo círculo para registrar a fórmula no Grimório. ${scrollOrder(terms)}`
          : "Você pode clicar em “Concluir” agora para registrar a fórmula no Grimório.",
        waiting: "player"
      };
      break;
    }
    case "completed":
      guide = completedGuide(project, state, facts, site, blockers);
      break;
    default:
      guide = { now: "A fase do projeto é desconhecida.", next: "Confira o registro do projeto com o mestre.", waiting: "none" };
  }

  if (project.creation && prototypeStatuses.includes(status) && !state.destroyed && state.tier) {
    if (!project.special && project.prototype && !project.tested) {
      guide.next += ` ${prototypeTest(project, state, facts.isGM)}`;
    } else if (status === "active" && terms && !project.prototype && !needsPrototype) {
      const halfway = Math.ceil(terms.goal / 2);
      guide.now += project.special
        ? ` Com ${halfway} pontos, o mestre terá de testar o protótipo antes de você continuar a pesquisa.`
        : ` O protótipo fica disponível com ${halfway} pontos.`;
    }
    if (project.special && (status === "active" || status === "paused")) {
      if (!project.tested && status === "paused" && needsPrototype) guide.next += ` ${prototypeTest(project, state, facts.isGM)}`;
      if (!project.tested && !needsPrototype) {
        guide.next += " Separe um pergaminho do mesmo círculo para o teste supervisionado e outro para a conclusão.";
      }
      if (status === "paused" || !needsPrototype) guide.next += ` ${scrollOrder(terms)}`;
    }
  }
  if (project.note) guide.now += " Veja a mensagem do mestre abaixo.";
  return { steps, ...guide, blockers };
}

export function orderGuide(order, { isGM } = {}) {
  const { kind, status } = order;
  switch (status) {
    case "awaiting":
      if (kind === "rehearsal") return {
        now: "Os pergaminhos de ensaio já foram pagos. A entrega aguarda o mestre.",
        next: gmAction(isGM, "Confirmar entrega", "quando os pergaminhos estiverem disponíveis. Eles entram na ficha e só podem ser usados no laboratório."),
        waiting: "gm"
      };
      return {
        now: kind === "teach" ? "O pedido de ensino aguarda custo e prazo." : "A encomenda de pergaminho aguarda custo e prazo.",
        next: gmAction(isGM, "Definir custo e prazo", "para cobrar o valor combinado e registrar as condições da entrega."),
        waiting: "gm"
      };
    case "inProgress":
      return {
        now: `A transcrição já foi paga. ${order.remaining === 1 ? "Falta 1 hora" : `Faltam ${order.remaining} horas`} de trabalho.`,
        next: "Enquanto a magia estiver preparada ou conhecida, clique em “Registrar horas” e confirme os materiais exigidos. Registre até 8 horas por dia da campanha, dentro do saldo da transcrição.",
        waiting: "player"
      };
    case "ready":
      return {
        now: "As horas de transcrição foram registradas.",
        next: gmAction(isGM, "Confirmar entrega", "para colocar o pergaminho na ficha. Se a magia consumir um componente, selecione o item ou confirme o gasto na mesa."),
        waiting: "gm"
      };
    case "scheduled":
      return {
        now: "O custo foi acertado e o prazo de entrega foi registrado.",
        next: gmAction(isGM, "Confirmar entrega", kind === "teach"
          ? "no prazo combinado, se o aliado ainda estiver apto a receber a magia."
          : "no prazo combinado para colocar o pergaminho na ficha."),
        waiting: "gm"
      };
    case "delivered":
      return {
        now: kind === "teach" ? "A magia foi adicionada à ficha do aliado." : "A entrega foi confirmada. O pergaminho foi adicionado à ficha.",
        next: kind === "rehearsal" ? "Você pode usar o pergaminho de ensaio dentro do laboratório. Ele não pode ser vendido."
          : "Nenhuma ação adicional é necessária nesta encomenda.",
        waiting: "none"
      };
    default:
      return { now: "A fase da encomenda é desconhecida.", next: "Confira o registro da encomenda com o mestre.", waiting: "none" };
  }
}

function complicationEffect(result, state) {
  const [name, rule] = COMPLICATIONS[result] ?? ["Complicação", "Aplique o resultado rolado."];
  let effect = rule;
  if (result === 1 && state.modules?.containment) effect += " A Câmara de Contenção Rúnica reduz o dano à metade.";
  if (result === 2) effect = "Abre uma pendência. Você deve pagar a reposição dos componentes ou perder até 2 pontos.";
  if (result === 4 && state.modules?.containment) effect += " A Câmara anula o Eco com uma salvaguarda de Constituição CD 15 com vantagem.";
  if (result === 6) effect = "Você fica sem pesquisa pessoal após o próximo descanso longo.";
  return `${name}. ${effect}`;
}

export function taskGuide(task, state, { isGM } = {}) {
  const choices = {};
  let action;
  switch (task.type) {
    case "components": {
      const percent = state.modules?.distiller ? 10 : 25;
      const cost = state.projects?.[task.projectId]?.terms?.project;
      const amount = cost === undefined ? "" : ` (${po(Math.round(cost * (percent / 100) * 100) / 100)})`;
      action = "para decidir como lidar com os componentes arruinados.";
      choices.pay = `Você paga ${percent}% do custo do projeto${amount} e mantém os pontos.`;
      choices.lose = "Você perde 2 pontos, até o mínimo de 0. Se a pesquisa já tinha atingido a meta, ela volta à fase de pesquisa.";
      break;
    }
    case "repeat":
      action = "para decidir o que fazer com o teste falho.";
      choices.keep = "Você mantém a falha e resolve as consequências do teste original.";
      if (state.modules?.shelf) choices.reroll = "Você usa a Estante Sussurrante uma vez neste projeto. Repita o teste com a vantagem original, se houver, e use o novo resultado.";
      break;
    case "vizier":
      action = "para decidir se a falha vira um ponto de pesquisa.";
      choices.keep = "Você mantém a falha sem ganhar pontos por ela.";
      if (state.servant >= 3) choices.point = "Você usa o Vizir Primordial uma vez neste projeto e ganha 1 ponto, até a meta.";
      break;
    case "complication":
      action = "para decidir se mantém a complicação rolada.";
      choices.keep = complicationEffect(task.result, state);
      if (state.servant >= 2) choices.reroll = "Você usa o Acólito Elemental uma vez neste projeto. Role outra complicação e depois escolha qual dos dois resultados aplicar.";
      break;
    case "chooseComplication":
      action = "para escolher qual das duas complicações aplicar.";
      choices.first = complicationEffect(task.result, state);
      choices.second = complicationEffect(task.second, state);
      break;
    default: {
      const description = {
        favor: "para registrar como o favor exigido pela entidade foi resolvido e liberar a pesquisa.",
        echo: task.triggered ? "para registrar o efeito estranho do Eco Instável." : "para registrar como será tratado o Eco Instável da próxima magia.",
        escape: "para registrar o que aconteceu com o experimento que escapou.",
        archive: "para interpretar a consulta à Arquivista e registrar a resposta."
      }[task.type] ?? "para descrever como a pendência foi resolvida.";
      return { who: "gm", what: gmAction(isGM, "Resolver", description), choices };
    }
  }
  return { who: "player", what: `Você deve clicar em “Resolver” ${action}`, choices };
}
