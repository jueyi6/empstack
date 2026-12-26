// A TOML text as an object, for the settings of other programs. A line it cannot read is passed over.
export function readToml(text) {
  let at = 0;
  const take = (sticky) => {
    sticky.lastIndex = at;
    const [found] = sticky.exec(text) ?? [];
    at += found?.length ?? 0;
    return found;
  };
  // What stands between two items of a list that goes over several lines.
  const skipLines = () => {
    while (take(/\s+/y) || take(/#[^\n]*/y));
  };
  const fail = () => {
    throw new SyntaxError(`line not read at ${at}`);
  };

  function string() {
    const raw = take(/"""[\s\S]*?"""|'''[\s\S]*?'''/y)?.slice(3, -3) ?? take(/"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/y)?.slice(1, -1);
    return raw ?? fail();
  }
  function path() {
    const keys = [];
    do {
      take(/[ \t]+/y);
      keys.push(take(/[\w-]+/y) ?? string());
      take(/[ \t]+/y);
    } while (take(/\./y));
    return keys;
  }
  function list(end, item) {
    for (skipLines(); !take(end); skipLines()) {
      item();
      skipLines();
      if (!take(/,/y) && !/[\]}]/.test(text[at])) fail();
    }
  }
  function value() {
    take(/[ \t]+/y);
    if (/["']/.test(text[at])) return string();
    if (take(/\[/y)) {
      const items = [];
      list(/\]/y, () => items.push(value()));
      return items;
    }
    if (take(/\{/y)) {
      const table = {};
      list(/\}/y, () => pair(table));
      return table;
    }
    const word = take(/[^\s,\]}#]+/y) ?? fail();
    return word === "true" || (word === "false" ? false : word);
  }
  // The table a key leads to, made on the way. Of an array of tables the last one is meant.
  function tableAt(from, keys) {
    let table = from;
    for (const key of keys) {
      if (!Object.hasOwn(table, key)) Object.defineProperty(table, key, { value: {}, enumerable: true, writable: true });
      table = Array.isArray(table[key]) ? table[key].at(-1) : table[key];
      if (typeof table !== "object") fail();
    }
    return table;
  }
  const set = (table, key, value) => Object.defineProperty(table, key, { value, enumerable: true, writable: true, configurable: true });
  function pair(table) {
    const keys = path();
    if (!take(/=/y)) fail();
    set(tableAt(table, keys.slice(0, -1)), keys.at(-1), value());
  }

  const root = {};
  let table = root;
  for (skipLines(); at < text.length; skipLines()) {
    try {
      const isArray = take(/\[\[/y);
      if (!isArray && !take(/\[/y)) {
        pair(table);
        continue;
      }
      // Until the header is read, what follows belongs to no known table.
      table = {};
      const keys = path();
      const above = tableAt(root, keys.slice(0, -1));
      const key = keys.at(-1);
      if (isArray && !Array.isArray(above[key])) set(above, key, []);
      if (isArray) above[key].push({});
      table = tableAt(above, [key]);
      take(/[^\n]*/y);
    } catch {
      take(/[^\n]*/y);
    }
  }
  return root;
}
