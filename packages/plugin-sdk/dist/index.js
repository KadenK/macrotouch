// packages/shared/types/action.ts
var ActionType = /* @__PURE__ */ ((ActionType2) => {
  ActionType2["Filepath"] = "filepath";
  ActionType2["String"] = "string";
  ActionType2["Enum"] = "enum";
  ActionType2["ExecutablePath"] = "executablePath";
  ActionType2["KeyCombo"] = "keyCombo";
  return ActionType2;
})(ActionType || {});
function rangeValue(reading) {
  const value = typeof reading === "number" ? reading : reading?.value;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}
function rangeText(reading) {
  const text = typeof reading === "object" && reading !== null ? reading.text : void 0;
  return typeof text === "string" && text ? text : void 0;
}

// packages/shared/types/plugin.ts
var PLUGIN_PACKAGE_LIMITS = { maxFiles: 500, maxTotalBytes: 20 * 1024 * 1024 };
function colorLevels(macro) {
  const saved = macro.faceSettings?.levels;
  return Array.isArray(saved?.levels) ? saved.levels : [];
}
function levelColor(levels, value) {
  const below = levels.filter((level) => level.below && value <= level.at).sort((a, b) => a.at - b.at)[0];
  if (below) return below.color;
  return levels.filter((level) => !level.below && value >= level.at).sort((a, b) => b.at - a.at)[0]?.color;
}
function shownFaceParts(macro, parts) {
  const saved = macro.faceSettings?.parts ?? {};
  return new Set(parts.filter((part) => saved[part.id] !== false).map((part) => part.id));
}

// packages/plugin-sdk/index.ts
var definePlugin = (plugin) => plugin;
var defineAction = (action) => action;
var ok = () => ({ status: "available" });
var notReady = (message, hint) => ({ status: "not-ready", message, hint });
var missing = (message, hint) => ({
  status: "missing-dependency",
  message,
  hint
});
export {
  ActionType,
  colorLevels,
  defineAction,
  definePlugin,
  levelColor,
  missing,
  notReady,
  ok,
  rangeText,
  rangeValue,
  shownFaceParts
};
