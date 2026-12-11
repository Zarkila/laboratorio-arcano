import assert from "node:assert/strict";
import { test } from "node:test";
import { BALANCE, MODULES, RESEARCH, SCROLL_2024, SERVANT, TIERS, emptyLab, projectTerms, researchPoints } from "../scripts/rules.mjs";

test("tabelas do PDF", () => {
  assert.equal(RESEARCH.length, 10);
  assert.equal(BALANCE.length, 10);
  assert.equal(Object.keys(MODULES).length, 15);
  assert.equal(SERVANT.length, 3);
  assert.deepEqual(TIERS.map(t => [t.max, t.cost, t.rests, t.bonus]), [[3, 1250, 1, 0], [5, 2000, 3, 2], [9, 5000, 3, 3]]);
  assert.equal(SCROLL_2024.length, 6);
});

test("pesquisa existente e de outra lista, com Lente e Destilador", () => {
  const base = { level: 3, foreign: true, school: "evo", lists: ["class:wizard"] };
  assert.deepEqual(projectTerms({ ...base, modules: {} }), { goal: 3, project: 400, catalysts: 0, scroll: 0, dc: 15 });
  assert.deepEqual(projectTerms({ ...base, modules: { lens: { list: "class:wizard" }, distiller: {} } }),
    { goal: 3, project: 160, catalysts: 0, scroll: 0, dc: 15 });
});

test("criação especial usa as parcelas da tabela uma vez", () => {
  const base = { level: 9, creation: true, special: true, foreign: true, school: "evo", modules: {} };
  assert.deepEqual(projectTerms(base), { goal: 12, project: 11250, catalysts: 2250, scroll: 750, dc: 23 });
  const modules = { distiller: {}, archmage: { schools: ["evo", "abj"] } };
  assert.deepEqual(projectTerms({ ...base, modules }), { goal: 11, project: 9000, catalysts: 2250, scroll: 750, dc: 23 });
});

test("pontos mínimos, margens de sucesso e estado inicial independente", () => {
  assert.equal(projectTerms({ level: 0, school: "abj", modules: { archmage: { schools: ["abj"] } } }).goal, 1);
  assert.deepEqual([11, 12, 16, 17].map(t => researchPoints(t, 12)), [0, 1, 1, 2]);
  const one = emptyLab();
  one.projects.example = {};
  assert.deepEqual(emptyLab().projects, {});
});

test("cobrança em moedas da ficha preserva o valor exato do troco", async () => {
  globalThis.foundry = { applications: { api: {
    ApplicationV2: class {},
    HandlebarsApplicationMixin: Base => Base
  } } };
  const { chargeCoins } = await import("../scripts/storage.mjs");
  assert.deepEqual(chargeCoins({ pp: 1, gp: 0, ep: 0, sp: 0, cp: 0 }, 1.25), {
    pp: 0, gp: 8, ep: 0, sp: 7, cp: 5
  });
  assert.deepEqual(chargeCoins({ gp: 10, sp: 7 }, 1.5), {
    pp: 0, gp: 9, ep: 0, sp: 2, cp: 0
  });
  assert.throws(() => chargeCoins({ gp: 1 }, 1.01), /disponíveis/);
});
