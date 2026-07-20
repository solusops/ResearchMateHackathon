const WIKI_SELECTION_MERGE_SEPARATOR = /\s+…\s+/

export function getLatestWikiSelection(selectionText: string): string {
  const parts = selectionText.split(WIKI_SELECTION_MERGE_SEPARATOR)
  return (parts[parts.length - 1] ?? selectionText).trim()
}
