import type { OSPlatform } from '../platform';
import { type ActionStateInfo, type ActionStateKind } from './action';
import type { Color } from './common';
import { type PowerBehaviorInfo } from './power';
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
     * The face its macros start with: a standard one (`icon`, `value`), the `id`
     * of one of this plugin's own faces, or another plugin's face by full id
     * (`<pluginId>/<faceId>`). A state's own `face` comes first. Left out, the
     * default for its live state ({@link defaultFaceFor}). The user can pick any
     * other face that can draw one of the action's states.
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
    /** Optional browser entry that defines the plugin's custom elements: faces, settings and layouts. */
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
    /** Power behaviors shipped in `ui`, for web remotes. */
    powerBehaviors?: PluginPowerBehaviorManifest[];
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
    /** Where the browser loads the plugin's custom elements from, e.g. `/plugins/<id>/<sha>/ui.mjs`. */
    uiUrl?: string;
    /** Faces the plugin's `ui.mjs` defines. */
    faces?: PluginFaceManifest[];
    /** Power behaviors the plugin's `ui.mjs` defines. */
    powerBehaviors?: PluginPowerBehaviorManifest[];
    /** Epoch ms. */
    installedAt: number;
}
/**
 * A face: the visible part of a macro, drawn in its cell. A macro is a button
 * on a screen with a chosen action and a configured face; the action decides
 * which face, and the user configures it with its face settings.
 */
export type StandardFaceId = 'icon' | 'value' | 'slider' | 'meter' | 'media';
export declare const STANDARD_FACES: readonly StandardFaceId[];
/**
 * The full id of a face an action or state names: a bare standard id becomes
 * `core/<id>`, another bare id is the plugin's own, a full id is kept.
 */
export declare function fullFaceId(face: string, pluginId: string): string;
/**
 * The standard face for a standard state kind: a big value for text, a slider
 * for a range (a meter when it is read-only), a now-playing view for media,
 * else (toggle, no state, or a plugin's own kind) an icon.
 */
export declare function defaultFaceId(kind?: ActionStateKind, readOnly?: boolean): `core/${StandardFaceId}`;
/** What a face can draw: state kinds, plus `none` for actions with no live state. */
export type FaceAccepts = ActionStateKind | 'none';
/** The parts of a face that decide where it can be used. Standard and plugin faces alike. */
export interface FaceDescriptor {
    /** Full id: `core/<id>` or `<pluginId>/<id>`. */
    id: string;
    /**
     * The kinds it can draw. Left out, it is used only where an action names it
     * (`face`), never offered for other actions.
     */
    accepts?: readonly FaceAccepts[];
    /**
     * It sends a value back when used, like the slider, so it is not offered
     * for a read-only state (`ActionStateInfo.readOnly`).
     */
    setsValue?: boolean;
    /** The ways it can be drawn, for the user to choose from. Left out, there is one. */
    styles?: readonly FaceStyle[];
}
/**
 * One way a face can be drawn, e.g. a meter's ring or bar. The editor offers
 * each by its icon and label, and saves the chosen one's id in
 * `Macro.faceSettings.style`; read it with {@link faceStyle}.
 */
export interface FaceStyle {
    id: string;
    label: string;
    /** A library icon of its shape, e.g. `ic:round-speed`. */
    icon?: string;
}
/** The style a macro is drawn in: the one the user chose, else the face's first. */
export declare function faceStyle(macro: {
    faceSettings?: Record<string, unknown>;
}, styles: readonly FaceStyle[] | undefined): string | undefined;
/**
 * The parts of an action's state that decide its face. `face` is a full id
 * (the catalog resolves it). No state at all is an action with none.
 */
export type FaceTarget = Pick<ActionStateInfo, 'kind' | 'readOnly' | 'face'>;
/** Whether a face can draw a state, or an action with no state when `target` is absent. */
export declare function canDraw(face: FaceDescriptor, target: FaceTarget | undefined): boolean;
/**
 * The faces the editor offers for an action, given every state it offers for
 * its parameters (none for an action without one): those the states name, then
 * the one the action names, then every other face that can draw one of the
 * states, in registry order (standard first).
 */
export declare function compatibleFaces<T extends FaceDescriptor>(faces: readonly T[], targets: readonly FaceTarget[], namedFaceId?: string): T[];
/**
 * The state a face draws, among those an action offers: the one that names
 * it, else the first it can draw, else the default (a face the action names
 * may accept nothing, being made for it alone).
 */
export declare function stateForFace<T extends FaceTarget>(face: FaceDescriptor | undefined, targets: readonly T[]): T | undefined;
/**
 * The face for a state when nothing names one: the standard face for a
 * standard kind, else the first face that accepts the kind, else the icon
 * face. Never the value face for an unknown kind, which would draw an object
 * as text.
 */
export declare function defaultFaceFor(faces: readonly FaceDescriptor[], target: FaceTarget | undefined): string;
/**
 * The face the editor gives a macro: the user's choice if the action can still
 * be drawn with it, else the one its default state names, else the one the
 * action names, else {@link defaultFaceFor} its default state. The result is
 * saved on the macro, since a remote has no catalog.
 */
export declare function pickFace(faces: readonly FaceDescriptor[], targets: readonly FaceTarget[], namedFaceId: string | undefined, chosenFaceId: string | undefined): string;
/**
 * The face a screen draws a macro with: the saved one once loaded, else the
 * default for its kind (a plugin face may not have loaded yet).
 */
export declare function resolveFace(faces: readonly FaceDescriptor[], faceId: string | undefined, kind: ActionStateKind | undefined): string;
/**
 * One face setting, such as the icon or the colors, edited in the macro
 * editor's face block. Each face lists the face settings it depends on, in
 * order, and the macro holds their values.
 *
 * Standard face settings:
 * - `icon`: the macro's icon.
 * - `colors`: foreground and background colors.
 * - `stateIcons`: an icon and colors per live value. Shown for toggle actions, in place of `icon` and `colors`.
 * - `text`: size, prefix and suffix of a shown value (saved in `Macro.faceSettings.text`).
 * - `slider`: what a slider shows, and where a ring puts it (saved in `Macro.faceSettings.slider`).
 * - `meter`: the same for a meter, the slider's read-only twin (saved in `Macro.faceSettings.meter`).
 * - `levels`: colors a range's fill takes past set points, e.g. red from 90% ({@link ColorLevel}; saved in
 *   `Macro.faceSettings.levels`, read with {@link colorLevels} and {@link levelColor}).
 * - `idle`: what a macro shows while its action has no reading, such as nothing playing: the face's
 *   placeholder, or only the macro's background (saved in `Macro.faceSettings.idle`). Any face can list it.
 * - `parts`: a checkbox per part the face declares ({@link FacePart}), all on by default, so the
 *   user can leave some out (saved in `Macro.faceSettings.parts`). At least one stays on.
 */
export type StandardFaceSetting = 'icon' | 'colors' | 'stateIcons' | 'text' | 'slider' | 'meter' | 'levels' | 'idle' | 'parts';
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
/**
 * A piece of a face the user can choose to leave out with the `parts` face
 * setting, e.g. `{ id: 'artist', label: 'Artist' }`. The face reads which are
 * shown from `Macro.faceSettings.parts` (`{ [id]: false }` for each one left out).
 */
export interface FacePart {
    id: string;
    label: string;
}
/**
 * A color a range's fill takes past a point: from `at` up (`75%` load turns
 * yellow), or with `below`, from `at` down (`15%` battery turns red).
 */
export interface ColorLevel {
    /** 0 to 1. */
    at: number;
    color: Color;
    below?: boolean;
}
/**
 * The `levels` face setting as saved: the levels, and whether the user set
 * them. Levels the user never touched are the action's `defaultLevels`, and
 * follow the action when it changes.
 */
export interface ColorLevelsSetting {
    levels: ColorLevel[];
    custom?: boolean;
}
/** A macro's color levels (the `levels` face setting), none if unset. */
export declare function colorLevels(macro: {
    faceSettings?: Record<string, unknown>;
}): ColorLevel[];
/**
 * The color for a reading, or undefined to keep the face's own: of the
 * `below` levels it is under, the lowest; else of the levels it is at or over,
 * the highest.
 */
export declare function levelColor(levels: readonly ColorLevel[], value: number): Color | undefined;
/** Which of a face's parts are shown: each one unless the macro turned it off. */
export declare function shownFaceParts(macro: {
    faceSettings?: Record<string, unknown>;
}, parts: FacePart[]): Set<string>;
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
    /** Parts the user can leave out, when `settings` lists `parts`. */
    parts?: FacePart[];
    /** A library icon standing for the face where the user chooses one, if it has no `styles`. */
    icon?: string;
    /** The ways it can be drawn, for the user to choose from. Read the chosen one with `faceStyle(macro, styles)`. */
    styles?: FaceStyle[];
    /**
     * The state kinds it can draw (`none` for actions with no live state), so the
     * editor offers it for any action reporting one, even another plugin's: a
     * face for `media` is a new look for every now-playing action. Left out, it
     * is only used where an action names it.
     */
    accepts?: FaceAccepts[];
}
/** Checks a face manifest's shape (it comes from an uploaded package). */
export declare function isFaceManifest(value: unknown): value is PluginFaceManifest;
/** Something a plugin lets a web remote do when the computer it follows changes state. */
export interface PluginPowerBehaviorManifest extends PowerBehaviorInfo {
    /**
     * The custom element tag `ui.mjs` defines. It is on the page while the
     * behavior applies, so it starts in `connectedCallback` and is undone in
     * `disconnectedCallback`. It gets `state` and `settings` as properties.
     */
    element: string;
}
/** Checks a power behavior manifest's shape (it comes from an uploaded package). */
export declare function isPluginPowerBehaviorManifest(value: unknown): value is PluginPowerBehaviorManifest;
/** One choice of an action setting, listed by the action or supplied by the plugin at runtime (`list-options`). */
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
