type Cell = { readonly key: unknown; value: unknown; isPresent: boolean };

type Block = { readonly cells: Cell[]; next: { block: Block; start: number } | undefined };

type Tag = { readonly key: object; readonly slot: string };

type Index = Record<PropertyKey, Cell | undefined>;

const TAG = Symbol("tag");

const DEAD_CELLS_LIMIT = 32;

let lastTag = 0;

function createIndex() {
  const index: Index = Object.create(null);

  return index;
}

function createBlock() {
  const block: Block = { cells: [], next: undefined };

  return block;
}

const isObjectKey = (key: unknown): key is { [TAG]?: Tag } =>
  (typeof key === "object" && key !== null) || typeof key === "function";

// A tag is a string and not a symbol. When Qt 5.15 frees a symbol, its count of the memory in use becomes wrong, and it can then run the garbage collector at each new object.
function createSlot(key: unknown) {
  if (!isObjectKey(key)) return undefined;
  lastTag += 1;
  const tag: Tag = { key, slot: `object${lastTag}` };

  return Reflect.defineProperty(key, TAG, { value: tag }) ? tag.slot : undefined;
}

// A tag can be inherited from the prototype of the key. A key that cannot hold a tag, such as a frozen object, has no slot.
function findSlot(key: unknown) {
  if (!isObjectKey(key)) return typeof key === "symbol" ? key : `value${String(key)}`;
  const tag = key[TAG];

  return tag?.key === key ? tag.slot : undefined;
}

class HostCollection {
  size = 0;
  block = createBlock();
  textIndex = createIndex();
  slotIndex: Index | undefined = undefined;
  closedIndex: Map<unknown, Cell> | undefined = undefined;

  findCell(key: unknown) {
    let cell: Cell | undefined;

    if (typeof key === "string") cell = this.textIndex[key];
    else {
      const slot = findSlot(key);

      cell = slot === undefined ? this.closedIndex?.get(key) : this.slotIndex?.[slot];
    }

    return cell !== undefined && cell.isPresent ? cell : undefined;
  }

  addCell(cell: Cell) {
    const { key } = cell;

    this.block.cells.push(cell);
    this.size += 1;

    if (typeof key === "string") {
      this.textIndex[key] = cell;

      return;
    }

    const slot = findSlot(key) ?? createSlot(key);

    if (slot === undefined) (this.closedIndex ??= new Map()).set(key, cell);
    else (this.slotIndex ??= createIndex())[slot] = cell;
  }

  writeCell(key: unknown, value: unknown) {
    const cell = this.findCell(key);

    if (cell === undefined) this.addCell({ key: key === 0 ? 0 : key, value, isPresent: true });
    else cell.value = value;
  }

  startBlock(kept: readonly Cell[]) {
    const { block } = this;

    this.block = createBlock();
    this.textIndex = createIndex();
    this.slotIndex = undefined;
    this.closedIndex = undefined;
    this.size = 0;

    for (let position = 0; position < kept.length; position += 1) {
      const cell = kept[position];

      if (cell?.isPresent === true) this.addCell(cell);
    }

    block.next = { block: this.block, start: this.size };
  }

  has(key: unknown) {
    return this.findCell(key) !== undefined;
  }

  // In Qt 5.15, `delete` on a property makes every later read of that object slow. So a removed cell stays in the index until the collection starts a new block.
  delete(key: unknown) {
    const cell = this.findCell(key);

    if (cell === undefined) return false;

    cell.isPresent = false;
    cell.value = undefined;
    this.size -= 1;

    const { cells } = this.block;

    if (cells.length > 2 * this.size + DEAD_CELLS_LIMIT) this.startBlock(cells);

    return true;
  }

  clear() {
    const { cells } = this.block;

    if (cells.length === 0) return;

    for (let position = 0; position < cells.length; position += 1) {
      const cell = cells[position];

      if (cell !== undefined) cell.isPresent = false;
    }

    this.startBlock([]);
  }

  toJSON() {
    return {};
  }
}

class HostCursor {
  block: Block;
  position = 0;

  constructor(block: Block) {
    this.block = block;
  }

  readNext() {
    for (;;) {
      const { cells, next } = this.block;

      while (this.position < cells.length) {
        const cell = cells[this.position];
        this.position += 1;

        if (cell?.isPresent === true) return cell;
      }

      if (next === undefined) return undefined;
      this.block = next.block;
      this.position = next.start;
    }
  }
}

class HostIterator<Item> {
  cursor: HostCursor | undefined;
  readItem: (cell: Cell) => Item;

  constructor(block: Block, readItem: (cell: Cell) => Item) {
    this.cursor = new HostCursor(block);
    this.readItem = readItem;
  }

  next() {
    const cell = this.cursor?.readNext();
    const isDone = cell === undefined;

    if (isDone) this.cursor = undefined;

    const step: IteratorResult<Item, undefined> = isDone
      ? { value: undefined, done: true }
      : { value: this.readItem(cell), done: false };

    return step;
  }

  [Symbol.iterator]() {
    return this;
  }
}

const readKey = (cell: Cell) => cell.key;

const readValue = (cell: Cell) => cell.value;

const readEntry = (cell: Cell) => [cell.key, cell.value] as const;

const readKeyTwice = (cell: Cell) => [cell.key, cell.key] as const;

// The Map and the Set of Qt 5.15 compare a key with every key they hold. With 3000 keys, one read is more than 1000 times slower than a property read. These classes find a key as a property. They cannot have private fields, because esbuild turns a private field into a WeakMap in the step that adds this file.
class HostMap extends HostCollection {
  get [Symbol.toStringTag]() {
    return "Map";
  }

  constructor(entries?: Iterable<readonly [unknown, unknown]> | null) {
    super();

    for (const [key, value] of entries ?? []) this.set(key, value);
  }

  get(key: unknown) {
    return this.findCell(key)?.value;
  }

  set(key: unknown, value: unknown) {
    this.writeCell(key, value);

    return this;
  }

  forEach(visit: (value: unknown, key: unknown, source: this) => void, owner?: unknown) {
    const cursor = new HostCursor(this.block);

    for (let cell = cursor.readNext(); cell !== undefined; cell = cursor.readNext())
      visit.call(owner, cell.value, cell.key, this);
  }

  entries() {
    return new HostIterator(this.block, readEntry);
  }

  keys() {
    return new HostIterator(this.block, readKey);
  }

  values() {
    return new HostIterator(this.block, readValue);
  }

  [Symbol.iterator]() {
    return this.entries();
  }
}

class HostSet extends HostCollection {
  get [Symbol.toStringTag]() {
    return "Set";
  }

  constructor(values?: Iterable<unknown> | null) {
    super();

    for (const value of values ?? []) this.add(value);
  }

  add(value: unknown) {
    this.writeCell(value, undefined);

    return this;
  }

  forEach(visit: (value: unknown, key: unknown, source: this) => void, owner?: unknown) {
    const cursor = new HostCursor(this.block);

    for (let cell = cursor.readNext(); cell !== undefined; cell = cursor.readNext())
      visit.call(owner, cell.key, cell.key, this);
  }

  entries() {
    return new HostIterator(this.block, readKeyTwice);
  }

  keys() {
    return new HostIterator(this.block, readKey);
  }

  values() {
    return new HostIterator(this.block, readKey);
  }

  [Symbol.iterator]() {
    return this.values();
  }
}

export { HostMap as Map, HostSet as Set };
