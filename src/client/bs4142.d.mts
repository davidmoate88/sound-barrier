export function referenceMinutes(period: "day" | "night" | string): number;
export function onTimeCorrection(period: "day" | "night" | string, minutes: number): number;
export const atmosphericRate: readonly number[];
