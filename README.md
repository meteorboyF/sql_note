# SQL Notes

SQL interview prep — execution order, NULL logic, joins, windows, patterns, performance, internals and data modeling — as a static site. Every example runs on **real PostgreSQL** in the browser ([PGlite](https://pglite.dev), PostgreSQL compiled to WASM), with a visualiser that replays each query one logical stage at a time.

Live: https://meteorboyf.github.io/sql_note/

## Layout

```
index.html, t0-foundations.html, t1-core.html, …   one page per tier (notes + traced examples + problems)
assets/css/style.css
assets/js/core.js     shared by browser and verifier: tokenizer, clause splitter, pipeline stages,
                      join/NULL view queries, result normalisation, expected-output compare, --> notes
assets/js/engine.js   loads PGlite from jsDelivr on first use; one queue; fresh schema per problem
assets/js/site.js     nav, sidebar, SQL highlighting, problem cards (SQ.add)
assets/js/viz.js      visualiser: Pipeline / Join view / NULLs / Edit & run
assets/data/t*.js     problems, one SQ.add({...}) each
tools/verify.js       publish gate (see below)
tools/hooks/pre-commit
```

## Writing a problem

Each solution line ends with `--> explanation` (valid SQL: it is a `--` comment). Expected output is a pipe table:

```js
SQ.add({
  id: 't1-example', group: 't1:nulls', title: '…', level: 'easy',
  links: { lc: { n: 183, slug: 'customers-who-never-order' } },
  prompt: `<p>…</p>`, idea: `<p>…</p>`,
  schema: `CREATE TABLE …;`, data: `INSERT INTO …;`,
  sql: String.raw`
SELECT name        --> what this line does
FROM customers;    --> …
`,
  expected: `name\nHenry`,
  // optional: stages, nulls, wrong, mistakes, dialects, tryit, checks, perf, ordered
});
```

Single-SELECT queries get their pipeline automatically; set operations and data-changing statements declare `stages: [{name, sql, note, after?, lines?}]`. A stage query may return `_keep` (struck rows) and `_grp`/`_key` (group bands).

## Verify before every commit

```
npm install                      # once: installs PGlite for Node
git config core.hooksPath tools/hooks   # once: runs verify on every commit
npm run verify                   # or: node tools/verify.js [id-filter]
```

`verify.js` builds every problem's tables in PGlite, runs the solution, every pipeline stage, the join/NULL views, every try-it answer, every extra check and every "wrong query" (which must fail with the stated error or return the stated wrong rows), compares against expected output, fails on any line without a `-->` note, and checks that pages reference only existing problems and cache-busted assets.

When you change files under `assets/`, bump the `?v=` number on the links in the HTML pages.
