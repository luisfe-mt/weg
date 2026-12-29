// Types for ipa.mjs, so TypeScript callers can use it without @ts-expect-error.
export interface IpaEntry {
  pos: string;
  genders: string[];
  sounds: { ipa: string; label: string }[];
  formOf?: boolean;
}
export interface Pronunciation {
  status: "exists" | "ambiguous" | "missing";
  kind?: "variants" | "open";
  ipa: string[];
  all: string[];
}
export const IPA_HEADER: string;
export function sliceEntry(entry: unknown): IpaEntry | null;
export function formatIpa(entries: Map<string, IpaEntry[]>): string;
export function parseIpa(tsv: string): Map<string, IpaEntry[]>;
export function loadIpaTable(file?: string): Map<string, IpaEntry[]>;
export const SHOWN_HEADER: string;
export const SHOWN_INSTEAD: Record<string, { ipa: string; why: string }>;
export function shownIpa(
  item: { lemma: string; pos: string; article?: string; pluralOnly?: boolean },
  lemmas: Map<string, IpaEntry[]>,
): string[];
export function formatShown(lemmas: Map<string, IpaEntry[]>): string;
export function pronunciation(
  item: { lemma: string; pos: string; article?: string; pluralOnly?: boolean },
  lemmas: Map<string, IpaEntry[]>,
): Pronunciation;
