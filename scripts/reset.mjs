// Reset only a dedicated InvoiceOps directory. Refuse unexpected contents and links.
import { existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dir = path.resolve(root, process.env.DATA_DIR || 'data');
const files = path.join(dir, 'files');
const database = 'invoiceops.sqlite';
const regular = (p) => existsSync(p) && lstatSync(p).isFile();
const folder = (p) => existsSync(p) && lstatSync(p).isDirectory();

function reset() {
  if (!existsSync(dir)) {
    console.log('No local data to reset.');
    return;
  }
  const refuse = () => {
    throw new Error(
      'Reset refused. Stop the app and check that DATA_DIR contains only the closed InvoiceOps database and its stored files.',
    );
  };
  if (!folder(dir) || !folder(files) || !regular(path.join(dir, database))) refuse();
  if (readdirSync(dir).some((name) => name !== database && name !== 'files')) refuse();
  const documents = readdirSync(files);
  if (documents.some((name) => !/^[a-f0-9]{64}\.(pdf|png|jpg|bin)$/.test(name) || !regular(path.join(files, name)))) refuse();
  for (const name of documents) unlinkSync(path.join(files, name));
  rmdirSync(files);
  unlinkSync(path.join(dir, database));
  rmdirSync(dir);
  console.log('Local InvoiceOps data cleared. Restart with npm start.');
}
reset();
