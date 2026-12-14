import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const home = os.homedir();
const app = process.env.ARCANO_FOUNDRY_APP ?? path.join(home, "Downloads/FoundryVTT-Linux-14.371/resources/app");
const live = process.env.ARCANO_FOUNDRY_DATA ?? path.join(home, ".local/share/FoundryVTT");
const port = Number(process.env.ARCANO_TEST_PORT ?? process.env.CB_E2E_PORT ?? 30001);
assert.ok(port !== 30000 && port >= 1024 && port <= 65535);
const sibling = path.resolve(root, "../A Casa Bancaria/package.json");
const require = createRequire(fs.existsSync(sibling) ? sibling : import.meta.url);
const { chromium } = require("playwright");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arcano-e2e-"));
const origin = `http://127.0.0.1:${port}`;
const modules = ["lib-wrapper", "plutonium", "casa-bancaria", "laboratorio-arcano"];

for (const folder of ["Config", "Data/systems", "Data/modules", "Data/worlds"]) fs.mkdirSync(path.join(dir, folder), { recursive: true });
fs.copyFileSync(path.join(live, "Config/license.json"), path.join(dir, "Config/license.json"));
fs.writeFileSync(path.join(dir, "Config/options.json"), JSON.stringify({ port, upnp: false, telemetry: false, hotReload: false }));
const copy = (source, target) => fs.cpSync(source, target, { recursive: true, dereference: true });
copy(path.join(live, "Data/systems/dnd5e"), path.join(dir, "Data/systems/dnd5e"));
for (const id of modules.slice(0, -1)) copy(path.join(live, "Data/modules", id), path.join(dir, "Data/modules", id));
const release = path.join(dir, "Data/arcano-release");
fs.mkdirSync(release);
const bundled = spawnSync("zip", ["-q", "-r", path.join(release, "module.zip"), "module.json", "scripts", "templates", "styles"], { cwd: root });
assert.equal(bundled.status, 0, bundled.stderr?.toString());
const manifest = JSON.parse(fs.readFileSync(path.join(root, "module.json")));
fs.writeFileSync(path.join(release, "module.json"), JSON.stringify({
  ...manifest, manifest: `${origin}/arcano-release/module.json`, download: `${origin}/arcano-release/module.zip`
}));

let imported;
const fromCampaign = path.join(live, "Data/worlds/areias-da-perdicao/data/actors");
if (fs.existsSync(fromCampaign)) {
  const dbPath = path.join(dir, "sample-actors");
  copy(fromCampaign, dbPath);
  const { ClassicLevel } = require(path.join(app, "node_modules/classic-level"));
  const db = new ClassicLevel(dbPath, { createIfMissing: false, valueEncoding: "json" });
  for await (const [, sale] of db.iterator()) {
    if (sale.type === "spell" && sale.name === "Life Transference" && sale.flags?.plutonium && sale._stats?.systemVersion === "6.1.2") {
      imported = sale;
      break;
    }
  }
  await db.close();
}

const log = fs.openSync(path.join(dir, "server.log"), "a");
const server = spawn(process.execPath, [path.join(app, "main.mjs"), `--dataPath=${dir}`, `--port=${port}`, "--noupdate"], { cwd: app, stdio: ["ignore", log, log] });
fs.closeSync(log);
let browser;
const errors = [];
try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null || attempt >= 80) throw new Error(fs.readFileSync(path.join(dir, "server.log"), "utf8").slice(-3000));
    if (await fetch(origin, { redirect: "manual" }).catch(() => null)) break;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  browser = await chromium.launch({ headless: true });
  const viewport = { width: 1600, height: 1000 };
  const page = await browser.newPage({ viewport });
  const consoleErrors = [];
  page.on("console", message => {
    if (["error", "warning"].includes(message.type()) && /laboratorio-arcano|descanso.*laborat|mestre ativo/i.test(message.text())) {
      consoleErrors.push(message.text());
      console.log("Mensagem do módulo no cliente do mestre:", message.text());
    }
  });
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(`${origin}/setup`);
  const post = (route, data) => page.evaluate(async ([route, data]) => {
    const result = await fetch(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    return { ok: result.ok, json: await result.json() };
  }, [route, data]);
  const installed = await post("/setup", {
    action: "installPackage", type: "module", manifest: process.env.ARCANO_MANIFEST ?? `${origin}/arcano-release/module.json`
  });
  assert.ok(installed.ok && !installed.json.error, JSON.stringify(installed));
  const moduleManifest = path.join(dir, "Data/modules/laboratorio-arcano/module.json");
  for (let i = 0; i < 100 && !fs.existsSync(moduleManifest); i++) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(fs.existsSync(moduleManifest), "Foundry não instalou o módulo pelo manifest de teste.");
  console.log("Instalação pelo manifest concluída no Foundry de teste.");
  const created = await post("/create", { action: "createWorld", id: "arcano-test", title: "Arcano Teste", system: "dnd5e" });
  assert.ok(created.ok && !created.json.error, JSON.stringify(created));
  const launched = await post("/setup", { action: "launchWorld", world: "arcano-test" });
  assert.ok(launched.ok && !launched.json.error, JSON.stringify(launched));
  await page.goto(`${origin}/join`);
  const option = page.locator("select[name=userId] option", { hasText: "Gamemaster" }).first();
  await page.selectOption("select[name=userId]", await option.getAttribute("value"));
  await page.click("button[name=join]");
  await page.waitForFunction(() => window.game?.ready);
  await page.evaluate(async ids => {
    const configuration = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    for (const id of ids) configuration[id] = true;
    await game.settings.set("core", "moduleConfiguration", configuration);
  }, modules);
  await page.reload();
  await page.waitForFunction(() => window.game?.ready && game.modules.get("laboratorio-arcano")?.api);
  const result = await page.evaluate(async imported => {
    const actor = await Actor.implementation.create({ name: "Pesquisadora", type: "character", system: { currency: { gp: 2000 } } });
    const api = game.modules.get("laboratorio-arcano").api;
    const { command, readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const [player] = await User.implementation.createDocuments([{ name: "Aprendiz", role: CONST.USER_ROLES.PLAYER }]);
    await actor.update({ [`ownership.${player.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
    await actor.createEmbeddedDocuments("Item", [{ type: "spell", name: "Truque Inicial",
      system: { level: 0, school: "evo", method: "atwill", description: { value: "<p>Truque.</p>" } }
    }]);
    await api.open(actor);
    await command(actor, "build", { kind: "tier", confirmSite: true, site: "Lâmpada" });
    await actor.longRest({ dialog: false, chat: true, advanceTime: false });
    let state;
    const restDeadline = Date.now() + 14000;
    while (Date.now() < restDeadline) {
      state = readLab(actor);
      if (state.tier === 1) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const { createSpell } = await import("/modules/laboratorio-arcano/scripts/spells.mjs");
    const spell = await createSpell({
      type: "spell", name: "Chama de Ensaio", system: { level: 1, school: "evo",
        description: { value: "<p>Uma chama de teste.</p>" }, activities: {
          SaveActivity0001: { _id: "SaveActivity0001", type: "save", save: { ability: ["dex"] }, damage: { onSave: "half", parts: [{ number: 2, denomination: 6, types: ["fire"] }] } }
        } }
    });
    await actor.update({ "system.spells.spell1.override": 2, "system.spells.spell1.value": 2 });
    const spellData = spell.toObject();
    delete spellData._id;
    spellData.system.method = "spell";
    spellData.system.prepared = 1;
    const [castable] = await actor.createEmbeddedDocuments("Item", [spellData]);
    const activity = castable.system.activities.get("SaveActivity0001");
    const used = await activity.use({
      consume: { spellSlot: true }, spell: { slot: "spell1" }, subsequentActions: false
    }, { configure: false });
    if (!used || actor.system.spells.spell1.value !== 1) throw new Error("O dnd5e não consumiu exatamente um espaço de magia.");
    if (imported) {
      const { spellSource } = await import("/modules/laboratorio-arcano/scripts/spells.mjs");
      const original = new Item.implementation(imported);
      const persisted = original.toObject();
      const copied = await createSpell(spellSource(original));
      if (copied.system.activities.size !== original.system.activities.size ||
          JSON.stringify(original.toObject()) !== JSON.stringify(persisted)) {
        throw new Error("A cópia da magia importada não preservou as atividades ou alterou a origem.");
      }
    }
    return {
      gold: actor.system.currency.gp, tier: state.tier, rest: state.rounds,
      activity: spell.system.activities.get("SaveActivity0001")?.type,
      valid: spell.system.activities.get("SaveActivity0001")?.save.ability.has("dex"),
      actorId: actor.id
    };
  }, imported);
  console.log("Conjuração consumiu um espaço e a cópia de teste preservou as atividades.");
  const { actorId, ...initial } = result;
  assert.deepEqual(initial, { gold: 750, tier: 1, rest: 1, activity: "save", valid: true });
  const playerContext = await browser.newContext({ viewport });
  const player = await playerContext.newPage();
  player.setDefaultTimeout(20000);
  player.on("pageerror", error => errors.push(String(error)));
  player.on("console", message => {
    if (message.type() === "error" && message.text().includes("laboratorio-arcano")) {
      consoleErrors.push(message.text());
      console.log("Erro no cliente do jogador:", message.text());
    }
  });
  await player.goto(`${origin}/join`);
  const playerOption = player.locator("select[name=userId] option", { hasText: "Aprendiz" }).first();
  await player.selectOption("select[name=userId]", await playerOption.getAttribute("value"));
  await player.click("button[name=join]");
  await player.waitForFunction(() => window.game?.ready && game.modules.get("laboratorio-arcano")?.api);
  await testAdministration(page, player);
  await player.evaluate(async actorId => {
    const api = game.modules.get("laboratorio-arcano").api;
    await api.open(game.actors.get(actorId));
  }, actorId);
  const lab = player.locator(".laboratorio-arcano").first();
  await lab.getByRole("button", { name: "Pesquisa", exact: true }).click();
  await lab.getByRole("button", { name: "Criar proposta" }).click();
  console.log("Abriu a ação de criar proposta.");
  const creator = player.locator(".laboratorio-arcano").filter({ has: player.locator(".la-editor") });
  await creator.locator("summary", { hasText: "Iniciar por um modelo" }).click();
  console.log("Criador renderizado.");
  await creator.getByRole("button", { name: "Salvaguarda", exact: true }).click();
  await creator.getByLabel("Nome", { exact: true }).fill("Centelha de Ensaio");
  await creator.getByLabel("Círculo", { exact: true }).fill("0");
  await creator.locator(".la-editor").fill("Uma centelha para testar a criação.");
  const spellList = creator.locator(".la-spell-lists");
  assert.ok(await spellList.locator("[data-list-option]").count() > 1);
  const listChoice = spellList.locator("[data-list-option]").first();
  const listName = await listChoice.locator("..").innerText();
  const listId = await listChoice.getAttribute("value");
  await spellList.getByRole("searchbox").fill("sem combinação xyzz");
  await spellList.getByText("Nenhuma lista encontrada.").waitFor({ state: "visible" });
  await spellList.getByRole("searchbox").fill(listName.trim());
  await listChoice.check();
  await spellList.getByRole("searchbox").clear();
  assert.ok(await listChoice.isChecked());
  assert.ok(await listChoice.locator("..").evaluate(row => row.clientHeight >= 25));
  await spellList.locator("summary").click();
  await spellList.getByLabel("Identificadores separados por vírgula").fill("class:teste-arcano");
  await spellList.getByLabel("Identificadores separados por vírgula").press("Tab");

  const casting = player.locator(".laboratorio-arcano").filter({ has: player.locator("[data-field='system.activation.type']") });
  await creator.getByRole("button", { name: "Conjuração e alvos", exact: true }).click();
  const native = (scope, path) => scope.locator(`[data-field="${path}"]`);
  const selectPreset = async (path, value) => casting.locator(`[data-preset="${path}"] select`).selectOption(value);
  await native(casting, "system.activation.type").selectOption("minute");
  await selectPreset("system.activation.value", "10");
  await native(casting, "system.activation.type").selectOption("reaction");
  await selectPreset("system.activation.condition", "Quando você sofre dano");
  await selectPreset("system.activation.condition", "__custom");
  await native(casting, "system.activation.condition").fill("Quando uma runa brilhar");
  await native(casting, "system.activation.condition").press("Tab");
  await native(casting, "system.duration.units").selectOption("minute");
  await selectPreset("system.duration.value", "10");
  await native(casting, "system.duration.units").selectOption("spec");
  await selectPreset("system.duration.special", "Até o fim do seu próximo turno");
  await native(casting, "system.range.units").selectOption("ft");
  await selectPreset("system.range.value", "30");
  await selectPreset("system.range.value", "__custom");
  await native(casting, "system.range.value").fill("15 + 5");
  await native(casting, "system.range.value").press("Tab");
  await native(casting, "system.target.affects.type").selectOption("creature");
  await selectPreset("system.target.affects.count", "__custom");
  await native(casting, "system.target.affects.count").fill("7");
  await native(casting, "system.target.affects.count").press("Tab");
  await selectPreset("system.target.affects.special", "Criaturas à sua escolha");
  await native(casting, "system.target.template.type").selectOption("sphere");
  await selectPreset("system.target.template.size", "15");
  await native(casting, "system.target.template.type").selectOption("__custom");
  await native(casting, "flags.laboratorio-arcano.customArea").fill("Ao longo das runas da sala");
  await native(casting, "flags.laboratorio-arcano.customArea").press("Tab");
  await casting.getByRole("button", { name: "Prévia", exact: true }).click();
  const preview = player.locator(".laboratorio-arcano").filter({ has: player.locator(".la-preview") });
  await preview.getByText("Quando uma runa brilhar", { exact: false }).waitFor({ state: "visible" });
  await preview.getByText("Ao longo das runas da sala", { exact: false }).waitFor({ state: "visible" });
  await preview.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await preview.getByRole("button", { name: "Rascunhos", exact: true }).click();
  const draft = player.locator(".laboratorio-arcano article").filter({ hasText: "Centelha de Ensaio" });
  await draft.getByRole("button", { name: "Abrir", exact: true }).click();
  assert.ok(await listChoice.isChecked());
  assert.equal(await spellList.getByLabel("Identificadores separados por vírgula").inputValue(), "class:teste-arcano");
  await creator.getByRole("button", { name: "Conjuração e alvos", exact: true }).click();
  assert.equal(await native(casting, "system.range.value").inputValue(), "15 + 5");
  assert.equal(await native(casting, "system.target.affects.count").inputValue(), "7");
  assert.equal(await native(casting, "flags.laboratorio-arcano.customArea").inputValue(), "Ao longo das runas da sala");
  await casting.getByRole("button", { name: "Identidade", exact: true }).click();
  console.log("Listas, seletores e valores personalizados preservados no rascunho.");

  const currentCreator = player.locator(".laboratorio-arcano").filter({ has: player.locator("[data-do=addActivity]") });
  await creator.getByRole("button", { name: "Atividades e efeitos", exact: true }).click();
  await currentCreator.getByRole("button", { name: "Editar", exact: true }).click();
  const activityEditor = player.locator(".application.activity").first();
  await activityEditor.waitFor({ state: "visible" });
  await activityEditor.locator("input[name=name]").fill("Salvaguarda do teste");
  await activityEditor.locator("input[name=name]").press("Tab");
  await activityEditor.locator("[data-action=close]").click();
  await currentCreator.getByRole("heading", { name: "Salvaguarda do teste" }).waitFor({ state: "visible" });
  console.log("Editor nativo de Activity abriu para o jogador.");
  await currentCreator.getByRole("button", { name: "Enviar ao mestre" }).click();
  await player.waitForFunction(() => document.body.textContent.includes("Aguardando o mestre"));
  await page.waitForFunction(() => game.messages.contents.some(message =>
    message.getFlag("laboratorio-arcano", "notice")?.labels.some(label => label.includes("Centelha de Ensaio"))));
  await page.locator("#notifications").getByText("precisa do mestre", { exact: false }).first().waitFor({ state: "visible" });
  console.log("Mestre notificado da proposta do jogador.");
  const projectId = await page.evaluate(async ([actorId, listId]) => {
    const { command, readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = game.actors.get(actorId);
    const project = Object.values(readLab(actor).projects).find(p => p.source.name === "Centelha de Ensaio");
    const { system, flags } = project.source;
    if (system.activation.type !== "reaction" || system.activation.condition !== "Quando uma runa brilhar"
      || system.duration.units !== "spec" || system.duration.special !== "Até o fim do seu próximo turno"
      || system.range.units !== "ft" || system.range.value !== "15 + 5"
      || system.target.affects.type !== "creature" || system.target.affects.count !== "7"
      || system.target.affects.special !== "Criaturas à sua escolha"
      || !flags["laboratorio-arcano"].lists.includes(listId)
      || !flags["laboratorio-arcano"].lists.includes("class:teste-arcano")) {
      throw new Error("A proposta não preservou os campos escolhidos no Criador.");
    }
    await command(actor, "review", { projectId: project.id, decision: "approve", tradition: "own" });
    return project.id;
  }, [actorId, listId]);
  await player.evaluate(async ([actorId, projectId]) => {
    const { command } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    await command(game.actors.get(actorId), "start", { projectId });
  }, [actorId, projectId]);
  const turn = player.evaluate(async actorId => {
    const { command } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    await command(game.actors.get(actorId), "turn", { kind: "normal", access: true, hours: 4 });
  }, actorId);
  turn.catch(() => {});
  const roller = player.locator(".la-roller").first();
  await roller.waitFor({ state: "visible" });
  assert.ok((await roller.innerText()).includes("CD"));
  await roller.getByLabel("Vantagem", { exact: true }).check();
  await roller.getByLabel("Fórmula", { exact: true }).fill("1d4");
  await roller.getByLabel("Rótulo (opcional)").fill("Bênção");
  await roller.getByRole("button", { name: "Adicionar", exact: true }).click();
  await roller.getByRole("button", { name: "Rolar", exact: true }).click();
  await roller.getByRole("button", { name: "Rerrolar", exact: true }).click();
  await roller.getByRole("button", { name: "Usar esta" }).first().click();
  await roller.getByRole("button", { name: "Confirmar resultado" }).click();
  // Um 1 natural abre a janela da complicação, que não pode ser cancelada.
  let settled = false;
  turn.then(() => { settled = true; }, () => { settled = true; });
  while (!settled) {
    const next = player.locator(".la-roller").first();
    if (await next.isVisible().catch(() => false)) {
      const rollButton = next.getByRole("button", { name: "Rolar", exact: true });
      if (await rollButton.isVisible().catch(() => false)) await rollButton.click();
      await next.getByRole("button", { name: "Confirmar resultado" }).click().catch(() => {});
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  await turn;
  const turnLog = await page.evaluate(async actorId => {
    const { readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    return readLab(game.actors.get(actorId)).history.find(entry => entry.description.includes("contra CD"))?.description ?? "";
  }, actorId);
  assert.match(turnLog, /Vantagem/);
  assert.match(turnLog, /Bênção/);
  assert.match(turnLog, /Escolhida a tentativa 1/);
  console.log("Janela de rolagem aplicou vantagem, bônus e rerrolagem antes de confirmar.");
  const final = await page.evaluate(async ([actorId, projectId]) => {
    const { command, readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = game.actors.get(actorId);
    const current = readLab(actor);
    for (const pending of Object.values(current.tasks)) {
      await command(actor, "task", { taskId: pending.id, choice: "pay", note: "Resolvida para o teste." });
    }
    await command(actor, "admin", { kind: "correction", projectId, points: current.projects[projectId].terms.goal, note: "Acelerar pesquisa no teste." });
    await command(actor, "review", { projectId, decision: "approve", tradition: "own" });
    await command(actor, "finish", { projectId });
    const spell = game.items.get(readLab(actor).grim[projectId].itemId);
    await command(actor, "swap", { projectId, priorId: actor.itemTypes.spell.find(spell => spell.name === "Truque Inicial").id });
    if (!spell.system.description.value.includes("Ao longo das runas da sala")) {
      throw new Error("A descrição do item nativo perdeu a área personalizada.");
    }
    const owned = actor.itemTypes.spell.find(item => item.name === spell.name);
    const native = owned.system.activities.contents[0];
    const damage = await native.rollDamage({}, { configure: false }, { create: false });
    const [swap] = Object.values(readLab(actor).swaps);
    if (!swap || swap.prior.name !== "Truque Inicial" || swap.mode !== "removed" || actor.itemTypes.spell.some(item => item.name === "Truque Inicial")) {
      throw new Error("A troca não registrou a magia substituída.");
    }
    await command(actor, "undoSwap", { swapId: swap.id });
    const undone = readLab(actor);
    if (Object.keys(undone.swaps).length || undone.rest.swap || !actor.items.get(swap.prior._id)
      || actor.itemTypes.spell.some(item => item.name === spell.name)) {
      throw new Error("Desfazer a troca não restaurou a magia anterior.");
    }
    await command(actor, "swap", { projectId, priorId: swap.prior._id });
    if (Object.keys(readLab(actor).swaps).length !== 1) throw new Error("A troca refeita não foi registrada.");
    return {
      spell: spell.name, type: spell.type, activity: native.type, activityName: native.name,
      damage: Array.isArray(damage) && damage[0]?.total >= 2,
      status: readLab(actor).projects[projectId].status
    };
  }, [actorId, projectId]);
  assert.deepEqual(final, {
    spell: "Centelha de Ensaio", type: "spell", activity: "save", activityName: "Salvaguarda do teste",
    damage: true, status: "completed"
  });
  await lab.getByRole("button", { name: "Grimório", exact: true }).click();
  await lab.getByText("Como a troca funciona").first().waitFor({ state: "visible" });
  await lab.getByText("Neste descanso longo", { exact: false }).first().waitFor({ state: "visible" });
  await lab.getByRole("heading", { name: "Magias substituídas" }).waitFor({ state: "visible" });
  await lab.getByRole("button", { name: "Pesquisa", exact: true }).click();
  await lab.getByText("Próximo passo:", { exact: false }).first().waitFor({ state: "visible" });
  console.log("Grimório e Pesquisa explicam a fase atual, a troca e o descanso.");

  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(errors, []);
  console.log("Foundry, dnd5e, Plutonium, Casa Bancária e Laboratório Arcano carregados.");
} finally {
  if (process.exitCode || errors?.length) console.log("Erros de página:", errors);
  await browser?.close();
  server.kill();
  if (server.exitCode === null) await new Promise(resolve => server.once("close", resolve));
  if (!process.env.ARCANO_TEST_KEEP) fs.rmSync(dir, { recursive: true, force: true });
}

async function testAdministration(page, player) {
  const adminLab = await page.evaluate(async () => {
    await foundry.nue.Tour.activeTour?.exit();
    const { command, labJournal, readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = await Actor.implementation.create({
      name: "Administradora", type: "character", system: { currency: { gp: 6250 } },
      ownership: { [game.users.find(user => user.name === "Aprendiz").id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
    });
    await command(actor, "build", { kind: "tier", confirmSite: true, site: "Lâmpada de teste" });
    await command(actor, "rest");
    const [component, vessel] = await actor.createEmbeddedDocuments("Item", [
      { name: "Grimório para Instalação", type: "loot", system: { quantity: 1 } },
      { name: "Lâmpada do laboratório", type: "loot", system: { quantity: 1 } }
    ]);
    const build = kind => command(actor, "build", { kind, itemId: component.id, first: "evo", second: "abj" });
    const labId = labJournal(actor).id;
    const undo = upgrade => command(actor, "admin", { kind: "undoUpgrade", journalId: labId, upgrade });
    await build("tier");
    await undo("work:tier:2");
    if (readLab(actor).works.length || actor.system.currency.gp !== 5000) throw new Error("A obra cancelada não foi estornada.");
    await build("tier");
    for (let i = 0; i < 3; i++) await command(actor, "rest");
    await build("vault");
    await command(actor, "rest");
    const dependency = await undo("tier:2").then(() => "", error => error.message);
    if (!dependency.includes("Desfaça primeiro")) throw new Error("O tier foi reduzido com upgrade dependente.");
    await undo("vault");
    await undo("tier:2");
    if (readLab(actor).tier !== 1 || actor.system.currency.gp !== 5000) throw new Error("O tier concluído não foi estornado.");
    await build("archmage");
    await command(actor, "rest");
    const spell = await Item.implementation.create({ name: "Magia permanente", type: "spell" });
    const [grant] = await actor.createEmbeddedDocuments("Item", [{
      name: "Protótipo temporário para o teste de exclusão", type: "loot",
      flags: { "laboratorio-arcano": { grant: { active: true, creatorId: actor.id } } }
    }]);
    const journal = labJournal(actor);
    const state = readLab(actor);
    state.prototypeGrant = grant.id;
    state.projects.example = { status: "completed", itemId: spell.id };
    state.grim.example = { itemId: spell.id };
    await journal.setFlag("laboratorio-arcano", "lab", JSON.stringify(state));
    await game.modules.get("laboratorio-arcano").api.open(actor);
    return { actorId: actor.id, labId, componentId: component.id, vesselId: vessel.id, grantId: grant.id, spellId: spell.id };
  });
  const { actorId } = adminLab;
  // O cliente do jogador ainda termina de carregar aqui; a entrega do ator pode passar de 20 s.
  await player.waitForFunction(actorId => game.actors.has(actorId), actorId, { timeout: 60000 });
  const playerDenied = await player.evaluate(async ([actorId, labId]) => {
    const { command } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = game.actors.get(actorId);
    return Promise.all([
      command(actor, "admin", { kind: "undoUpgrade", journalId: labId, upgrade: "archmage" }),
      command(actor, "admin", { kind: "deleteLab", journalId: labId, confirm: true })
    ].map(promise => promise.then(() => "", error => error.message)));
  }, [actorId, adminLab.labId]);
  assert.ok(playerDenied.every(message => message.includes("depende do mestre")));

  const gmLab = page.locator(".laboratorio-arcano").filter({ has: page.locator("[data-id=undoUpgrade]") });
  await gmLab.getByRole("button", { name: "Desfazer upgrade" }).click();
  const undoDialog = page.locator("dialog").filter({ hasText: "Desfazer upgrade" });
  await undoDialog.getByLabel("Upgrade").selectOption("archmage");
  await undoDialog.getByRole("button", { name: "Confirmar" }).click();
  await page.waitForFunction(async ([actorId, componentId]) => {
    const { readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = game.actors.get(actorId);
    return actor.items.get(componentId)?.system.quantity === 1 && actor.system.currency.gp === 5000 && !readLab(actor).modules.archmage;
  }, [actorId, adminLab.componentId]);

  const labWithDelete = page.locator(".laboratorio-arcano").filter({ hasText: "Administradora" });
  await labWithDelete.getByRole("button", { name: "Excluir laboratório" }).click();
  const deleteDialog = page.locator("dialog").filter({ hasText: "Excluir laboratório" });
  await deleteDialog.getByRole("button", { name: "Cancelar" }).click();
  await labWithDelete.getByRole("button", { name: "Excluir laboratório" }).click();
  await deleteDialog.getByLabel("Confirmo a exclusão definitiva do laboratório").check();
  await deleteDialog.getByRole("button", { name: "Confirmar" }).click();
  await page.waitForFunction(async ([actorId, { labId, vesselId, grantId, spellId }]) => {
    const { readLab } = await import("/modules/laboratorio-arcano/scripts/storage.mjs");
    const actor = game.actors.get(actorId);
    const state = readLab(actor);
    return !game.journal.has(labId) && state.tier === 0 && !state.destroyed && !Object.keys(state.projects).length &&
      actor.items.has(vesselId) && game.items.has(spellId) && actor.items.get(grantId)?.getFlag("laboratorio-arcano", "grant.active") === false;
  }, [actorId, adminLab]);
  await player.waitForFunction(labId => !game.journal.has(labId), adminLab.labId);
  await labWithDelete.locator("[data-action=close]").click();
  console.log("Upgrades revertidos e laboratório excluído pelo mestre, com recipiente e magia permanente preservados.");
}
