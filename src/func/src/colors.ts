import { invalid, text } from "./actions.js";

/** The background colors of the tags in the web app's lists, as CSS colors. */
export type Colors = {
  /** By folder name in lower case, wherever the folder is. */
  folders: Record<string, string>;
  /** For the other folders, one worked out from each name. */
  otherFolders: string[];
  /** In turn to each mailbox, by its place among the mailbox names. */
  mailboxes: string[];
};

// See-through, so the text stays readable in light and dark.
export const DEFAULT_COLORS: Colors = {
  folders: { inbox: "#0ea5e955", desk: "#84cc1655", drawer: "#d9770655", archive: "#64748b55" },
  otherFolders: ["#06b6d455", "#6366f155", "#d946ef55", "#f43f5e55"],
  mailboxes: ["#3b82f640", "#f9731640", "#22c55e40", "#a855f740", "#ec489940", "#14b8a640", "#eab30840", "#ef444440"],
};

export interface ColorStore {
  read(): Promise<Colors | undefined>;
  /** Leaves colors that are already saved. */
  create(colors: Colors): Promise<void>;
  /** Replaces the saved colors. */
  save(colors: Colors): Promise<void>;
}

const COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([0-9a-z.,%/ -]+\))$/i;

function color(value: unknown, field: string): string {
  const result = text(value, field, 40);
  if (!COLOR.test(result)) throw invalid(`"${field}" needs colors such as #0ea5e955`);
  return result;
}

function palette(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > 20) throw invalid(`"${field}" must list up to 20 colors`);
  return value.map((item) => color(item, field));
}

/** The colors sent from the Control plane. */
export function parseColors(value: unknown): Colors {
  const { folders, otherFolders, mailboxes } = (value ?? {}) as Record<string, unknown>;
  if (!folders || typeof folders !== "object" || Array.isArray(folders) || Object.keys(folders).length > 50) {
    throw invalid("\"folders\" must give up to 50 folder names their colors");
  }
  return {
    folders: Object.fromEntries(Object.entries(folders).map(
      ([name, chosen]) => [text(name, "folder name", 100).toLowerCase(), color(chosen, "folders")])),
    otherFolders: palette(otherFolders, "otherFolders"),
    mailboxes: palette(mailboxes, "mailboxes"),
  };
}

/** The configured colors. The defaults are saved the first time, so that they can be edited. */
export async function configuredColors(store: ColorStore): Promise<Colors> {
  const saved = await store.read();
  if (saved) return saved;
  await store.create(DEFAULT_COLORS);
  return DEFAULT_COLORS;
}
