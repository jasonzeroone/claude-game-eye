import {createRequire} from 'node:module';
import {join} from 'node:path';
import {lstatSync,readFileSync,readdirSync} from 'node:fs';

const kinds=['replays','examples','candidates','priors','outcomes','experiences','landmarks'];
const schema=[
 'CREATE TABLE profile(name TEXT PRIMARY KEY, version INTEGER, epoch INTEGER) STRICT',
 'CREATE TABLE entries(kind TEXT, label TEXT, body TEXT) STRICT'
];
const maxProfile=16*1024**2;
export const databaseBudget=4*1024**3;

// Work with a private SQLite image. Nothing in a project can select a journal,
// extension, attached database or temporary file used by the connection.
function database(use){
 const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
 const db=new DatabaseSync(':memory:',{allowExtension:false});
 try{
   if(!db.serialize||!db.deserialize)throw Error('Mneme requires Node with SQLite serialization (tested on Node 24.18)');
   db.enableDefensive?.(true);
   db.exec('PRAGMA trusted_schema=OFF;PRAGMA temp_store=MEMORY');
   return use(db);
 }finally{db.close()}
}
export function readProfile(file){
 const st=lstatSync(file,{throwIfNoEntry:false});
 if(!st)return;
 if(!st.isFile()||st.nlink!==1||st.size<512||st.size>maxProfile)throw Error('Unsafe Mneme database');
 return database(db=>{
   db.deserialize(readFileSync(file));
   db.exec('PRAGMA query_only=ON');
   const defs=db.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid LIMIT 3').all();
   if(defs.length!==schema.length||defs.some((r,i)=>r.sql!==schema[i]))throw Error('Invalid Mneme schema');
   const rows=db.prepare('SELECT * FROM profile LIMIT 2').all();
   if(rows.length!==1)throw Error('Invalid Mneme profile');
   const {name:profile,version,epoch}=rows[0];
   const data={profile,version,epoch};
   for(const key of kinds)data[key]=[];
   let n=0;
   for(const {kind,label,body} of db.prepare('SELECT * FROM entries ORDER BY rowid').iterate()){
     if(++n>4096||!kinds.includes(kind)||typeof body!=='string'||body.length>8192)throw Error('Invalid Mneme record');
     const value=JSON.parse(body);
     if(value?.label!==label)throw Error('Inconsistent Mneme label');
     data[kind].push(value);
   }
   return data;
 });
}
export function encodeProfile(dir,data){
 const result=database(db=>{
   for(const sql of schema)db.exec(sql);
   db.prepare('INSERT INTO profile VALUES (?,?,?)').run(data.profile,data.version,data.epoch);
   const add=db.prepare('INSERT INTO entries VALUES (?,?,?)');
   db.exec('BEGIN');
   for(const kind of kinds)for(const row of data[kind])add.run(kind,row.label,JSON.stringify(row));
   db.exec('COMMIT');
   return db.serialize();
 });
 let bytes=result.length;
 for(const name of readdirSync(dir)){
   if(/^profile-[a-z0-9_-]+\.sqlite$/i.test(name)&&name!=='profile-'+data.profile+'.sqlite')bytes+=lstatSync(join(dir,name)).size;
 }
 if(result.length>maxProfile||bytes>databaseBudget)throw Error('Mneme database budget reached');
 return result;
}
