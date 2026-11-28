import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSession } from '../server/index.js';
import { attendanceView, baselineDelta, registrationScenario } from '../web/reader-data.js';

async function fixtures() {
  const s = createDefaultSession({findPhoto:null});
  await s.dispatch({tool:'query_data',args:{metric:'no-show rate',groupBy:'ticket_type'}});
  const all = attendanceView(s.snapshot());
  await s.dispatch({tool:'query_data',args:{filters:{day:'Saturday'}}});
  return {all, sat:attendanceView(s.snapshot())};
}

test('baseline matches the same group and metric across filtered revisions', async () => {
  const {all,sat} = await fixtures();
  assert.equal(sat.rows[0].numerator,40);
  assert.equal(sat.rows[0].denominator,100);
  assert.equal(baselineDelta(sat,all,sat.rows[0]),'+10 percentage points');
  assert.equal(baselineDelta(sat,{...all,groupBy:'day'},sat.rows[0]),null);
  assert.equal(baselineDelta(sat,{...all,sessionId:'another'},sat.rows[0]),null);
  assert.equal(baselineDelta(sat,all,{...sat.rows[0],value:null}),null);
});

test('additional registrations explicitly account for check-ins and leave observed values intact',async()=>{
  const {sat}=await fixtures();
  const free=sat.rows[0];
  assert.deepEqual(registrationScenario(sat.metric,free,10,3),{numerator:47,denominator:110,percent:'42.7%'});
  assert.equal(free.numerator,40);
  assert.deepEqual(registrationScenario('check_in_rate',{numerator:60,denominator:100},10,3),
    {numerator:63,denominator:110,percent:'57.3%'});
  assert.equal(registrationScenario(sat.metric,free,2,3),null);
  assert.equal(registrationScenario(sat.metric,free,-1,0),null);
  assert.equal(registrationScenario(sat.metric,{numerator:0,denominator:0},10,5).percent,'50%');
});
