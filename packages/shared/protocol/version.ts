/**
 * Sent in every `hello`. The master turns away anyone with another version, so raise it when a message changes in a way
 * that a page or action server from before the change can't handle.
 */
export const PROTOCOL_VERSION = 4
