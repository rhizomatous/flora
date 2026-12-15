type PaletteGroup<T> = { name: string; heading?: string; items: T[] };

/** Put title matches before keyword matches, keeping the original order for ties. */
export function rankPaletteGroups<T extends { title: string }>(
  groups: PaletteGroup<T>[],
  query: string,
) {
  const search = query.trim().toLocaleLowerCase();
  if (!search) return groups;

  function rank(item: T | undefined) {
    if (!item) return 4;
    const title = item.title.toLocaleLowerCase();
    if (title === search) return 0;
    if (title.startsWith(search)) return 1;
    if (title.includes(search)) return 2;
    return 3;
  }

  return groups
    .map((group) => ({
      ...group,
      items: group.items.toSorted((a, b) => rank(a) - rank(b)),
    }))
    .toSorted((a, b) => rank(a.items[0]) - rank(b.items[0]));
}
