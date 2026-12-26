'use strict';

// Several monitors in one autocomplete argument of a Flow card. Homey's own multiple choice only takes values fixed in the
// manifest, so the list offers combinations instead: "Phase A, Phase B, " gives "Phase A, Phase B, Phase C" and so on.

// The items named in full at the start of the text, each followed by a comma, and what is typed after them. Whole names are
// compared (the longest first), so a name with a comma in it works too.
function namedItems(items, query) {
  const chosen = [];
  let rest = String(query || '').trimStart();
  for (;;) {
    const text = rest.toLowerCase();
    const next = items.filter((item) => !chosen.includes(item) && text.startsWith(item.name.toLowerCase()) && /^\s*,/.test(rest.slice(item.name.length)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!next) return { chosen, rest: rest.trim() };
    chosen.push(next);
    rest = rest.slice(next.name.length).replace(/^\s*,\s*/, '');
  }
}

// The combinations to offer for `query`, or null when it does not start with a name and a comma. `items` are a card's own
// results ({ name, data: { id } }); `describe(count)` gives the second line. The ids are kept, not the names.
function combinations(items, query, describe) {
  const { chosen, rest } = namedItems(items, query);
  if (!chosen.length) return null;
  const combine = (list) => ({ name: list.map((item) => item.name).join(', '), description: describe(list.length), data: { ids: list.map((item) => item.data.id) } });
  const more = items.filter((item) => !chosen.includes(item) && item.name.toLowerCase().includes(rest.toLowerCase())).map((item) => combine([...chosen, item]));
  return !rest && chosen.length > 1 ? [combine(chosen), ...more] : more;
}

// The ids of a card's choice: several, one, or the "Any ..." one. Empty when nothing is chosen.
function pickedIds(arg) {
  if (Array.isArray(arg?.data?.ids)) return arg.data.ids;
  const id = arg?.id || arg?.data?.id;
  return id ? [id] : [];
}

module.exports = { combinations, pickedIds };
