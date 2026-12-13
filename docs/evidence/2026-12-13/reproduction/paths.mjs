import fs from 'node:fs'
import {digest,bytes,referenceHash} from './InvoiceOps-frozen-v1/policies.mjs'
import assert from 'node:assert/strict'
export const root='InvoiceOps-frozen-v1/',dir='baseline/docs/evidence/2026-12-13-seven/'
const b=bytes('run-manifest.json')
assert.equal(digest(b),'4aff70049d3490978cdd9dde9599b5fe09b05ff078e63cb9cdb329fc02204d70')
export const plan=JSON.parse(b)
assert.equal(plan.reference.sha256,referenceHash)
assert.equal(digest(fs.readFileSync('map-ocr.py')),'162ae8193aa8942b8e5cfa2e58e4f83351cbdc906f58193537797f6caf6639db')
export const get=name=>JSON.parse(fs.readFileSync(dir+name,'utf8'))
export const has=name=>fs.existsSync(dir+name)
export const {scheduled:jobs}=plan
export const record=j=>dir+j.seq+'.json'
