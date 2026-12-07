// packages/shared/types/action.ts
var ActionType = /* @__PURE__ */ ((ActionType2) => {
  ActionType2["Filepath"] = "filepath";
  ActionType2["String"] = "string";
  ActionType2["Enum"] = "enum";
  ActionType2["ExecutablePath"] = "executablePath";
  ActionType2["KeyCombo"] = "keyCombo";
  return ActionType2;
})(ActionType || {});

// packages/shared/types/plugin.ts
var PLUGIN_PACKAGE_LIMITS = { maxFiles: 500, maxTotalBytes: 20 * 1024 * 1024 };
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
  defineAction,
  definePlugin,
  missing,
  notReady,
  ok,
  shownFaceParts
};
