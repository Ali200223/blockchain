// Version 1 hashes remain unchanged. Validate both stores before repairing
// derived metadata. Never infer missing leaves from the mutable SQL source.
const { pool } = require("../../config/mysql");

const conflict = message => Object.assign(new Error(message), { status: 409 });
const pointers = ["ledger_block_height", "ledger_block_hash", "ledger_commit_key",
  "ledger_item_idx", "ledger_committed_at"];
const linked = pointers.map(k => k + " IS NOT NULL").join(" OR ");

function checkPointer(row, block, item) {
  const values = [block.height, block.blockHash, block.commitKey, item.idx, block.createdAt];
  let missing = false;
  for (const [index, field] of pointers.entries()) {
    const actual = row[field];
    if (actual == null) {
      missing = true;
      continue;
    }
    // The existing SQL TIMESTAMP columns store seconds and Mongo stores milliseconds.
    const same = field === "ledger_committed_at"
      ? Math.abs(actual - block.createdAt) < 1000
      : actual === values[index];
    if (!same) throw conflict("Ledger pointer conflicts with verified block");
  }
  return missing ? values : null;
}

async function repairPointer({ table, row, values }) {
  // Table names come only from the fixed chain source list. Never replace
  // a populated pointer, including one set after our validation read.
  const set = pointers.map(k => k + " = COALESCE(" + k + ", ?)").join(", ");
  const prior = pointers.map(k => k + " <=> ?").join(" AND ");
  const [result] = await pool.query(
    "UPDATE " + table + " SET " + set + " WHERE id=? AND " + prior,
    [...values, row.id, ...pointers.map(k => row[k])]);
  if (result.affectedRows !== 1) throw conflict("Ledger pointer changed during recovery");
}

function createInspector({ normalizeItem, sha256Hex, canonicalStringify, merkleRootHex }) {
  function checkHeader(block, items, previous) {
    const { height, prevHash, merkleRoot, commitKey, sealedByUserId } = block;
    if (prevHash !== previous || !Number.isSafeInteger(height) || height < 1 ||
        typeof sealedByUserId !== "string" || !(block.createdAt instanceof Date) ||
        block.itemsCount !== items.length || !items.length) {
      throw conflict("Incomplete or inconsistent block at height " + height);
    }
    const leaves = items.map((item, index) => {
      const digest = sha256Hex(canonicalStringify({ source: item.source, payload: item.payload }));
      if (item.idx !== index || item.blockHeight !== height || item.sourceId !== item.payload?.id ||
          !Number.isSafeInteger(item.sourceId) || item.sourceId <= 0 ||
          digest !== item.payloadHash || (item.createdAt?.toISOString?.() ?? null) !== item.payload.createdAt) {
        throw conflict("Ledger item mismatch at height " + height);
      }
      return digest;
    });
    if (merkleRootHex(leaves) !== merkleRoot ||
        sha256Hex([height, prevHash, merkleRoot].join("|")) !== commitKey ||
        sha256Hex(canonicalStringify({ height, prevHash, merkleRoot, commitKey, sealedByUserId })) !== block.blockHash) {
      throw conflict("Block commitment mismatch at height " + height);
    }
  }

  return async function inspect(db, cols, { audit, maxBlocks = Infinity, guard } = {}) {
    const tables = audit ? ["security_logs"] : ["wallet_transactions", "trade_fills"];
    const seen = new Map(tables.map(t => [t, { ids: new Set(), linked: 0, last: 0 }]));
    const repairs = [];
    let previous = sha256Hex("GENESIS");
    let verified = 0;
    let count = 0;
    let tip = null;
    const blocks = db.collection(cols.blocks).find({}).sort({ height: 1 });
    for await (const block of blocks) {
      if (verified >= maxBlocks) throw conflict("Verification limit reached before chain tip");
      if (block.height !== verified + 1) throw conflict("Nonconsecutive block height");
      const items = await db.collection(cols.items).find({ blockId: block._id }).sort({ idx: 1 }).toArray();
      checkHeader(block, items, previous);
      for (const item of items) {
        const source = seen.get(item.source);
        if (!source || source.ids.has(item.sourceId)) throw conflict("Unexpected or duplicate ledger source");
        source.ids.add(item.sourceId);
        source.last = Math.max(source.last, item.sourceId);
      }
      for (const table of tables) {
        const group = items.filter(i => i.source === table);
        if (!group.length) continue;
        const [rows] = await pool.query("SELECT * FROM " + table + " WHERE id IN (?)",
          [group.map(i => i.sourceId)]);
        const byId = new Map(rows.map(r => [r.id, r]));
        for (const item of group) {
          const row = byId.get(item.sourceId);
          if (!row || normalizeItem(table, row).payloadHash !== item.payloadHash) {
            throw conflict("SQL source mismatch at height " + block.height);
          }
          if (pointers.some(k => row[k] != null)) seen.get(table).linked++;
          const values = checkPointer(row, block, item);
          if (values) repairs.push({ table, row, values });
        }
      }
      verified++;
      count += items.length;
      previous = block.blockHash;
      tip = { height: verified, blockHash: previous };
    }
    if (await db.collection(cols.items).countDocuments() !== count) throw conflict("Orphan ledger item");
    const cursors = [];
    for (const [table, state] of seen) {
      const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM " + table + " WHERE " + linked);
      if (row.n !== state.linked) throw conflict("SQL pointer without corresponding leaf");
      const cursor = await db.collection(cols.cursors).findOne({ _id: table });
      const value = cursor ? cursor.lastId : 0;
      if (!Number.isSafeInteger(value) || value < 0 || value > state.last ||
          (value > 0 && !state.ids.has(value))) throw conflict("Contradictory settlement cursor");
      if (value !== state.last) cursors.push({ table, cursor, lastId: state.last });
    }
    if ((repairs.length || cursors.length) && !guard) throw conflict("Ledger metadata requires reconciliation");
    for (const repair of repairs) {
      await guard();
      await repairPointer(repair);
    }
    for (const { table, cursor, lastId } of cursors) {
      await guard();
      const filter = { _id: table, lastId: cursor ? cursor.lastId : { $exists: false } };
      const result = await db.collection(cols.cursors).updateOne(filter,
        { $set: { lastId, updatedAt: new Date() } }, { upsert: !cursor });
      if (!(result.matchedCount || result.upsertedCount)) throw conflict("Settlement cursor changed");
    }
    return { ok: true, verified, checkedBlocks: verified, tip,
      relinked: repairs.length, cursorsRepaired: cursors.length };
  };
}

module.exports = { createInspector };
