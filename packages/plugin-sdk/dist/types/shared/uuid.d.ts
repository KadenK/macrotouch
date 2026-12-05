/**
 * A v4 UUID that also works over plain HTTP.
 *
 * `crypto.randomUUID` only exists in secure contexts (HTTPS or localhost), so a
 * phone opening the controller by LAN IP does not have it. `getRandomValues` is
 * available everywhere.
 */
export declare function uuid(): string;
