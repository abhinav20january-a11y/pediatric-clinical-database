/** Run explicitly with MYSQL_TEST_PASSWORD against a disposable MySQL database. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import mysql from 'mysql2/promise';
import express from 'express';

const password = process.env.MYSQL_TEST_PASSWORD;
const config = {
  host: process.env.MYSQL_TEST_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_TEST_PORT || 3307),
  user: process.env.MYSQL_TEST_USER || 'root',
  password,
  multipleStatements: true,
};
const root = new URL('../../', import.meta.url);

// The schema uses a different delimiter around its two trigger definitions.
async function installSchema(db, sql) {
  const [tables, triggers] = sql.split('DELIMITER $$');
  await db.query(tables);
  for (const trigger of triggers.replace('DELIMITER ;', '').split('$$')) {
    if (/CREATE TRIGGER/.test(trigger)) await db.query(trigger);
  }
}

test('numeric projection, migration, API validation and answer history', {
  skip: !password && 'Set MYSQL_TEST_PASSWORD to run against an isolated database',
}, async (t) => {
  const name = `pediatric_numeric_test_${Date.now()}`;
  const admin = await mysql.createConnection(config);
  let server;
  let pool;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });

  const schema = await fs.readFile(new URL('database/schema.sql', root), 'utf8');
  const migration = await fs.readFile(new URL('database/migrations/20261204_index_dynamic_numeric_values.sql', root), 'utf8');
  // First reproduce an existing installation without the new generated column.
  const legacy = schema
    .replace(/  -- Match JavaScript[\s\S]*?\) STORED,\n/, '')
    .replace(/  -- Supports numeric ranges[^\n]*\n  INDEX idx_field_numeric[^\n]*\n/, '');
  assert.notEqual(legacy, schema);
  await installSchema(admin, legacy.replaceAll('pediatric_clinic', name));
  const seed = await fs.readFile(new URL('database/seed.sql', root), 'utf8');
  await admin.query(seed.replaceAll('pediatric_clinic', name));
  const snapshot = async () => {
    const [values] = await admin.query('SELECT custom_value_id,value_json,version FROM clinical_custom_field_values ORDER BY custom_value_id');
    const [history] = await admin.query('SELECT * FROM clinical_custom_field_value_history ORDER BY history_id');
    return { values, history };
  };
  const before = await snapshot();
  await admin.query(migration);
  assert.deepEqual(await snapshot(), before, 'Migration must preserve JSON and history');

  const [[column]] = await admin.query("SELECT EXTRA,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='clinical_custom_field_values' AND COLUMN_NAME='value_numeric'", [name]);
  assert.equal(column.DATA_TYPE, 'double');
  assert.match(column.EXTRA, /STORED GENERATED/);
  const [index] = await admin.query("SHOW INDEX FROM clinical_custom_field_values WHERE Key_name='idx_field_numeric'");
  assert.deepEqual(index.map(row => row.Column_name), ['custom_field_id', 'value_numeric']);
  assert.ok(index.every(row => row.Index_type === 'BTREE'));

  const samples = [0, -2, 4.125, 1e-20, 1e30, Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, '4', 'abc', true, false, [], {}, null];
  for (let i = 0; i < samples.length; i++) {
    const [field] = await admin.execute("INSERT INTO clinical_custom_fields(context_type,field_key,label,field_type,created_by) VALUES('visit',?,?,'text',1)", [`test_${i}`, `Test ${i}`]);
    await admin.execute('INSERT INTO clinical_custom_field_values(custom_field_id,visit_id,value_json,recorded_by) VALUES(?,3,?,1)', [field.insertId, JSON.stringify(samples[i])]);
    const [[row]] = await admin.execute('SELECT value_numeric FROM clinical_custom_field_values WHERE custom_field_id=?', [field.insertId]);
    assert.equal(row.value_numeric, typeof samples[i] === 'number' ? samples[i] : null);
  }
  const [field] = await admin.execute("INSERT INTO clinical_custom_fields(context_type,field_key,label,field_type,created_by) VALUES('visit','sql_null','SQL null','text',1)");
  await admin.execute('INSERT INTO clinical_custom_field_values(custom_field_id,visit_id,value_json,recorded_by) VALUES(?,3,NULL,1)', [field.insertId]);
  const [[nullRow]] = await admin.execute('SELECT value_numeric FROM clinical_custom_field_values WHERE custom_field_id=?', [field.insertId]);
  assert.equal(nullRow.value_numeric, null);

  Object.assign(process.env, { DB_HOST: config.host, DB_PORT: String(config.port), DB_USER: config.user, DB_PASSWORD: password, DB_NAME: name });
  const { default: router } = await import('../src/routes/dynamic-fields.js');
  ({ pool } = await import('../src/db.js'));
  const app = express(); app.use(express.json()); app.use('/fields', router);
  app.use((error, req, res, next) => res.status(error.status || 400).json({ error: error.message }));
  server = await new Promise(resolve => { const handle = app.listen(0, '127.0.0.1', () => resolve(handle)); });
  const base = `http://127.0.0.1:${server.address().port}/fields/visit`;
  const request = (path, method, body) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let response = await request('', 'POST', { key: 'pain_test', label: 'Pain', type: 'number', validationRules: { min: 0, max: 10 } });
  assert.equal(response.status, 201);
  const { customFieldId } = await response.json();
  const save = value => request('/records/3', 'PUT', { values: { [customFieldId]: value } });
  assert.equal((await save(4.125)).status, 200);
  assert.equal((await save(6)).status, 200);
  assert.equal((await save(6)).status, 200); // Unchanged values must not create another revision.
  for (const invalid of ['6', 11, -1]) assert.notEqual((await save(invalid)).status, 200);
  const [[current]] = await admin.execute('SELECT value_json,value_numeric,version FROM clinical_custom_field_values WHERE custom_field_id=?', [customFieldId]);
  assert.equal(current.value_numeric, 6); assert.equal(current.version, 2);
  const [history] = await admin.execute('SELECT h.version,h.value_json FROM clinical_custom_field_value_history h JOIN clinical_custom_field_values v USING(custom_value_id) WHERE v.custom_field_id=? ORDER BY h.version', [customFieldId]);
  assert.deepEqual(history.map(row => Number(row.value_json)), [4.125, 6]);
  assert.equal((await save(null)).status, 200);
  const [[cleared]] = await admin.execute('SELECT value_numeric,deleted_at,version FROM clinical_custom_field_values WHERE custom_field_id=?', [customFieldId]);
  assert.equal(cleared.value_numeric, null); assert.ok(cleared.deleted_at); assert.equal(cleared.version, 3);
  assert.equal((await save(5)).status, 200);
  const [range] = await admin.execute('SELECT value_numeric FROM clinical_custom_field_values WHERE custom_field_id=? AND value_numeric BETWEEN 4 AND 6 AND deleted_at IS NULL', [customFieldId]);
  assert.deepEqual(range.map(row => row.value_numeric), [5]);
  const [plan] = await admin.query('EXPLAIN FORMAT=JSON SELECT custom_value_id FROM clinical_custom_field_values FORCE INDEX (idx_field_numeric) WHERE custom_field_id=? AND value_numeric BETWEEN 4 AND 6', [customFieldId]);
  // With tiny fixtures the optimizer may prefer another existing index.
  // FORCE INDEX here verifies that the new B-tree supports a range scan.
  const explanation = JSON.parse(plan[0].EXPLAIN);
  assert.match(JSON.stringify(explanation), /idx_field_numeric/);
  assert.match(JSON.stringify(explanation), /range/);

  // Also verify the fresh schema includes the same generated expression and index.
  const fresh = name + '_fresh';
  try {
    await installSchema(admin, schema.replaceAll('pediatric_clinic', fresh));
    const [[freshColumn]] = await admin.query("SELECT GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='clinical_custom_field_values' AND COLUMN_NAME='value_numeric'", [fresh]);
    assert.match(freshColumn.GENERATION_EXPRESSION, /json_type/i);
  } finally { await admin.query(`DROP DATABASE IF EXISTS \`${fresh}\``); }
});
