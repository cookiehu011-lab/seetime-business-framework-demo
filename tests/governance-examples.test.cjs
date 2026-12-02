const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '治理任务示例.js'), 'utf8');

test('示例能够补充已有任务，重复进入不覆盖本机进度', () => {
  const existing = {id:'old-task', name:'用户创建的任务'};
  const camera = {id:'HZ-G011', name:'已有相机'};
  const data = {batches:[existing], plans:[], items:[], logs:[], audits:[]};
  const city = {cameras:[camera], pois:[], configs:[], regions:[], rules:[], personalOps:{records:{}}};
  const context = vm.createContext({structuredClone, CITY_INFO:{hz:{districts:['上城','拱墅','滨江']}},
    window:{SeeTimeOps:{ensureCity:() => city}}});
  const seed = vm.runInContext(source + '\naddGovernanceExamples', context);
  const projects = [{id:'hz-public', name:'公共空间'}, {id:'hz-pilot', name:'试点'}];
  const owners = [{id:'worker-lee', name:'李同学'}, {id:'worker-chen', name:'陈同学'}];
  const load = () => seed({cameraTaskCenter:data, cities:{hz:city}}, projects, owners);
  load();
  assert.equal(data.batches[0], existing);
  assert.equal(city.cameras[0], camera);
  const examples = data.batches.slice(1);
  assert.equal(examples.length, 10);
  assert.equal(new Set(city.cameras.map(cam => cam.id)).size, 23);
  for (const task of examples) {
    for (const id of task.cameraIds) {
      const steps = [...data.items, ...data.plans].filter(i => i.batchId === task.id && i.cameraId === id);
      assert.deepEqual(steps.map(i => i.stage).sort(), ['base', 'event', 'poi']);
      assert.ok(city.personalOps.records[id]);
    }
  }
  for (const item of data.items) {
    assert.ok(data.logs.some(log => log.itemId === item.id));
    if (item.sealedVersion) assert.equal(item.currentSubmission.version, item.sealedVersion);
    const snapshot = item.currentSubmission?.snapshot;
    if (item.stage === 'event' && snapshot) {
      assert.equal(snapshot.config.cameraId, item.cameraId);
      assert.equal(snapshot.region.id, snapshot.config.regionId);
      assert.equal(snapshot.rule.id, snapshot.config.ruleId);
    }
  }
  for (const review of data.audits) {
    const item = data.items.find(i => i.id === review.itemId);
    assert.equal(item.currentSubmission.version, review.submissionVersion);
    assert.notEqual(item.currentSubmission, review.submission);
  }
  examples[0].name = '自行修改的名称';
  const progress = JSON.stringify({data, city});
  load();
  assert.equal(JSON.stringify({data, city}), progress);
});
