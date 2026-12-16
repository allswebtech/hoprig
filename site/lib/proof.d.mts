export type ProofPart = { text: string; href?: string };
export function dayOf(d: Date): string;
export function readStars(options?: { fetch?: typeof fetch; timeoutMs?: number; now?: () => Date }): Promise<{ stars: number; read: string } | null>;
export function starsOf(data: Record<string, unknown>, env?: Record<string, string | undefined>): { stars: number; read: string };
export function proofParts(data: Record<string, unknown>, env?: Record<string, string | undefined>): ProofPart[];
export function proofMarkdown(data: Record<string, unknown>, env?: Record<string, string | undefined>): string;
