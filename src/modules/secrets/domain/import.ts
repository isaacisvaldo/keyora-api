import { invalid } from '../../../shared/domain/model';

export const secretName = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const MAX_VALUE_BYTES = 32 * 1024;
export const MAX_IMPORT_ITEMS = 100;

export function validateValue(value: string): void {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value, 'utf8') > MAX_VALUE_BYTES ||
    value.includes('\x00')
  ) {
    throw invalid('INVALID_SECRET_VALUE');
  }
}

export function parseImport(format: 'env' | 'json', content: string): [string, string][] {
  const entries = new Map<string, string>();
  function insert(key: string, value: unknown) {
    if (!secretName.test(key) || typeof value !== 'string' || entries.has(key))
      throw invalid('INVALID_IMPORT_ENTRY');
    validateValue(value);
    entries.set(key, value);
    if (entries.size > MAX_IMPORT_ITEMS) throw invalid('IMPORT_TOO_MANY_ENTRIES');
  }
  if (format === 'json') {
    // Parse the top-level pairs one at a time so duplicate names cannot be silently overwritten.
    const pair = /\s*("(?:[^"\\\u0000-\u001f]|\\.)*")\s*:\s*("(?:[^"\\\u0000-\u001f]|\\.)*")\s*/y;
    const input = content.trim();
    if (!input.startsWith('{') || !input.endsWith('}')) throw invalid('INVALID_IMPORT_JSON');
    let cursor = 1;
    if (input.slice(cursor, -1).trim()) {
      while (cursor < input.length - 1) {
        pair.lastIndex = cursor;
        const match = pair.exec(input);
        if (!match) throw invalid('INVALID_IMPORT_JSON');
        try {
          insert(JSON.parse(match[1]), JSON.parse(match[2]));
        } catch (error) {
          if (error instanceof SyntaxError) throw invalid('INVALID_IMPORT_JSON');
          throw error;
        }
        cursor = pair.lastIndex;
        if (cursor === input.length - 1) break;
        if (input[cursor] !== ',' || input.slice(cursor + 1, -1).trim() === '')
          throw invalid('INVALID_IMPORT_JSON');
        cursor++;
      }
    }
  } else {
    const input = content.replace(/\r\n/g, '\n');
    const line = /[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*/y;
    const quoted = /"(?:[^"\\]|\\[\s\S])*"|'[^']*'|`[^`]*`/y;
    const tail = /[ \t]*(?:#[^\n]*)?(?:\n|$)/y;
    let cursor = 0;
    while (cursor < input.length) {
      tail.lastIndex = cursor;
      const blank = tail.exec(input);
      if (blank && tail.lastIndex > cursor) {
        cursor = tail.lastIndex;
        continue;
      }
      line.lastIndex = cursor;
      const name = line.exec(input);
      if (!name) throw invalid('INVALID_IMPORT_ENV');
      cursor = line.lastIndex;
      const first = input[cursor];
      if (first === '"' || first === "'" || first === '`') {
        quoted.lastIndex = cursor;
        const match = quoted.exec(input);
        if (!match) throw invalid('INVALID_IMPORT_ENV');
        let value = match[0].slice(1, -1);
        if (first === '"')
          value = value.replace(
            /\\([nr"\\])/g,
            (_, char: string) => ({ n: '\n', r: '\r', '"': '"', '\\': '\\' })[char] ?? char,
          );
        insert(name[1], value);
        tail.lastIndex = quoted.lastIndex;
        if (!tail.exec(input)) throw invalid('INVALID_IMPORT_ENV');
        cursor = tail.lastIndex;
      } else {
        const end = input.indexOf('\n', cursor);
        insert(
          name[1],
          input
            .slice(cursor, end === -1 ? input.length : end)
            .split('#')[0]
            .trim(),
        );
        cursor = end === -1 ? input.length : end + 1;
      }
    }
  }
  if (!entries.size) throw invalid('IMPORT_EMPTY');
  return [...entries];
}
