import test from "node:test";
import assert from "node:assert/strict";
import { historyPoints, segmentRuns, utc, epoch } from "../src/pages/predictionHistory.js";

const hour = 3600000;
const candle = Date.UTC(2026, 10, 23, 11);
function row(id, open=candle) {
  return {
    id: String(id), createdAt: new Date(candle+200*hour+id).toISOString(),
    input: {symbols:["BTCUSDT","ETHUSDT"], interval:"1h", horizon:24, includePropagation:true,
      debugRequested:false, asOf:open+hour-1},
    model: {name:"simple_graph_trained",version:"first"},
    output: {asOfTime:open,debugUsed:false,predictions:[{symbol:"BTCUSDT",p_up:0.4+id/1000}]}
  };
}
const points = (rows, market) => historyPoints(rows,"BTCUSDT",rows[0],market);
test("executions accumulate, repeated market candles use the latest result",()=>{
  const rows=[row(3),row(1),row(2,candle+hour)];
  assert.deepEqual(points(rows,false).map(p=>p.row.id),["1","2","3"]);
  assert.deepEqual(points(rows,true).map(p=>p.row.id),["3","2"]);
});
test("incompatible runs are visible but have no connecting line or market observation",()=>{
  for (const update of [
    r=>r.input.symbols.push("SOLUSDT"), r=>r.input.interval="1d", r=>r.input.horizon=12,
    r=>r.model.version="new", r=>r.model.name="other", r=>r.input.includePropagation=false,
    r=>r.output.debugUsed=true, r=>r.input.debugRequested=true, r=>delete r.model,
    r=>delete r.input.includePropagation, r=>r.output.horizon=48,
  ]) {
    const rows=[row(1),row(2,candle+hour),row(3)];
    update(rows[1]);
    assert.deepEqual(segmentRuns(points(rows,false)).map(g=>g.length),[1,1,1]);
    assert.deepEqual(points(rows,true).map(p=>p.row.id),["3"]);
  }
});
test("a symbol set can be reordered, with no cross-asset fallback",()=>{
  const rows=[row(1),row(2,candle+hour)];
  rows[1].input.symbols.reverse();
  assert.equal(points(rows,true).length,2);
  assert.deepEqual(historyPoints(rows,"ETHUSDT",rows[0],true),[]);
});
test("the candle must be closed and aligned at the cutoff",()=>{
  for(const time of [null,candle+1,candle+hour,candle-hour]){
    const a=row(1);
    a.output.asOfTime=time;
    assert.deepEqual(points([a],true),[]);
    assert.equal(points([a],false).length,1);
  }
  const b=row(2); b.input.asOf--;
  assert.equal(points([b],true).length,0);
});
test("invalid scores or dates do not masquerade as observations",()=>{
  for(const score of [null,NaN,Infinity,-1,1.1,"0.5"]){
    const r=row(1); r.output.predictions[0].p_up=score;
    assert.equal(points([r],false).length,0);
  }
  assert.equal(epoch("invalid"),null);
  assert.equal(utc(String(candle)),"2026-11-23 11:00:00Z");
});
test("keep most recent 60 observations on each time axis",()=>{
  const rows=Array.from({length:75},(_,n)=>row(n,candle+(75-n)*hour));
  assert.equal(points(rows,false)[0].row.id,"15");
  assert.equal(points(rows,true)[0].row.id,"59");
});
