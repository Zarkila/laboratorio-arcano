import { ID, clone } from "./ui.mjs";

export function grantedSpell(source, { name, kind, creatorId, level, dc, attack }) {
  const data = clone(source);
  delete data._id;
  delete data.ownership;
  delete data.folder;
  delete data._stats;
  data.name = `${name} · ${data.name}`;
  data.flags ??= {};
  data.flags[ID] = { ...data.flags[ID], grant: { active: true, kind, creatorId } };
  data.system.method = "atwill";
  data.system.sourceItem = "";
  data.system.uses = { max: "1", spent: 0, recovery: [] };
  const base = data.system.level;
  if (Number.isInteger(level) && level > base) {
    data.flags.dnd5e ??= {};
    data.flags.dnd5e.scaling = level - base;
  }
  for (const activity of Object.values(data.system.activities)) {
    activity.consumption ??= {};
    activity.consumption.spellSlot = false;
    activity.consumption.scaling = { allowed: false };
    const targets = activity.consumption.targets ?? [];
    activity.consumption.targets = targets.filter(t => !(t.type === "itemUses" && !t.target));
    activity.consumption.targets.push({ type: "itemUses", target: "", value: "1" });

    if (kind === "infusion" && activity.save && Number.isFinite(dc)) activity.save.dc = { calculation: "", formula: String(dc) };
    if (kind === "infusion" && activity.attack && Number.isFinite(attack)) {
      activity.attack.flat = true;
      activity.attack.bonus = String(attack);
    }
  }
  return data;
}

export function checkGrant(activity, usage) {
  const grant = activity.item.getFlag(ID, "grant");
  if (!grant) return;
  if (!grant.active || !activity.item.system.uses.value) {
    ui.notifications.warn("O teste ou a infusão já foi usado ou perdeu a validade.");
    return false;
  }
  const index = activity.consumption.targets.findIndex(t => t.type === "itemUses" && !t.target);
  if (index < 0) {
    ui.notifications.warn("A magia temporária perdeu a configuração de uso único.");
    return false;
  }
  if (usage.consume === true) return;
  usage.consume = {
    ...(typeof usage.consume === "object" ? usage.consume : {}),
    spellSlot: false,
    resources: usage.consume?.resources === true ? true : Array.from(new Set([...(usage.consume?.resources || []), index]))
  };
}
