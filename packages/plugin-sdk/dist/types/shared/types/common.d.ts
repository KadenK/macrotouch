export interface Color {
    r: number;
    g: number;
    b: number;
}
export declare function createColor(r: number, g: number, b: number): Color;
export declare function colorToHex(color: Color): string;
export declare function colorFromHex(hex: string): Color;
export declare function getContrastColor(color: Color): string;
