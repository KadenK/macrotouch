import { type ActionSetting } from './action';
/**
 * Power states: whether the computer behind an action server is in use, and
 * what a remote does about it. Guide: `docs/power-states.md`.
 */
/**
 * - `active`: awake with a display on. Also reported when the action server can't tell.
 * - `screen-off`: awake, but every display is off.
 * - `asleep`: suspended. Reported just before it happens.
 * - `offline`: no contact for {@link OFFLINE_GRACE_MS}. Only ever worked out, never reported:
 *   by the master for an action server, and by a remote that has lost the master itself.
 */
export type PowerState = 'active' | 'screen-off' | 'asleep' | 'offline';
export declare const POWER_STATES: readonly PowerState[];
export declare const POWER_STATE_LABELS: Record<PowerState, string>;
/** The states in which the computer isn't in use. */
export type AwayState = Exclude<PowerState, 'active'>;
export declare const AWAY_STATES: readonly AwayState[];
/** What an action server can say about itself. */
export type ReportedPowerState = Exclude<PowerState, 'offline'>;
export declare const isReportedPowerState: (value: unknown) => value is ReportedPowerState;
/** How long contact has to be lost before a computer counts as `offline`, so a dropped connection or a restart doesn't. */
export declare const OFFLINE_GRACE_MS = 30000;
/** Something a client can do when the action server it follows changes state. Declared as data, so the editor can offer it. */
export interface PowerBehaviorInfo {
    /** Unique within the client. A plugin's is `<pluginId>/<id>`. */
    id: string;
    label: string;
    /** One line shown under the label. */
    description?: string;
    /**
     * - `held` (default): applies for as long as the computer is in one of the
     *   away states the user picks, and is undone after.
     * - `change`: done on every change, `active` included, and told the new state.
     *   The user only turns it on or off, and it starts off.
     */
    mode?: 'held' | 'change';
    /** What the user sets for it. */
    settings?: ActionSetting[];
    /** `held` only: the away states it applies in until the user chooses. */
    defaultStates?: AwayState[];
}
/** What the user chose for one behavior. A field left out is at its default. */
export interface PowerBehaviorChoice {
    /** For a `change` behavior. */
    enabled?: boolean;
    /** For a `held` one. */
    states?: AwayState[];
    settings?: Record<string, unknown>;
}
/** The user's choices by behavior id. One left out does what it does by default. */
export type PowerBehaviorChoices = Record<string, PowerBehaviorChoice>;
/** What a client says about itself. Every field is its own claim: for display and configuration, never for access. */
export interface ClientInfo {
    /** What kind of client it is, e.g. `web`. */
    type: string;
    version?: string;
    powerBehaviors?: PowerBehaviorInfo[];
}
/** Whether a behavior is in use at all, and, for a `held` one, in which states. */
export declare function powerBehaviorUse(behavior: PowerBehaviorInfo, choice: PowerBehaviorChoice | undefined): {
    enabled: boolean;
    states: readonly AwayState[];
};
/** Checks a declared behavior's shape (it comes from a client, or a plugin's manifest). */
export declare function isPowerBehaviorInfo(value: unknown): value is PowerBehaviorInfo;
/** Checks what a client says about itself. */
export declare function isClientInfo(value: unknown): value is ClientInfo;
/** Checks saved {@link PowerBehaviorChoices}. */
export declare function isPowerBehaviorChoices(value: unknown): value is PowerBehaviorChoices;
