export type OSPlatform = 'win32' | 'darwin' | 'linux' | 'freebsd' | 'openbsd' | 'sunos' | 'aix' | string;
export declare const getPlatform: () => OSPlatform;
export declare const isWindows: () => boolean;
export declare const isMac: () => boolean;
export declare const isLinux: () => boolean;
export declare const getDefaultShell: () => string;
