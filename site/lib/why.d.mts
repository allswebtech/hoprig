export type ChainStep = { lead: string; short: string; rest: string; named?: boolean };
export const PILLARS: string[];
export const CHAIN: ChainStep[];
export function chainNote(): string;
export function chainPart(): { html: string; md: string };
