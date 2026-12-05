import type { OSPlatform } from '../platform';
/**
 * Plugins: packages of actions (and macro faces) for one product or
 * area. Guide: `docs/plugin-system.md`.
 *
 * Everything in this file is data, so it can travel in a catalog or sit in a
 * `package.json`. The code-side API lives in `plugin-sdk/`.
 */
/** The plugin API version this build of MacroTouch implements. */
export declare const PLUGIN_API_VERSION = 1;
/** The OS keys a per-OS value can use. */
export type PluginOS = 'win32' | 'darwin' | 'linux';
/**
 * A value that can differ per OS. A plain value applies everywhere; a map picks
 * the current OS's entry, else `default`. A map with neither means "not on this
 * OS", which makes the check that uses it pass (it is skipped).
 */
export type PerOS<T> = T | {
    win32?: T;
    darwin?: T;
    linux?: T;
    default?: T;
};
/** Shown when a check fails. */
interface CheckText {
    /** e.g. "Steam is not installed". */
    message?: string;
    /** e.g. "Install Steam from store.steampowered.com". */
    hint?: string;
}
/**
 * A compatibility or readiness check, declared in a plugin's manifest and
 * evaluated by the action server without loading plugin code.
 *
 * Values support template variables: `${home}`, `${env:NAME}`, `${platform}`,
 * `${arch}`, `${dataDir}`, `${setting:KEY}`. A list of names or paths passes
 * when any entry passes.
 */
export type CheckSpec = CheckText & ({
    /** An executable on PATH (or an absolute path). */
    type: 'command';
    name: PerOS<string | string[]>;
    /** When set, the command is run with these args and must exit with `exitCode` (default 0). */
    args?: string[];
    exitCode?: number;
    /** Regex its stdout must match. Implies running it. */
    outputMatches?: string;
} | {
    type: 'file' | 'dir';
    path: PerOS<string | string[]>;
} | {
    type: 'process';
    name: PerOS<string | string[]>;
} | {
    type: 'env';
    name: string;
} | {
    /** Windows only; skipped elsewhere. e.g. `HKCU\\Software\\Valve\\Steam`. */
    type: 'registry';
    key: string;
    value?: string;
} | {
    type: 'http';
    url: string;
    status?: number;
    timeoutMs?: number;
}
/** A plugin setting or secret is set. Fails as `not-configured`. */
 | {
    type: 'setting';
    key: string;
} | {
    anyOf: CheckSpec[];
} | {
    allOf: CheckSpec[];
} | {
    not: CheckSpec;
});
/** A check written inline, or the name of one in the manifest's `checks`. */
export type CheckRef = string | CheckSpec;
/** One plugin-level setting, edited in Settings → Plugins. */
export interface PluginSettingField {
    key: string;
    label: string;
    type: 'string' | 'enum' | 'boolean' | 'number';
    options?: string[];
    /** Write-only; stored only on each action server, never in the state file. */
    secret?: boolean;
    required?: boolean;
}
/** Per-action declarations kept in the manifest, so the host can evaluate them without code. */
export interface PluginActionManifest {
    /** Sub-heading inside the plugin's group in the action picker, e.g. "Voice". */
    group?: string;
    /** One line shown under the label in the action picker. */
    description?: string;
    /** Iconify name, e.g. `ic:baseline-keyboard`. */
    icon?: string;
    /**
     * The face its macros are drawn with: a standard one (`icon`, `value`)
     * or the `id` of one of this plugin's own faces. Left out, the
     * standard face for the action's live state ({@link defaultFaceId}).
     */
    face?: string;
    platforms?: PluginOS[];
    /** Compatibility: can this machine ever run it? Failing hides it as `missing-dependency`. */
    requires?: CheckRef[];
    /** Readiness: can it run right now? Failing warns as `not-ready`. */
    ready?: CheckRef[];
}
/** The `macrotouch` key of a plugin's `package.json`, plus its `name` and `version`. */
export interface PluginManifest {
    /** Stable id, `[a-z0-9-]+`. Namespaces every action: `<id>/<actionId>`. */
    id: string;
    label: string;
    /** From `package.json`. */
    version: string;
    /** Must not exceed {@link PLUGIN_API_VERSION}. */
    apiVersion: number;
    /** Omitted: every OS. */
    platforms?: PluginOS[];
    /** Server entry, relative to the package. Default `server.mjs`. Ignored for built-ins. */
    server?: string;
    /** Optional browser entry that defines the plugin's faces and face settings as custom elements. */
    ui?: string;
    icon?: string;
    settings?: PluginSettingField[];
    /** Named checks that `requires` / `ready` refer to. */
    checks?: Record<string, CheckSpec>;
    /** Plugin-wide compatibility checks. */
    requires?: CheckRef[];
    /** Plugin-wide readiness checks. */
    ready?: CheckRef[];
    /** Faces shipped in `ui`. */
    faces?: PluginFaceManifest[];
    /** Keyed by the action's short id (without the plugin prefix). */
    actions?: Record<string, PluginActionManifest>;
}
/**
 * Whether an action (or a whole plugin) can run on one action server.
 *
 * - `available`: runs.
 * - `not-ready` / `not-configured`: shown and selectable, but a run fails with
 *   the message until fixed (Steam not running, token not set).
 * - `unsupported-platform` / `missing-dependency` / `plugin-error`: greyed out.
 */
export type AvailabilityStatus = 'available' | 'not-ready' | 'not-configured' | 'unsupported-platform' | 'missing-dependency' | 'plugin-error';
export interface Availability {
    status: AvailabilityStatus;
    message?: string;
    hint?: string;
}
export declare const AVAILABLE: Availability;
/** Shown and selectable in the editor (possibly with a warning). */
export declare function isSelectable(availability: Availability | undefined): boolean;
/** Runs right now. A missing availability (an older node) counts as available. */
export declare function isRunnable(availability: Availability | undefined): boolean;
/** Whether an action can be chosen: it and its plugin are both available enough. */
export declare function actionSelectable(group: {
    availability?: Availability;
}, action: {
    availability?: Availability;
}): boolean;
/** The full id of a plugin's action. */
export declare function pluginActionId(pluginId: string, actionId: string): string;
/** Whether `platforms` (omitted = all) includes `platform`. */
export declare function supportsPlatform(platforms: readonly PluginOS[] | undefined, platform: OSPlatform): boolean;
/**
 * A plugin package as it travels and is stored: relative path to base64 file
 * contents. `package.json` sits at the root. There is no archive format, so an
 * editor can build one from a picked folder and the master never unpacks a tarball.
 */
export type PluginFiles = Record<string, string>;
/** Limits the master and every action server enforce on a {@link PluginFiles}. */
export declare const PLUGIN_PACKAGE_LIMITS: {
    readonly maxFiles: 500;
    readonly maxTotalBytes: number;
};
/**
 * A relative path that stays inside the package: no absolute paths, drive
 * letters, backslashes, `.`/`..` segments, or empty segments.
 */
export declare function isSafePluginPath(relPath: string): boolean;
/** One installed (non-built-in) plugin, as the master records it in {@link MacroState.plugins}. */
export interface InstalledPlugin {
    id: string;
    label: string;
    version: string;
    /** Hex sha256 of {@link canonicalPluginPayload} of the package. Identifies what each node should run. */
    sha256: string;
    /** Disabled plugins are removed from every action server but stay installed on the master. */
    enabled: boolean;
    /** Non-secret settings, system-wide. Secrets never appear here. */
    settings: Record<string, unknown>;
    /** From the manifest, so the editor can draw the settings form even with no node online. */
    settingFields?: PluginSettingField[];
    icon?: string;
    /** Where the browser loads the plugin's faces from, e.g. `/plugins/<id>/<sha>/ui.mjs`. */
    uiUrl?: string;
    /** Faces the plugin's `ui.mjs` defines. */
    faces?: PluginFaceManifest[];
    /** Epoch ms. */
    installedAt: number;
}
/**
 * A face: the visible part of a macro, drawn in its cell. A macro is a button
 * on a screen with a chosen action and a configured face; the action decides
 * which face, and the user configures it with its face settings.
 */
export type StandardFaceId = 'icon' | 'value' | 'slider';
export declare const STANDARD_FACES: readonly StandardFaceId[];
/** The standard face for an action's live state kind: a big value for text, a slider for a range, else an icon. */
export declare function defaultFaceId(kind?: 'toggle' | 'range' | 'text'): `core/${StandardFaceId}`;
/**
 * One face setting, such as the icon or the colors, edited on the right of the
 * macro editor. Each face lists the face settings it depends on, in order, and
 * the macro holds their values.
 *
 * Standard face settings:
 * - `icon`: the macro's icon.
 * - `colors`: foreground and background colors.
 * - `stateIcons`: an icon and colors per live value (toggle actions).
 * - `text`: size, prefix and suffix of a shown value (saved in `Macro.faceSettings.text`).
 * - `slider`: layout and display-only mode of a slider (saved in `Macro.faceSettings.slider`).
 */
export type StandardFaceSetting = 'icon' | 'colors' | 'stateIcons' | 'text' | 'slider';
export declare const STANDARD_FACE_SETTINGS: readonly StandardFaceSetting[];
/**
 * A plugin's own face setting: a custom element from its `ui.mjs`. It
 * gets `macro`, `state` and `value` (what it saved before) as properties, and
 * dispatches `change` with the new value, saved as `Macro.faceSettings[id]`.
 */
export interface PluginFaceSetting {
    id: string;
    label?: string;
    element: string;
}
export type FaceSetting = StandardFaceSetting | PluginFaceSetting;
/** A face a plugin ships in `ui.mjs`, declared in its manifest (`macrotouch.faces`). */
export interface PluginFaceManifest {
    /** Short id; the full id is `<pluginId>/<id>`. */
    id: string;
    label: string;
    /**
     * The custom element tag `ui.mjs` defines. It gets `macro`, `entry`, `mode`
     * and `showLabel` as properties, and dispatches `trigger` (detail: a value or nothing).
     */
    element: string;
    /** The face settings it depends on, shown in the editor in this order. Default: `['colors']`. */
    settings?: FaceSetting[];
}
/** Checks a face manifest's shape (it comes from an uploaded package). */
export declare function isFaceManifest(value: unknown): value is PluginFaceManifest;
/** One choice in a field whose options a plugin supplies at runtime (`list-options`). */
export interface ActionOption {
    value: string;
    label?: string;
}
/**
 * The exact string whose sha256 identifies a package: its files sorted by path,
 * as JSON `[[path, base64], ...]`. The master and each action server hash it the same way.
 */
export declare function canonicalPluginPayload(files: PluginFiles): string;
/** File names the action server keeps next to an unpacked package; a package may not contain them. */
export declare const RESERVED_PLUGIN_PATHS: readonly [".sha256"];
/**
 * The one validation the master (before reporting "installed") and every
 * action server (before unpacking) run on a package, so they never disagree.
 * Pure: no Node APIs, so it also runs in the editor.
 */
export declare function validatePluginFiles(files: unknown): {
    ok: true;
    totalBytes: number;
} | {
    ok: false;
    error: string;
};
export {};
