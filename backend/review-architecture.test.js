"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { reviewHandlers } = require("./reviews");
const { adminHandlers } = require("./admin");
const { ReviewRepository } = require("./src/repositories/ReviewRepository");
const { ReviewService } = require("./src/services/ReviewService");
const { SESSION_DURATION } = require("./auth-session");
const now = 1800000000000;
const user = {role_code:"utilisateur",is_active:true,deactivated_at:null};
const body = {rating:5,comment:"Avis fictif"};
const request = () => ({session:{userId:"7",loggedAt:now},params:{id:"9"},body:{...body},query:{}});
const response = () => ({statusCode:200,status(n){this.statusCode=n;return this;},json(body){this.body=body;}});
function fixture(rows, failure=-1) {
  const calls=[], events=[];
  const database = {
    async query(sql, values) {calls.push([sql,values]);return {rows:[{...user,role_code:"administrateur"}]};},
    async transaction(work) {
      events.push("begin");let index=0;
      try {const result=await work({query:async(sql,values)=>{calls.push([sql,values]);if(index===failure)throw new Error("SQL SECRET");return {rows:rows[index++] || []};}});events.push("commit");return result;}
      catch(error){events.push("rollback");throw error;}
    }
  };
  return {database,calls,events};
}
test("creation : session absente/expiree, base absente et validation avant transaction",async()=>{
  for(const change of [{session:null},{session:{userId:"7",loggedAt:now-SESSION_DURATION}},{params:{id:"0"}},{body:{rating:1,comment:"<script>"}},{body:{...body,extra:true}}]) {
    const f=fixture([]),res=response();await reviewHandlers({database:f.database,now:()=>now}).create({...request(),...change},res);
    assert.equal(res.statusCode,change.session===null || change.session?401:change.params?404:400);assert.deepEqual(f.events,[]);
  }
  const res=response();await reviewHandlers({database:null,now:()=>now}).create(request(),res);assert.equal(res.statusCode,503);
});
test("creation : droits, propriete, statut et doublon annulent la transaction",async()=>{
  for(const [rows,status] of [ [[],401],[[{...user,is_active:false}],401],[[{...user,deactivated_at:new Date()}],401],[[{...user,role_code:"employe"}],403],[[user],404],[[user,{status_code:"livre"}],409],[[user,{status_code:"terminee",is_demo:true}],409]]) {
    const f=fixture(rows.map(x=>[x])),res=response();await reviewHandlers({database:f.database,now:()=>now}).create(request(),res);
    assert.equal(res.statusCode,status);assert.deepEqual(f.events,["begin","rollback"]);
  }
});
test("creation : meme transaction, verrous, valeurs parametrees et propagation des pannes",async()=>{
  for(const failure of [-1,0,1,2]) {
    const f=fixture([[user],[{status_code:"terminee",is_demo:true}],[{id:"10"}]],failure),res=response();
    await reviewHandlers({database:f.database,now:()=>now}).create(request(),res);
    assert.equal(res.statusCode,failure<0?201:503);assert.deepEqual(f.events,["begin",failure<0?"commit":"rollback"]);
    assert.ok(!JSON.stringify(res.body).includes("SECRET"));
    if(failure<0){assert.match(f.calls[0][0],/FOR SHARE$/);assert.match(f.calls[1][0],/user_id=\$2 FOR SHARE$/);assert.deepEqual(f.calls[1][1],["9","7"]);assert.match(f.calls[2][0],/ON CONFLICT\(order_id\) DO NOTHING/);assert.deepEqual(f.calls[2][1],["9",5,"Avis fictif",true]);}
  }
});
test("moderation : recontrole des droits sous verrou avant toute lecture de l'avis",async()=>{
  for(const role of ["employe","utilisateur"]) {
    const f=fixture([[{...user,role_code:role}]]),res=response();
    await adminHandlers({database:f.database,now:()=>now}).moderateReview({...request(),body:{status:"valide"}},res);
    assert.equal(res.statusCode,403);assert.equal(f.calls.length,2);assert.match(f.calls[1][0],/FOR SHARE$/);assert.deepEqual(f.events,["begin","rollback"]);
  }
});
test("moderation : transitions, replay, commandes absentes et erreurs SQL",async()=>{
  for(const [status,order,decision,expected,replayed] of [["en_attente","terminee","valide",200,false],["en_attente","terminee","refuse",200,false],["valide","terminee","valide",200,true],["refuse","terminee","refuse",200,true],["valide","terminee","refuse",409],["refuse","terminee","valide",409],["en_attente","livre","valide",409],["valide",null,"valide",409]]) {
    const f=fixture([[{...user,role_code:"administrateur"}],[{order_id:"8",moderation_status:status}],order?[{status_code:order}]:[],[]]),res=response();
    await adminHandlers({database:f.database,now:()=>now}).moderateReview({...request(),body:{status:decision}},res);
    assert.equal(res.statusCode,expected);assert.deepEqual(f.events,["begin",expected===200?"commit":"rollback"]);
    assert.match(f.calls[2][0],/FOR UPDATE$/);assert.match(f.calls[3][0],/FOR SHARE$/);
    if(expected===200){assert.deepEqual(res.body,{replayed});if(!replayed)assert.deepEqual(f.calls[4][1],[decision,"7","9"]);else assert.equal(f.calls.length,4);}
  }
  for(const failure of [0,1,2,3]) {
    const f=fixture([[{...user,role_code:"administrateur"}],[{order_id:"8",moderation_status:"en_attente"}],[{status_code:"terminee"}],[]],failure),res=response();
    await adminHandlers({database:f.database,now:()=>now}).moderateReview({...request(),body:{status:"valide"}},res);
    assert.equal(res.statusCode,503);assert.deepEqual(f.events,["begin","rollback"]);assert.ok(!JSON.stringify(res.body).includes("SECRET"));
  }
});
test("service : injection et liste filtrable sans transaction",async()=>{
  const calls=[];const service=new ReviewService({findAll:async(...args)=>{calls.push(args);return [];}});
  assert.deepEqual(await service.findAll({}),[]);assert.deepEqual(await service.findAll({status:"refuse",offset:"50"}),[]);assert.deepEqual(calls,[["en_attente",0],["refuse",50]]);
  await assert.rejects(service.findAll({status:"other"}));await assert.rejects(service.findAll({offset:"-1"}));
});

test("SQL isole : rollback reel apres insertion et moderation, doublon concurrent",async()=>{
  const { PGlite } = require("@electric-sql/pglite");
  const db=new PGlite();let failAfterWrite=false;
  try {
    await db.exec(`CREATE SCHEMA vg;
      CREATE TABLE vg.users(id bigint PRIMARY KEY,role_code text,is_active boolean,deactivated_at timestamptz);
      CREATE TABLE vg.orders(id bigint PRIMARY KEY,user_id bigint,status_code text,is_demo boolean);
      CREATE TABLE vg.reviews(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,order_id bigint UNIQUE,rating int,comment text,is_demo boolean,moderation_status text DEFAULT 'en_attente',moderated_by_user_id bigint,moderated_at timestamptz);
      INSERT INTO vg.users VALUES(7,'utilisateur',true,null);
      INSERT INTO vg.orders VALUES(9,7,'terminee',true);`);
    const database={transaction:work=>db.transaction(tx=>work({query:async(sql,values)=>{
      const result=await tx.query(sql,values);
      if(failAfterWrite && /^(INSERT|UPDATE)/.test(sql))throw new Error("Panne apres ecriture fictive");
      return result;
    }}))};
    const service=new ReviewService(new ReviewRepository(database));
    failAfterWrite=true;
    await assert.rejects(service.create("7","9",body));
    assert.equal((await db.query("SELECT * FROM vg.reviews")).rows.length,0);
    failAfterWrite=false;
    const results=await Promise.allSettled([service.create("7","9",body),service.create("7","9",body)]);
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
    const rejected=results.find(r=>r.status==="rejected");assert.equal(rejected.reason.status,409);
    const review=(await db.query("SELECT * FROM vg.reviews")).rows[0];
    const transaction=work=>database.transaction(tx=>work((...args)=>tx.query(...args)));
    failAfterWrite=true;
    await assert.rejects(service.moderate("8",String(review.id),{status:"valide"},transaction));
    const saved=(await db.query("SELECT * FROM vg.reviews")).rows[0];
    assert.equal(saved.moderation_status,"en_attente");assert.equal(saved.moderated_at,null);assert.equal(saved.moderated_by_user_id,null);
    failAfterWrite=false;
    assert.deepEqual(await service.moderate("8",String(review.id),{status:"refuse"},transaction),{replayed:false});
  } finally {await db.close();}
});
