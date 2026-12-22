const assert=require('node:assert/strict'),loc=require('node:module').createRequire(process.cwd()+'/backend/server/package.json')
loc('./src/config/loadEnv')
const {pool}=loc('./src/config/mysql')
async function run(){
 const [rows]=await pool.query("select TABLE_TYPE t,count(*) n from information_schema.tables where table_schema=DATABASE() group by TABLE_TYPE")
 assert.equal(rows.find(r=>r.t==='BASE TABLE').n,17);assert.equal(rows.find(r=>r.t==='VIEW').n,4)
 assert.equal((await pool.query("select count(*) n from schema_migrations"))[0][0].n,16)
 await pool.end()
 console.log('17 tables 4 views 16 migrations')
 for(const [uri,n] of [[process.env.MONGO_URI,14],[loc('dotenv').parse(require('fs').readFileSync('backend/server/Server_3/.env')).SERVER3_MONGO_URI,8]]){
 const mg=new (loc('mongodb').MongoClient)(uri)
 const db=mg.db(), names=await db.listCollections().toArray()
 assert.equal(names.length,n)
 let indexes=0
 for(const x of names)indexes+=(await db.collection(x.name).indexes()).length
 console.log(db.databaseName,n,indexes)
 await mg.close()
 }
}
run().catch(e=>{console.log(e.name,e.code);process.exit(1)})
