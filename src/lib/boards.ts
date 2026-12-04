import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Analysis } from "./analysis";
import type { SearchParams, SourceId } from "./types";

/*
 * Saved research = search settings + AGGREGATE stats only (no individual listing rows).
 * Marketplace API terms commonly limit how long listing data may be stored, and I have
 * not verified eBay's or Etsy's retention rules, so the conservative default is to keep
 * only the numbers. Re-run the search to get fresh listings.
 */

export interface BoardSummary {
  id: string;
  name: string;
  createdAt: string;
  query: string;
  sources: SourceId[];
  listingCount: number;
  medianPrice: number | null;
  currency: string | null;
}

export interface Board extends BoardSummary {
  params: SearchParams;
  analysis: Analysis;
  sourceNotes: { source: SourceId; status: string; message?: string }[];
}

const DIR = path.join(process.cwd(), "data", "boards");
const ID_RE = /^[a-z0-9]{6,40}$/;

export const isValidBoardId = (id: string): boolean => ID_RE.test(id);

export function newBoardId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function summarize(b: Board): BoardSummary {
  const { id, name, createdAt, query, sources, listingCount, medianPrice, currency } = b;
  return { id, name, createdAt, query, sources, listingCount, medianPrice, currency };
}

export async function saveBoard(b: Board): Promise<void> {
  await mkdir(DIR, { recursive: true });
  await writeFile(path.join(DIR, `${b.id}.json`), JSON.stringify(b, null, 2), "utf8");
}

export async function readBoard(id: string): Promise<Board | null> {
  if (!isValidBoardId(id)) return null;
  try {
    return JSON.parse(await readFile(path.join(DIR, `${id}.json`), "utf8")) as Board;
  } catch {
    return null;
  }
}

export async function deleteBoard(id: string): Promise<boolean> {
  if (!isValidBoardId(id)) return false;
  try {
    await rm(path.join(DIR, `${id}.json`));
    return true;
  } catch {
    return false;
  }
}

export async function listBoards(): Promise<BoardSummary[]> {
  let files: string[];
  try {
    files = await readdir(DIR);
  } catch {
    return [];
  }
  const boards = await Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .map((f) => readBoard(f.slice(0, -5))),
  );
  return boards
    .filter((b): b is Board => b !== null)
    .map(summarize)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
