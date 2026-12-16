export const TOP: number;
export type Release = { heading: string; id: string; version: string | null; date: string | null; block: string; top: string[] };
export function releasesOf(markdown: string): Release[];
export function releaseMarkdown(r: Release): string;
export function splitChangelog(body: string, markdown: string): string;
