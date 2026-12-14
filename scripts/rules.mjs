export const TIERS = [
  { name: "Estudo Rúnico", max: 3, cost: 1250, rests: 1, bonus: 0 },
  { name: "Câmara dos Círculos", max: 5, cost: 2000, rests: 3, bonus: 2 },
  { name: "Sanctum Arcano", max: 9, cost: 5000, rests: 3, bonus: 3 }
];

export const RESEARCH = [
  [2, 20], [2, 40], [3, 100], [3, 200], [4, 500],
  [5, 1000], [6, 2000], [7, 3000], [8, 5000], [10, 7500]
];

export const BALANCE = [
  ["1d10", "1d6"], ["2d10", "2d6"], ["3d10", "4d6"], ["5d10", "6d6"], ["6d10", "7d6"],
  ["8d10", "8d6"], ["10d10", "11d6"], ["11d10", "12d6"], ["12d10", "13d6"], ["15d10", "14d6"]
];

export const SCROLL_2024 = [
  [1, 15], [1, 25], [3, 100], [5, 150], [10, 1000], [25, 1500]
];

export const MODULES = {
  dummy: { name: "Boneco de Provas", tier: 1, cost: 500, rests: 1, rule: "Dentro do laboratório, o teste de protótipo dispensa o d6 de complicação." },
  archmage: { name: "Grimório de um Arquimago Caído", tier: 1, cost: 500, rests: 1, item: "Grimório", rule: "O mestre escolhe duas escolas. Projetos dessas escolas exigem 1 ponto a menos, com mínimo de 1." },
  containment: { name: "Câmara de Contenção Rúnica", tier: 1, cost: 600, rests: 1, rule: "Reduz à metade o dano da Explosão Arcana. Rerrola Explosão ou Fuga uma vez. Anula Eco com salvaguarda de Constituição CD 15 com vantagem." },
  shelf: { name: "Estante Sussurrante", tier: 1, cost: 700, rests: 1, rule: "Uma vez por projeto, repete um teste falho e usa o novo resultado." },
  hourglass: { name: "Ampulheta de Fluxo Astral", tier: 2, cost: 800, rests: 1, rule: "O turno de pesquisa dura 2 horas." },
  vault: { name: "Cofre de Fórmulas", tier: 2, cost: 900, rests: 1, rule: "Recupera o Grimório e os pontos após remontar o laboratório destruído." },
  dream: { name: "Altar do Sonho Lúcido", tier: 2, cost: 1000, rests: 1, item: "Fragmento de Pedra Onírica", rule: "Uma vez a cada 7 dias, concede um turno adicional durante um descanso longo dormindo ou meditando no laboratório." },
  table: { name: "Mesa do Colaborador", tier: 2, cost: 1000, rests: 1, rule: "Uma vez a cada 7 dias, um aliado conjurador presente concede vantagem em um turno." },
  desk: { name: "Escrivaninha de Transcrição", tier: 2, cost: 1200, rests: 2, rule: "Inscreve pergaminhos de magias conjuráveis do Grimório até 5º círculo em metade do tempo e por 75% do custo." },
  distiller: { name: "Destilador de Essência", tier: 2, cost: 1500, rests: 2, rule: "Reduz em 20% a parcela do projeto. Componentes Arruinados cobra 10% em vez de 25%." },
  automaton: { name: "Autômato Escriba", tier: 2, cost: 1500, rests: 2, item: "Núcleo de Golem", rule: "Na oportunidade sem pesquisa pessoal, testa d20 + tier. Sucesso dá 1 ponto. Um 1 natural trava o aparelho até gastar um turno para repará-lo." },
  forge: { name: "Forja Primordial", tier: 2, cost: 2000, rests: 2, item: "Núcleo Elemental", rule: "Na criação, aumenta um passo os dados de dano compatível, até d12, ou acrescenta um efeito menor aprovado. Terra: concussão. Ar: elétrico ou trovejante. Fogo: ígneo. Água: gélido ou ácido." },
  martial: { name: "Forja de Catalisadores Marciais", tier: 2, cost: 2000, rests: 2, rule: "Gasta um espaço após o descanso para infundir uma arma ou armadura com magia conjurável do Grimório até 3º. Um uso com tempo, CD e ataque da magia; concentração do aliado. Uma infusão, válida até o próximo descanso longo do criador." },
  lens: { name: "Lente de Observação Planar", tier: 3, cost: 3000, rests: 3, rule: "Escolha outra lista de classe. Pesquisa dessa lista tem custo normal." },
  mind: { name: "Mente Arcana", tier: 3, cost: 4000, rests: 3, item: "Cristal de memória", rule: "Conselheira concede vantagem uma vez por projeto. Revisora dispensa o d6 de um teste de protótipo por projeto. Arquivista faz uma consulta de Arcanismo +10 uma vez por descanso; o mestre interpreta o conhecimento registrado." }
};

export const SERVANT = [
  { name: "Fagulha", cost: 300, rests: 1, rule: "+1 em testes de pesquisa." },
  { name: "Acólito Elemental", cost: 1000, rests: 2, rule: "Uma vez por projeto, rerrola uma complicação e escolhe o resultado." },
  { name: "Vizir Primordial", cost: 3000, rests: 3, rule: "Uma vez por projeto, transforma uma falha em 1 ponto de pesquisa." }
];

export const COMPLICATIONS = [
  null,
  ["Explosão Arcana", "Sofra 1d6 de dano de energia por círculo, com mínimo de 1d6."],
  ["Componentes Arruinados", "Pague 25% do custo do projeto ou perca 2 pontos. Com Destilador, pague 10%."],
  ["Atenção Indesejada", "Uma entidade exige um favor antes de a pesquisa continuar."],
  ["Eco Instável", "O mestre define um efeito estranho para a próxima magia."],
  ["Fuga Experimental", "Algo escapa do experimento e passa a viver no espaço."],
  ["Insônia Arcana", "O personagem não pode pesquisar na próxima oportunidade." ]
];

export const ELEMENT_DAMAGE = {
  terra: ["bludgeoning"], ar: ["lightning", "thunder"], fogo: ["fire"], água: ["cold", "acid"]
};

export const RULES = {
  build: "O laboratório exige um espaço extradimensional acessível, respirável e capaz de guardar equipamentos. A montagem acompanha descansos longos e permite aventuras. Cada tier exige o anterior. Com um novo recipiente, remonte o laboratório destruído em um descanso longo e sem custo.",
  research: "Um projeto ativo por vez. Após cada descanso longo, realize um turno opcional de 4 horas no laboratório. O turno deve caber no acesso e não faz parte do descanso. CD 12 + círculo. Sucesso vale 1 ponto ou 2 ao superar a CD em 5. Um 1 natural causa complicação. Pausar preserva os pontos.",
  create: "Uma criação inédita custa 150% e requer 2 pontos a mais. Na metade surge um protótipo. Teste no máximo uma vez por descanso longo. Com 1 no d6 ocorre uma complicação. Na conclusão, mestre e jogador podem fazer o ajuste final.",
  special: "Criação acima do círculo conjurável ou fora da tradição tem CD +2. Pague catalisadores no início. Use dois pergaminhos do mesmo círculo: o primeiro no teste supervisionado do protótipo, o segundo na conclusão. Pergaminhos de ensaio só funcionam no laboratório e não podem ser vendidos.",
  grim: "Ao concluir, a fórmula entra no Grimório. Após um descanso longo, escolha uma troca compatível. A partir do 6º círculo, troque uma magia preparada ou um Arcano Místico do mesmo círculo. A fórmula que ainda não pode ser aprendida pode ser ensinada a aliado apto ou usada para encomendar pergaminhos.",
  servant: "Exclusivo de bruxos do Gênio. O Servo vive na lâmpada, não luta e não sai. As formas são cumulativas. Remonta-se com o laboratório sem custo. Dao: Seixo. Djinni: Zéfiro. Efreeti: Brasa. Marid: Maré."
};

export function projectTerms({ level, creation, special, foreign, school, lists = [], modules }) {
  const [basePoints, baseCost] = RESEARCH[level];
  let project = baseCost * (creation || special ? 1.5 : 1);
  if (foreign && !special && !lists.includes(modules.lens?.list)) project *= 2;
  if (modules.distiller) project *= 0.8;
  return {
    goal: Math.max(1, basePoints + (creation ? 2 : 0) - (modules.archmage?.schools?.includes(school) ? 1 : 0)),
    project: Math.round(project * 100) / 100,
    catalysts: special ? baseCost * 0.3 : 0,
    scroll: special ? baseCost * 0.1 : 0,
    dc: 12 + level + (special ? 2 : 0)
  };
}

export function researchPoints(total, dc) {
  return total >= dc + 5 ? 2 : Number(total >= dc);
}

export function gradeUpgradeKey(kind, level) {
  return `${kind}:${level}`;
}

export function reversibleUpgrades(state) {
  const upgrades = state.works.filter(work => work.kind !== "restore").map(work => {
    const { kind } = work;
    const level = ["tier", "servant"].includes(kind) ? state[kind] + 1 : null;
    const key = level ? gradeUpgradeKey(kind, level) : kind;
    const rule = kind === "tier" ? TIERS[level - 1] : kind === "servant" ? SERVANT[level - 1] : MODULES[kind];
    return { id: `work:${key}`, key, kind, level, work, rule, label: `${work.name} (em construção)` };
  }).filter(upgrade => upgrade.rule);

  for (const [kind, rule] of Object.entries(MODULES)) {
    if (Object.hasOwn(state.modules, kind)) upgrades.push({ id: kind, key: kind, kind, rule, label: rule.name });
  }
  for (const [kind, rules, minimum] of [["tier", TIERS, 2], ["servant", SERVANT, 1]]) {
    const level = state[kind];
    if (level < minimum || !rules[level - 1]) continue;
    const rule = rules[level - 1];
    const key = gradeUpgradeKey(kind, level);
    upgrades.push({ id: key, key, kind, level, rule, label: rule.name });
  }
  return upgrades;
}

export function emptyLab() {
  return { tier: 0, site: "", destroyed: false, works: [], modules: {}, servant: 0,
    rounds: 0, projects: {}, grim: {}, tasks: {}, used: {}, orders: {}, history: [], receipts: [], upgradeRecords: {}, swaps: {} };
}
