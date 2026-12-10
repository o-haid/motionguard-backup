import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { librarySchema, seedAAOSLibrary } from '../server/library-catalog.js';

const accountsPath=resolve(process.env.DATABASE_PATH||'data/cura.sqlite');
if (!existsSync(accountsPath)) {
  console.log('База акаунтів ще не створена. Комплекси з’являться при першому відкритті бібліотеки лікарем.');
} else {
  const accounts=new DatabaseSync(accountsPath,{readOnly:true});
  const doctors=accounts.prepare("SELECT id FROM accounts WHERE role='doctor'").all();
  const libraryPath=resolve(process.env.MG_DATA_DIR||'data','exercises.sqlite');
  mkdirSync(dirname(libraryPath),{recursive:true});
  const library=new DatabaseSync(libraryPath);
  try {
    library.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    library.exec(librarySchema);
    const imported=doctors.reduce((count,{id})=>count+Number(seedAAOSLibrary(library,id)),0);
    console.log(`Комплекси AAOS додано до бібліотек лікарів: ${imported}. На бібліотеку: 3 комплекси, 12 вправ. Наявні записи збережено.`);
  } finally {library.close();accounts.close();}
}
